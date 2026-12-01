# TCG Isekaz — back-end

All game rules run on the server, in the `game` Edge Function. The browser never writes its progress: it sends an
action (`open_pack`, `market_buy`...), the function applies the rules inside **one database transaction** and returns
the new state.

```
supabase/
├── migrations/                     SQL schema + data migrations
├── scripts/                        admin scripts run by hand (card images upload), with their own deno.json
├── tests/fixtures/                 production schema before the relational model, to test migrations
└── functions/game/
    ├── index.ts                    HTTP entry point (CORS, auth, dispatch)
    ├── core/                       request plumbing: auth, db + transactions, pipeline, errors
    ├── actions/                    one handler per action the browser can send, grouped by feature
    ├── services/                   use-case logic spanning several repositories (inventory moves, rewards, state view...)
    ├── repositories/               the only place with SQL; one module per table family
    ├── domain/                     pure rules and catalogs (no I/O): grading, packs, achievements, quests...
    ├── config/                     game balance (prices, drop rates, limits), by feature
    ├── utils/                      random, Paris-time dates, input validation
    └── tests/                      unit tests (domain) and integration tests (real Postgres)
```

Dependencies only point downwards: `actions → services → repositories → core/db`, and everything may use `domain`,
`config` and `utils`. `domain` never touches the database.

## Request lifecycle

`core/pipeline.ts` runs every request the same way, in one transaction:

1. load the caller's `players` row `FOR UPDATE` (creates it on the first request, importing a guest's progress on `sync`);
2. run the action inside a savepoint. A `GameError` rolls the action back and returns the unchanged state. Handlers
   declared `readOnly` (`core/context.ts`) have no savepoint: they write nothing, so there is nothing to roll back;
3. settle what all actions share, as one batch of statements: record newly completed cards (their diamonds are credited
   right after), save the wallet (only when it changed: the browser polls `sync` every minute), consume notifications,
   and load the state and the images to return;
4. return `{ ok, state, result, received, ... }`.

Locking the player row serializes a player's own actions, so there is no optimistic retry loop. Actions involving
another player (market purchase, trade) also lock that player, in id order; a deadlock between two players acting on
each other at the same moment is detected by Postgres and the loser is replayed (`inTransaction`, ~1 s).

The player's wallet (`coins`, `gems`, `packs`...) is mutated in memory by handlers and written once at the end.
Everything else is written through repositories.

### What a request waits for

Almost all of a request's time is round trips to the database, not queries: the Edge Function and Postgres are
separate machines. Measured with a proxy that adds 3 ms of latency (`prepare: false`, as in `core/db.ts`):

- a statement with parameters costs **two** round trips (the driver first asks Postgres for the parameter types), one
  without parameters costs one. Statements sent together (`Promise.all`) are pipelined, which is cheaper than one
  after the other (5 queries: 6 round trips instead of 10);
- so when writing a handler: send independent statements together, merge steps that are only separated by habit, and
  never loop over `await`ed statements (import a guest's 120 slabs in one `insert ... select from unnest(...)`, as
  `createSlabs` does). Keep a sequence only where one statement needs another's result or the order is part of the
  rules (a slab leaves its owner for escrow *then* goes to the buyer);
- mark a handler that never writes with `readOnly(...)` in `actions/index.ts`. A test checks that none of them
  changes any table.

Prepared statements make a statement the connection has already run cost one round trip instead of two (a request
goes from about 16 round trips to 5). They need a direct connection or a session-mode pooler (port 5432); a
transaction-mode pooler (port 6543) cannot keep them. They are off unless the secret `DB_PREPARE=true` is set, and
refused on port 6543. If requests start failing with `prepared statement ... does not exist`, remove the secret.

Every transaction starts with `SET LOCAL` limits (`TRANSACTION_LIMITS` in `core/db.ts`): 5 s waiting for a lock, 10 s
idle, 15 s in total. A request whose isolate is killed half-way leaves its connection open with the player's row
locked, and the server has no timeout of its own (production saw lock waits of minutes): without these, everything that
touches that player waits behind the orphan. Now the orphan ends itself within 15 s, and a request stuck behind a lock
answers `busy` after 5 s (the browser retries). `transaction_timeout` needs Postgres 17.

The driver is created with `fetch_types: false` (`core/db.ts`). By default the first transaction that meets a column
type it does not know (our enums) is paused while the driver opens a *second* connection to load the type catalog;
on a fresh instance that left the player's row locked for as long as the second connection took (15% of cold first
requests hung, until the platform killed the instance). Enums now arrive as text, which is what the code expects.

