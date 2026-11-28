# TCG Isekaz — back-end

All game rules run on the server, in the `game` Edge Function. The browser never writes its progress: it sends an
action (`open_pack`, `market_buy`...), the function applies the rules inside **one database transaction** and returns
the new state.

```
supabase/
├── migrations/                     SQL schema + data migrations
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

## Running the tests

Unit tests need nothing. Integration tests need a Postgres built from the baseline and the migrations:

```sh
docker run -d --name tcg-pg -e POSTGRES_PASSWORD=pw -p 54329:5432 postgres:17-alpine
supabase/tests/fixtures/test_database.sh tcg-pg tcg_test
cd supabase/functions/game
SUPABASE_DB_URL=postgres://postgres:pw@localhost:54329/tcg_test deno task test
deno task check
```

Without `SUPABASE_DB_URL` the integration tests are skipped.

## Deploying

The Edge Function is not part of the GitHub workflow (which only ships the static site). It reads `SUPABASE_DB_URL`
(provided by Supabase), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (auth check only) and `DISCORD_BOT_TOKEN`.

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
