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
2. run the action inside a savepoint. A `GameError` rolls the action back and returns the unchanged state;
3. settle what all actions share: pay newly completed cards, save the wallet, consume notifications;
4. return `{ ok, state, result, received, ... }`.

Locking the player row serializes a player's own actions, so there is no optimistic retry loop. Actions involving
another player (market purchase, trade) also lock that player, in id order; a deadlock between two players acting on
each other at the same moment is detected by Postgres and the loser is replayed (`inTransaction`, ~1 s).

The player's wallet (`coins`, `gems`, `packs`...) is mutated in memory by handlers and written once at the end.
Everything else is written through repositories.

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
`trade_status`, `trade_side`, `listing_status`, `notification_kind` (mirrored in `domain/enums.ts`). Domains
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
- **Catalogs.** Cards and cosmetics are rows (cached 60 s). Achievements and quests stay in code because they carry
  progress functions; only their claims are stored. Adding a cosmetic needs a migration.
- **Browser compatibility.** `services/state.ts` and `services/profile-view.ts` keep the response shapes the browser
  already consumes (`gradedCards`, `games`, snake_case profiles), so the front-end does not change.

Ubiquitous language: *pack* (booster), *slab* (graded card, public id `uid`), *grade*, *recycle*, *discovery* (first
copy of a card), *listing* (market), *trade* (player to player), *escrow*, *player* (account + game profile).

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
  once, by the upload script, so the function does no image processing. The zoom window sits on a 3 x 3 grid of positions.
  After the answer, the full image is only drawn if the player holds the card.
- **Visitors and guests** have no server session, so they get no images: placeholders everywhere, and no Pixel / Zoom.

Adding a card: insert it into `cards` (a trigger assigns its file name), put `<card id>.webp` (512 x 512) in a local
folder and run the upload script. It uploads the missing images, renders the missing crops and can be run again safely:

```sh
cd supabase/scripts
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_DB_URL=... \
  deno run --allow-env --allow-net --allow-read upload-card-images.ts ../../card-images
```

Replacing the image of a card: browsers keep the files for a year, so give the card a new name first
(`delete from card_crops where card_id = '012'; update card_images set path = gen_random_uuid()::text || '.webp' where card_id = '012';`),
then run the script. The old files stay in the bucket; delete them from the dashboard if needed.

## Running the tests

Unit tests need nothing. Integration tests need a Postgres built from the baseline and the migrations:

```sh
docker run -d --name tcg-pg -e POSTGRES_PASSWORD=pw -p 54329:5432 postgres:17-alpine
supabase/tests/fixtures/test_database.sh tcg-pg tcg_test
cd supabase/functions/game
SUPABASE_DB_URL=postgres://postgres:pw@localhost:54329/tcg_test deno task test
deno task check
```

Without `SUPABASE_DB_URL` the integration tests are skipped. The image maths of the upload script is tested with
`cd supabase/scripts && deno task test`.

## Deploying

The Edge Function is not part of the GitHub workflow (which only ships the static site). It reads `SUPABASE_DB_URL`
(provided by Supabase), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (auth check only) and `DISCORD_BOT_TOKEN`.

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