A token the Auth service has validated is trusted for 30 s (`TOKEN_TRUST_MS` in `core/auth.ts`) instead of being
checked on every request, so a revoked or banned session can keep playing for up to that long.

## Data model

| Area | Tables |
| --- | --- |
| Identity & wallet | `players`, `player_stats`, `bonus_claims` |
| Collection | `cards` (catalog), `player_cards`, `slabs` (graded cards), `card_completions` |
| Progression | `player_achievements`, `quest_progress`, `quest_claims`, `monthly_grading` |
| Mini-games | `game_plays`, `game_rounds` |
| Cosmetics | `cosmetics` (catalog), `player_cosmetics`, `player_equipped_cosmetics` |
| Trading | `trades`, `trade_cards`, `trade_slabs`, `market_listings`, `notifications` |
| Read models (views) | `player_progress`, `player_appearance`, `player_showcase`, and the public `leaderboard`, `public_profiles`, `monthly_leaderboard` |

Card images live in Storage, not in this schema: see [Card images](#card-images).

Enums: `card_rarity`, `cosmetic_slot`, `cosmetic_origin`, `bonus_kind`, `game_mode`, `quest_period`, `quest_metric`,
`trade_status`, `trade_side`, `listing_status`, `notification_kind`, `player_role` (mirrored in `domain/enums.ts`). Domains
`slab_grade` and `subgrade` constrain grades.

Design decisions worth knowing:

- **No JSON.** The `saves.data` blob is gone. Rules that were implicit in its shape are constraints: balances cannot go
  negative, a black label is a 10, an equipped cosmetic must be owned and fit its slot, at most one active listing per slab.
- **Escrow instead of deliveries.** Items offered in a trade or a listing leave the owner's inventory (`slabs.owner_id`
  becomes null, cards are removed) and are held by the trade / listing. Sales and accepted trades credit the other
  player directly (their row is locked) and leave a `notification` they read at their next request.
- **Recycled slabs are kept** (`recycled_at`, no owner) so trade history and listings never point at a deleted row.
- **Rankings are computed**, not cached by a trigger: `player_progress` derives score and level from the inventory.
  If the leaderboard becomes slow, turn it into a materialized view.
- **Catalogs.** Cards and cosmetics are rows (cached 60 s). Cards are managed from the admin section, and the browser
  loads them from the public `card_catalog` view (`cards.js` is only the copy it shows when that request fails).
  Achievements and quests stay in code because they carry progress functions; only their claims are stored. Adding a
  cosmetic needs a migration.
- **Browser compatibility.** `services/state.ts` and `services/profile-view.ts` keep the response shapes the browser
  already consumes (`gradedCards`, `games`, snake_case profiles), so the front-end does not change.

Ubiquitous language: *pack* (booster), *slab* (graded card, public id `uid`), *grade*, *recycle*, *discovery* (first
copy of a card), *listing* (market), *trade* (player to player), *escrow*, *player* (account + game profile), *hidden* (a player an admin left out of the leaderboards and their prizes).

## Roles

`players.role` is `user` (the default) or `admin`. **An admin is made by hand, in the Supabase dashboard** (table editor on
`players`, or `update players set role = 'admin' where username = '...'` in the SQL editor), and nowhere else:

- the browser cannot touch `players` (row level security, no grant to `anon` / `authenticated`);
- no action of the `game` function writes `role`: `updateProfile` and the admin `updatePlayer` only write a fixed list of columns;
- a trigger (`players_guard_role`) refuses any change of role made by the function. The function connects with the same
  database role as the dashboard, so it marks each of its transactions with `set local tcg.caller = 'game'`
  (`TRANSACTION_CALLER` in `core/db.ts`) and the trigger rejects a role change that carries the marker.

The role is read from the database at every request (the player's row is loaded for each action), so removing someone's
admin role takes effect on their next request, not after the 30 s token cache.

## Admin

The `admin_*` actions (`actions/admin.ts`, with `repositories/admin.ts` and `services/admin.ts` below it) are the back-end of
the site's admin section, whose browser side is `admin.js` (an ADMIN tab, shown when the state says `role: "admin"`). Every one of them is registered through `adminOnly`, which refuses anyone whose `players.role` is
not `admin` (`forbidden`) before the handler runs. The role is the one of the row the pipeline loaded for this request.
A test lists every registered admin action and checks that a plain player is refused by all of them.

| Action | Does |
| --- | --- |
| `admin_players` (read) | lists players, newest first, 25 per page; `query` matches part of a username, a Discord id or an exact player id |
| `admin_player` (read) | the *sheet* of one player: account, stats, cards, slabs (200 at most, the total is given), cosmetics and the cosmetic catalog |
| `admin_player_update` | wallet (`coins`, `gems`, `packs`), `username`, `bio`, `isPublic`, `leaderboardHidden` (see [Hidden players](#hidden-players)). Not `role`: it is not in the list of columns that can be written |
| `admin_card_give`, `admin_card_remove` | copies of a card (1 to 1000); removing more than the player has fails and changes nothing |
| `admin_slab_give`, `admin_slab_remove` | a slab of a chosen grade (subgrades equal the grade; a black label is a 10); a removed slab is kept as recycled, like a player's own recycling |
| `admin_cosmetic_give`, `admin_cosmetic_remove` | a cosmetic; removing an equipped one unequips it |
| `admin_catalog` (read) | every card of the catalog, with whether its image is uploaded and whether anybody holds it |
| `admin_catalog_card_create`, `_update`, `_delete` | a card is saved whole; each returns the catalog as it is afterwards |
| `admin_card_image_prepare` (read), `admin_card_image_commit` | the two steps of an art upload, see [Uploading the art from the admin section](#uploading-the-art-from-the-admin-section) |

Every write returns the player's sheet as it is afterwards. Things to know:

- The target is locked together with the admin, in id order, like a trade. A player acting at the same moment waits
  (their request then sees the change).
- An admin editing their own account changes the in-memory `player` too: the pipeline answers with it and saves its
  wallet at the end, so the edit would otherwise be undone by the same request.
- Completing a card (its normal copy and the 11 grades) pays its diamonds as usual, to the player it belongs to at their
  next request: the pipeline records completions for whoever makes the request.
- A card is validated strictly (`domain/catalog.ts`, patterns in `config/catalog.ts`): the browser puts its name, emoji and
  gradient into HTML, so anything but plain text, one emoji and `linear-gradient(135deg, #rrggbb, #rrggbb)` is refused.
  The id is three digits (a banner names the card it shows by its id), the series follows from the edition (Isekaz is
  E4) and only E4 has handmade cards. A new edition needs pack art in the browser, so it is not something to create here.
- Changing a card takes effect for the rules after the 60 s cache of the catalog (at once in the instance that served the
  admin), and for the browser at its next load of the page. The cache is dropped before the transaction commits, so a
  request in the same instance can still re-cache the old catalog, and another instance can keep dealing a card that was
  just deleted: that pack opening fails with a server error (the foreign key on `player_cards`) and the player retries. Changing a rarity changes every owner's score and level,
  which are computed from the inventory. A card somebody holds, trades or lists cannot be deleted.
- Each write is logged (`{"event":"admin_action","admin":<id>,"action":...,"body":...}`, in the function's logs) with the
  admin who made it. There is no audit table.

### Hidden players

An admin can hide a player from the leaderboards (`players.leaderboard_hidden`). A hidden player is in no leaderboard and takes
no prize:

- the public views `leaderboard` and `monthly_leaderboard` leave them out, and so does the monthly board the function
  returns (`topOfMonth`);
- the monthly ranking does not count them at all (`RANKED` in `repositories/monthly.ts`): they hold no rank, the players
  below move up, and they get `no_reward` when they try to claim. Counting them and merely not showing them would let a
  hidden first place cost the real winner a place, and its prize (and the champion title);
- it is not `is_public`, which the player chooses: a private player is only left out of the lists, keeps their rank and is
  paid. Nor does it hide the profile page (set the profile private for that), and a player cannot change it themselves
  (`set_profile` has no such field, and a test sends it).

Ranks are computed when the board is read or a prize claimed, so hiding someone moves the players below them up from then
on. A prize that was already claimed is not taken back, and a player who claimed as second before the one above them was
hidden does not get the first place's prize on top.

## Card images

Players must not be able to see the image of a card they have not discovered. The files are therefore stored in
Supabase Storage under random names, and the `game` function only tells the browser the URL of the cards a feature
shows it.

- **Buckets** (public, no listing, `webp` only): `card-images` holds one file per card, `card-crops` the pictures of the
  Pixel / Zoom mini-games. A public bucket serves any exact URL, so the names are random UUIDs, stored in `card_images`
  and `card_crops` (server only: no access for `anon` / `authenticated`). Never add a `SELECT` policy on
  `storage.objects` for these buckets: it would allow listing every file name.
- **What the browser receives.** Every response carries `images`, a map `card id -> URL`, which the browser keeps in
  `CARD_IMAGES` (`cards.js` has no images any more). It contains the cards the player holds (normal copy or slab), the cards
  the action showed them (`reveal(...)` in the action context: market listings, trades, a player's profile) and the
  banners sold in the shop. An action that displays other players' cards must call `reveal`, otherwise the browser shows
  the placeholder (emoji and gradient). The collection still hides cards that are not owned, whatever is revealed.
- **Mini-games.** The browser never gets the card to guess: `game_start` returns a pre-rendered crop under a random
  name (`pixel:<cells>` or `zoom:<fraction>:<x>:<y>`, see `domain/crops.ts`) and not even the card id. Crops are rendered
  once, when the art is uploaded (by the admin's browser or by the script), so the function does no image processing. The
  zoom window sits on a 3 x 3 grid of positions.
  After the answer, the full image is only drawn if the player holds the card.
- **Visitors and guests** have no server session, so they get no images: placeholders everywhere, and no Pixel / Zoom.

A card has no image until its art is uploaded: `card_images.uploaded_at` stays null, the function sends no URL for it
and the browser draws its emoji and gradient (and the card is left out of Pixel / Zoom, which need the crops).

### Uploading the art from the admin section

On the Cards screen an admin chooses a picture, for a new card in its form or later with "Ajouter l'image" / "Changer
l'image". The function never carries or processes a file; the work is split like this:

1. `admin_card_image_prepare` returns a plan: a new random file name for the image and for each of the 41 crops the games
   need (`allCrops()`), each with a signed upload token (`createSignedUploadUrl`: it lets the browser create that one file,
   and nothing else). Nothing is written.
2. The browser (`admin.js`) turns the picture into a 512 x 512 WebP (a WebP of exactly that size, animated or not, is sent
   as it is; anything else is cropped around its centre and converted), renders the crops on a canvas (a pixel crop is a few
   colour blocks, lossless where the browser can; a zoom crop is a window at one of the fixed positions) and uploads all 42
   files straight to Storage with the supabase-js client and the public key. Chrome and Firefox encode WebP from a canvas;
   Safari's canvas answers with a PNG, so there `admin.js` loads a WebAssembly build of libwebp (`@jsquash/webp`, pinned in
   `pnpm-lock.yaml`) the first time it needs it. `scripts/build.mjs` bundles it into `dist/vendor/` (with its two `.wasm`
   files, which must be served next to it) so that it runs from our own origin and not from a CDN, with the admin's session.
3. `admin_card_image_commit` checks that every file is in Storage (`info`: a WebP, a plausible size) and that the files
   are exactly the set the games need, then points the card at them in one go: the new image path, `uploaded_at`, and the
   whole set of crops replaced. If anything is wrong the card is left as it was.

The bucket limits (WebP only, 5 MB for an image, 512 kB for a crop) apply to signed uploads too, and the public key alone
cannot write. Every upload takes new names, so a replaced image does not keep the URL browsers cached for a year; the old
files stay in the bucket, and so do the files of an upload that failed halfway (nothing points at them): delete them from the
dashboard if needed. The crops rendered by the browser are the same crops as the script's (same sizes, same windows) but not
byte-identical to them: a canvas does the scaling. The admin sees the art of every card in the Cards screen (the catalog responses reveal it).

### Uploading with the script

The script is still the way to load many images at once. Adding a card this way: create it in the admin section (or insert
it into `cards`; a trigger assigns its file name), put `<card id>.webp` (512 x 512) in a local folder and run the script. It
uploads the missing images, renders the missing crops, sets `uploaded_at` once the image is in the bucket, and can be run
again safely:

```sh
cd supabase/scripts
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_DB_URL=... \
  deno run --allow-env --allow-net --allow-read upload-card-images.ts ../../card-images
```

Replacing the image of a card: browsers keep the files for a year, so give the card a new name first
(`delete from card_crops where card_id = '012'; update card_images set path = gen_random_uuid()::text || '.webp', uploaded_at = null where card_id = '012';`),
then run the script (until then the card shows its placeholder). The old files stay in the bucket; delete them from the dashboard if needed.

## Running the tests

Unit tests need nothing. Integration tests need a Postgres built from the baseline and the migrations:

```sh
docker run -d --name tcg-pg -e POSTGRES_PASSWORD=pw -p 54329:5432 postgres:17-alpine
supabase/tests/fixtures/test_database.sh tcg-pg tcg_test
cd supabase/functions/game
SUPABASE_DB_URL=postgres://postgres:pw@localhost:54329/tcg_test deno task test
deno task check
```

The suite is not idempotent (the market is shared state): rebuild the database with `test_database.sh` before every run.

Without `SUPABASE_DB_URL` the integration tests are skipped. The image maths of the upload script is tested with
`cd supabase/scripts && deno task test`.

## Deploying

The Edge Function is not part of the GitHub workflow (which only ships the static site). It reads `SUPABASE_DB_URL`
(provided by Supabase), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (auth check only), `DISCORD_BOT_TOKEN` and,
optionally, `DB_PREPARE` (see [What a request waits for](#what-a-request-waits-for)).

`migrations/20261129000300_market_browse_index.sql` (the index behind the marketplace's default view) can be applied
before or after the function: the function is faster with it but works without.

`migrations/20261129000400_player_role.sql` (the role of players, see [Roles](#roles)) can be applied before or after the
function. Until it is applied nobody is an admin (the function reads no role, so every admin action says `forbidden`).
Then make the first admin by hand in the dashboard.

`migrations/20261129000600_leaderboard_hidden.sql` (`players.leaderboard_hidden`, and the two public views that leave hidden
players out) must also be applied **before** the new function: the monthly ranking and the admin queries read the column.
The old function keeps working with it.

`migrations/20261201000000_variant_rarity.sql` then `migrations/20261201000100_chibi_edition.sql` (in this order, as two
separate transactions: a value added to an enum cannot be used in the transaction that adds it) add the sixth rarity,
the variante (`VAR`, rarer than a secret, scored 60), and edition E5, CHIBI: 60 cards, ids 106 to 165 (23 C, 14 UC, 10 R,
7 UR, 4 SEC, 2 VAR), and the title of the "Maître Chibi" achievement. Deploy the new function **right after** them: the old one would deal the new cards in Isekaz
boosters (it takes every edition but E4) and has no drop weight for `VAR`, which breaks the draw of those boosters.
The static site goes last. The Isekaz booster still draws its 9 classic cards from E1 to E3 only (`ISEKAZ_CLASSIC_EDITIONS`).
The new cards have no image: upload them from the admin section. The CHIBI booster has no pack art yet (`pack` in
`EDITIONS`, cards.js): it is drawn with its gradient until one is added to `assets/boosters/`.

`migrations/20261201000200_card_renumber.sql` (every foreign key to `cards` cascades on update, so an admin can change the
number of a card) must be applied **before** the new function, or renumbering a card somebody holds fails.

`migrations/20261201000300_sleeve_slot.sql` then `migrations/20261201000400_shop.sql` (in this order, as two transactions:
the `sleeve` cosmetic slot, then `cosmetics.currency` and the new shop items, some sold for coins) must be applied
**before** the new function: it reads `currency` with every cosmetic.

`migrations/20261129000500_card_catalog.sql` (emoji and gradient of the cards, the `card_catalog` view, `card_images.uploaded_at`)
must be applied **before** the new function: it reads `uploaded_at` on every request. The old function keeps working with it.
It fills the emoji and gradient of the 105 cards that exist from `cards.js`, and marks every existing image as uploaded
(the script had run for all of them), so nothing changes for players when it is applied.

Rolling out the card images (in this order, so that nobody sees a broken image):

1. Apply `migrations/20261129000200_card_images.sql` (tables, buckets, a random file name for every card).
2. Run the upload script on the `card-images/` folder (see [Card images](#card-images)). The images used to be in `assets/cards/`:
   older commits still have it.
3. Deploy the `game` function, then the static site (it no longer ships the images, only the card back). Between the two,
   the old site still shows its images but its Pixel / Zoom games fail until the page is reloaded; the new site shows
   placeholders if step 2 was skipped.

The images removed from the repository are still in its history, and the repository is public: anyone can read them there.
Only a rewrite of the history (or a new set of images for the secret cards) would change that.

Rolling out the relational model:

1. Apply `migrations/20261129000000_relational_model.sql`. It moves every save, profile, trade, active listing and
   pending delivery into the new tables and keeps the old ones as `legacy_*`. The old function stops working
   from that point, so deploy the new `game` function right after.
2. Check the migrated data in production (balances, collections, pending trades, listings).
3. Apply `migrations/20261129000100_drop_legacy_tables.sql` to drop the `legacy_*` tables. This cannot be undone.

What the data migration changes for players: pending deliveries are credited immediately and their messages dropped;
sold or cancelled market listings are not carried over (they were never displayed); a pending trade asking for a slab
its recipient no longer has is cancelled and the escrow returned; duplicate slab ids across players are renumbered.

The `claim-server-bonus` function and `bonus_claims.sql` were removed: the browser only calls `game`, whose
`claim_server_bonus` action does the same. Delete the deployed function with `supabase functions delete claim-server-bonus`.
