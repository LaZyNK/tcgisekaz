-- Relational model.
--
-- Replaces the `saves.data` JSON blob (and the JSON columns of trades, market listings and deliveries)
-- with normalized tables, enums and constraints. Every game rule that used to live in a JSON shape is now
-- enforced by the database (no negative balances, a slab has exactly one owner, equipped items must be owned...).
--
-- The old tables are kept as `legacy_*` so the data can be checked; the next migration drops them.
-- All data is migrated in this file: saves, profiles, trades, active market listings, pending deliveries.

-- 1. Retire everything that only made sense with the JSON save ---------------------------------------------
drop view if exists public.leaderboard, public.public_profiles, public.monthly_leaderboard;
drop function if exists public.commit_save(uuid, int, jsonb, uuid[], jsonb);
drop function if exists public.refresh_profile() cascade;   -- cascade removes the trigger on saves

alter table public.saves rename to legacy_saves;
alter table public.profiles rename to legacy_profiles;
alter table public.bonus_claims rename to legacy_bonus_claims;
alter table public.trades rename to legacy_trades;
alter table public.market_listings rename to legacy_market_listings;
alter table public.deliveries rename to legacy_deliveries;
alter table public.monthly_stats rename to legacy_monthly_stats;
alter table public.cards_ref rename to cards;

-- 2. Enums and domains ------------------------------------------------------------------------------------
create type public.card_rarity as enum ('C', 'UC', 'R', 'UR', 'SEC');
create type public.cosmetic_slot as enum ('frame', 'cardback', 'banner', 'title');
create type public.cosmetic_origin as enum ('shop', 'achievement', 'monthly_champion');
create type public.bonus_kind as enum ('discord_login', 'server_join');
create type public.game_mode as enum ('pixel', 'zoom');
create type public.quest_period as enum ('daily', 'weekly');
create type public.quest_metric as enum ('packs', 'grades', 'wins', 'recycled', 'discoveries', 'daily', 'deals');
create type public.trade_status as enum ('pending', 'accepted', 'declined', 'cancelled', 'expired');
create type public.trade_side as enum ('offer', 'want');
create type public.listing_status as enum ('active', 'sold', 'cancelled');
create type public.notification_kind as enum ('trade_accepted', 'trade_declined', 'listing_sold');

create domain public.slab_grade as numeric(3, 1) check (value in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10));
create domain public.subgrade as numeric(3, 1) check (value between 1 and 10);

-- Score points per rarity, used by the player_progress view
create function public.rarity_score(r public.card_rarity) returns int
  language sql immutable parallel safe as
$$ select case r when 'C' then 1 when 'UC' then 2 when 'R' then 5 when 'UR' then 12 when 'SEC' then 30 end $$;

-- 3. Card catalog -----------------------------------------------------------------------------------------
alter table public.cards alter column rarity type public.card_rarity using rarity::public.card_rarity;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.cards'::regclass and contype in ('p', 'u')) then
    alter table public.cards add primary key (id);
  end if;
end $$;

-- 4. Players: identity + preferences + wallet (was profiles + the scalar part of saves) ---------------------
create table public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  discord_id text,
  username text not null constraint players_username_format check (username ~ '^[A-Za-z0-9._-]{3,24}$'),
  avatar_url text,
  bio text constraint players_bio_length check (char_length(bio) <= 200),
  is_public boolean not null default true,
  username_changed_at timestamptz,
  coins int not null default 0 check (coins >= 0),
  gems int not null default 0 check (gems >= 0),
  packs int not null default 0 check (packs >= 0),
  next_free_pack_at timestamptz not null,
  last_daily_on date,
  daily_streak int not null default 0 check (daily_streak >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index players_username_lower_idx on public.players (lower(username));
create index players_discord_id_idx on public.players (discord_id);

create table public.player_stats (
  player_id uuid primary key references public.players (id) on delete cascade,
  packs_opened int not null default 0,
  cards_graded int not null default 0,
  games_won int not null default 0,
  cards_recycled int not null default 0,
  discoveries int not null default 0,
  trades_completed int not null default 0,
  sales int not null default 0,
  purchases int not null default 0
);

-- 5. Inventory --------------------------------------------------------------------------------------------
create table public.player_cards (
  player_id uuid not null references public.players (id) on delete cascade,
  card_id text not null references public.cards (id),
  quantity int not null check (quantity > 0),
  primary key (player_id, card_id)
);

-- A graded card. owner_id is null while the slab is in escrow (market listing, trade offer);
-- recycled slabs are kept (recycled_at) so listings and trade history never dangle.
create table public.slabs (
  id uuid primary key default gen_random_uuid(),
  uid text not null unique,
  card_id text not null references public.cards (id),
  owner_id uuid references public.players (id) on delete cascade,
  grade public.slab_grade not null,
  black_label boolean not null default false,
  centering public.subgrade not null,
  corners public.subgrade not null,
  edges public.subgrade not null,
  surface public.subgrade not null,
  quality numeric(4, 1) generated always as
    ((case when black_label then 100 else 0 end) + centering + corners + edges + surface) stored,
  acquired_at timestamptz not null default now(),
  recycled_at timestamptz,
  constraint slabs_black_label_is_gem_mint check (not black_label or grade = 10),
  constraint slabs_recycled_have_no_owner check (recycled_at is null or owner_id is null)
);
create index slabs_owner_idx on public.slabs (owner_id, acquired_at desc) where owner_id is not null;
create index slabs_card_idx on public.slabs (card_id);

-- First time a card was complete (normal copy + the 11 grades): the diamond reward is paid once
create table public.card_completions (
  player_id uuid not null references public.players (id) on delete cascade,
  card_id text not null references public.cards (id),
  completed_at timestamptz not null default now(),
  primary key (player_id, card_id)
);

-- 6. Progression ------------------------------------------------------------------------------------------
-- Achievement definitions live in code (they carry progress functions); only the claims are stored.
create table public.player_achievements (
  player_id uuid not null references public.players (id) on delete cascade,
  achievement_id text not null,
  claimed_at timestamptz not null default now(),
  primary key (player_id, achievement_id)
);

-- Progress is keyed by the first day of its period, so a new day or week starts at zero without any reset job.
create table public.quest_progress (
  player_id uuid not null references public.players (id) on delete cascade,
  period public.quest_period not null,
  period_start date not null,
  metric public.quest_metric not null,
  value int not null check (value > 0),
  primary key (player_id, period, period_start, metric)
);
create table public.quest_claims (
  player_id uuid not null references public.players (id) on delete cascade,
  quest_id text not null,
  period_start date not null,
  claimed_at timestamptz not null default now(),
  primary key (player_id, quest_id, period_start)
);

create table public.game_plays (
  player_id uuid not null references public.players (id) on delete cascade,
  mode public.game_mode not null,
  play_day date not null,
  plays int not null check (plays > 0),
  primary key (player_id, mode, play_day)
);
-- The round (and its answer) stays server-side; a player has at most one open round per mode
create table public.game_rounds (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players (id) on delete cascade,
  mode public.game_mode not null,
  card_id text not null references public.cards (id),
  reward int not null,
  created_at timestamptz not null default now(),
  unique (player_id, mode)
);

create table public.bonus_claims (
  player_id uuid not null references public.players (id) on delete cascade,
  kind public.bonus_kind not null,
  claimed_at timestamptz not null default now(),
  primary key (player_id, kind)
);

-- Graded cards per month; the reward for the previous month is claimed once (reward_claimed_at)
create table public.monthly_grading (
  month date not null check (month = date_trunc('month', month)::date),
  player_id uuid not null references public.players (id) on delete cascade,
  graded int not null default 0 check (graded >= 0),
  updated_at timestamptz not null default now(),
  reward_claimed_at timestamptz,
  primary key (month, player_id)
);

-- 7. Cosmetics --------------------------------------------------------------------------------------------
-- Ids keep the "slot:name" shape used by the browser. `price` is only set for shop items.
create table public.cosmetics (
  id text primary key,
  slot public.cosmetic_slot not null,
  origin public.cosmetic_origin not null,
  price int check (price > 0),
  label text,
  unique (id, slot),
  constraint cosmetics_shop_items_have_a_price check ((origin = 'shop') = (price is not null)),
  constraint cosmetics_titles_have_a_label check (slot <> 'title' or label is not null)
);
create table public.player_cosmetics (
  player_id uuid not null references public.players (id) on delete cascade,
  cosmetic_id text not null references public.cosmetics (id),
  acquired_at timestamptz not null default now(),
  primary key (player_id, cosmetic_id)
);
-- An equipped item must be owned and must fit its slot
create table public.player_equipped_cosmetics (
  player_id uuid not null,
  slot public.cosmetic_slot not null,
  cosmetic_id text not null,
  primary key (player_id, slot),
  foreign key (player_id, cosmetic_id) references public.player_cosmetics (player_id, cosmetic_id) on delete cascade,
  foreign key (cosmetic_id, slot) references public.cosmetics (id, slot)
);

insert into public.cosmetics (id, slot, origin, price, label) values
  ('frame:gold', 'frame', 'shop', 60, null), ('frame:neon', 'frame', 'shop', 80, null),
  ('frame:sakura', 'frame', 'shop', 80, null), ('frame:flame', 'frame', 'shop', 120, null),
  ('frame:frost', 'frame', 'shop', 120, null),
  ('back:azure', 'cardback', 'shop', 40, null), ('back:emerald', 'cardback', 'shop', 40, null),
  ('back:crimson', 'cardback', 'shop', 40, null), ('back:gold', 'cardback', 'shop', 80, null),
  ('banner:dusk', 'banner', 'shop', 30, null), ('banner:sakura', 'banner', 'shop', 30, null),
  ('banner:abyss', 'banner', 'shop', 40, null), ('banner:a091', 'banner', 'shop', 60, null),
  ('banner:a092', 'banner', 'shop', 60, null), ('banner:a100', 'banner', 'shop', 80, null),
  ('banner:a101', 'banner', 'shop', 150, null), ('banner:a102', 'banner', 'shop', 150, null),
  ('banner:a103', 'banner', 'shop', 150, null), ('banner:a104', 'banner', 'shop', 200, null),
  ('banner:a105', 'banner', 'shop', 200, null),
  ('title:apprenti', 'title', 'shop', 20, 'Apprenti collectionneur'),
  ('title:chasseur', 'title', 'shop', 30, 'Chasseur de secrètes'),
  ('title:gardien', 'title', 'shop', 40, 'Gardien des Abysses'),
  ('title:voyageur', 'title', 'shop', 40, 'Voyageur d''un autre monde'),
  ('title:r_packs', 'title', 'achievement', null, 'Ouvreur compulsif'),
  ('title:r_cards', 'title', 'achievement', null, 'Collectionneur complet'),
  ('title:r_isekaz', 'title', 'achievement', null, 'Maître Isekaz'),
  ('title:r_black', 'title', 'achievement', null, 'Black Label'),
  ('title:r_complete', 'title', 'achievement', null, 'Perfectionniste'),
  ('title:r_trader', 'title', 'achievement', null, 'Négociateur'),
  ('title:r_merchant', 'title', 'achievement', null, 'Marchand'),
  ('title:r_streak', 'title', 'achievement', null, 'Fidèle au poste');

-- 8. Trading and market -----------------------------------------------------------------------------------
create table public.trades (
  id uuid primary key default gen_random_uuid(),
  proposer_id uuid not null references public.players (id) on delete cascade,
  recipient_id uuid not null references public.players (id) on delete cascade,
  status public.trade_status not null default 'pending',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (proposer_id <> recipient_id)
);
create index trades_proposer_idx on public.trades (proposer_id, status);
create index trades_recipient_idx on public.trades (recipient_id, status);

-- 'offer' items are held in escrow by the trade; 'want' items are only verified when the trade is accepted
create table public.trade_cards (
  trade_id uuid not null references public.trades (id) on delete cascade,
  side public.trade_side not null,
  card_id text not null references public.cards (id),
  quantity int not null check (quantity > 0),
  primary key (trade_id, side, card_id)
);
create table public.trade_slabs (
  trade_id uuid not null references public.trades (id) on delete cascade,
  side public.trade_side not null,
  slab_id uuid not null references public.slabs (id),
  primary key (trade_id, slab_id)
);

-- One row per copy. slab_id is set for graded cards (priced freely), null for normal cards (fixed price).
create table public.market_listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.players (id) on delete cascade,
  card_id text not null references public.cards (id),
  slab_id uuid references public.slabs (id),
  price int not null check (price > 0),
  status public.listing_status not null default 'active',
  buyer_id uuid references public.players (id) on delete set null,
  created_at timestamptz not null default now(),
  sold_at timestamptz,
  check (seller_id is distinct from buyer_id)
);
create unique index market_listings_one_active_per_slab_idx on public.market_listings (slab_id) where status = 'active';
create index market_listings_active_idx on public.market_listings (card_id, price) where status = 'active';
create index market_listings_seller_idx on public.market_listings (seller_id) where status = 'active';

-- Messages for the other side of a trade or sale, shown at their next request
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players (id) on delete cascade,
  kind public.notification_kind not null,
  counterpart_id uuid references public.players (id) on delete set null,
  card_id text references public.cards (id) on delete set null,
  amount int,
  created_at timestamptz not null default now()
);
create index notifications_player_idx on public.notifications (player_id, created_at);

-- 9. Migrate the data -------------------------------------------------------------------------------------
create function pg_temp.to_nat(v text) returns int language sql immutable as
$$ select greatest(0, floor(coalesce(nullif(v, '')::numeric, 0)))::int $$;
create function pg_temp.new_uid() returns text language sql volatile as
$$ select 'SLAB-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)) $$;

insert into public.players
  (id, discord_id, username, avatar_url, bio, is_public, username_changed_at,
   coins, gems, packs, next_free_pack_at, last_daily_on, daily_streak)
select p.user_id, p.discord_id, p.username, p.avatar_url, p.bio, coalesce(p.is_public, true), p.name_changed_at,
  pg_temp.to_nat(s.data ->> 'coins'),
  -- Discord bonus diamonds were retrofitted at load time for older saves; apply them once here
  pg_temp.to_nat(s.data ->> 'gems')
    + case when coalesce((s.data ->> 'discordBonus')::boolean, false) and not coalesce((s.data ->> 'discordGems')::boolean, false) then 50 else 0 end
    + case when coalesce((s.data ->> 'serverBonus')::boolean, false) and not coalesce((s.data ->> 'serverGems')::boolean, false) then 100 else 0 end,
  pg_temp.to_nat(s.data ->> 'packs'),
  to_timestamp(coalesce(nullif(s.data ->> 'nextFreePackAt', '')::numeric, extract(epoch from now()) * 1000) / 1000.0),
  nullif(s.data ->> 'lastDaily', '')::date,
  pg_temp.to_nat(s.data ->> 'dailyStreak')
from public.legacy_saves s
join public.legacy_profiles p on p.user_id = s.user_id
where exists (select 1 from auth.users u where u.id = s.user_id);

insert into public.player_stats
  (player_id, packs_opened, cards_graded, games_won, cards_recycled, discoveries, trades_completed, sales, purchases)
select s.user_id,
  pg_temp.to_nat(s.data #>> '{stats,packs}'), pg_temp.to_nat(s.data #>> '{stats,grades}'),
  pg_temp.to_nat(s.data #>> '{stats,wins}'), pg_temp.to_nat(s.data #>> '{stats,recycled}'),
  pg_temp.to_nat(s.data #>> '{stats,discoveries}'), pg_temp.to_nat(s.data #>> '{stats,trades}'),
  pg_temp.to_nat(s.data #>> '{stats,sales}'), pg_temp.to_nat(s.data #>> '{stats,purchases}')
from public.legacy_saves s join public.players pl on pl.id = s.user_id;

insert into public.player_cards (player_id, card_id, quantity)
select s.user_id, e.key, floor(e.value::numeric)::int
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each_text(coalesce(s.data -> 'collection', '{}'::jsonb)) e
join public.cards c on c.id = e.key
where floor(e.value::numeric) >= 1;

-- Slabs of every origin go through one staging table so uids can be made unique before insertion.
-- priority decides which slab keeps a duplicated uid (uids were only unique per player before).
create temp table staged_slabs (
  id uuid primary key default gen_random_uuid(),
  uid text not null, card_id text not null, owner_id uuid,
  grade numeric not null, black_label boolean not null,
  centering numeric not null, corners numeric not null, edges numeric not null, surface numeric not null,
  acquired_at timestamptz not null,
  source text not null, source_ref uuid, priority int not null
);

-- 9a. owned slabs (array order = newest first, kept through acquired_at)
insert into staged_slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at, source, priority)
select coalesce(nullif(e ->> 'uid', ''), pg_temp.new_uid()), e ->> 'cardId', s.user_id,
  g.grade, coalesce((e ->> 'isBlackLabel')::boolean, false) and g.grade = 10,
  sg.centering, sg.corners, sg.edges, sg.surface,
  now() - t.ord * interval '1 millisecond', 'inventory', 1
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_array_elements(coalesce(s.data -> 'gradedCards', '[]'::jsonb)) with ordinality t (e, ord)
cross join lateral (select case when (e ->> 'grade')::numeric in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10)
                                then (e ->> 'grade')::numeric
                                else least(10, greatest(1, floor((e ->> 'grade')::numeric))) end as grade) g
cross join lateral (select
    least(10, greatest(1, round(coalesce((e #>> '{subgrades,centering}')::numeric, g.grade), 1))) as centering,
    least(10, greatest(1, round(coalesce((e #>> '{subgrades,corners}')::numeric, g.grade), 1))) as corners,
    least(10, greatest(1, round(coalesce((e #>> '{subgrades,edges}')::numeric, g.grade), 1))) as edges,
    least(10, greatest(1, round(coalesce((e #>> '{subgrades,surface}')::numeric, g.grade), 1))) as surface) sg
where exists (select 1 from public.cards c where c.id = e ->> 'cardId');

-- 9b. slabs held in escrow by pending trade offers
insert into staged_slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at, source, source_ref, priority)
select coalesce(nullif(e ->> 'uid', ''), pg_temp.new_uid()), e ->> 'cardId', null,
  (e ->> 'grade')::numeric, coalesce((e ->> 'isBlackLabel')::boolean, false) and (e ->> 'grade')::numeric = 10,
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,centering}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,corners}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,edges}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,surface}')::numeric, (e ->> 'grade')::numeric), 1))),
  now(), 'trade_offer', t.id, 2
from public.legacy_trades t
join public.players a on a.id = t.from_user
join public.players b on b.id = t.to_user
cross join lateral jsonb_array_elements(coalesce(t.offer -> 'slabs', '[]'::jsonb)) e
where t.status = 'pending'
  and (e ->> 'grade')::numeric in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10)
  and exists (select 1 from public.cards c where c.id = e ->> 'cardId');

-- 9c. slabs held in escrow by active market listings
insert into staged_slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at, source, source_ref, priority)
select coalesce(nullif(e ->> 'uid', ''), pg_temp.new_uid()), e ->> 'cardId', null,
  (e ->> 'grade')::numeric, coalesce((e ->> 'isBlackLabel')::boolean, false) and (e ->> 'grade')::numeric = 10,
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,centering}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,corners}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,edges}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,surface}')::numeric, (e ->> 'grade')::numeric), 1))),
  now(), 'listing', l.id, 3
from public.legacy_market_listings l
join public.players seller on seller.id = l.seller
cross join lateral (select l.item -> 'slab' as e) x
where l.status = 'active' and l.kind = 'slab'
  and (e ->> 'grade')::numeric in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10)
  and exists (select 1 from public.cards c where c.id = e ->> 'cardId');

-- 9d. slabs of deliveries not yet received (applied to their recipient right away)
insert into staged_slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at, source, priority)
select coalesce(nullif(e ->> 'uid', ''), pg_temp.new_uid()), e ->> 'cardId', d.user_id,
  (e ->> 'grade')::numeric, coalesce((e ->> 'isBlackLabel')::boolean, false) and (e ->> 'grade')::numeric = 10,
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,centering}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,corners}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,edges}')::numeric, (e ->> 'grade')::numeric), 1))),
  least(10, greatest(1, round(coalesce((e #>> '{subgrades,surface}')::numeric, (e ->> 'grade')::numeric), 1))),
  now(), 'delivery', 4
from public.legacy_deliveries d
join public.players pl on pl.id = d.user_id
cross join lateral jsonb_array_elements(coalesce(d.payload -> 'slabs', '[]'::jsonb)) e
where (e ->> 'grade')::numeric in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10)
  and exists (select 1 from public.cards c where c.id = e ->> 'cardId');

update staged_slabs set uid = pg_temp.new_uid()
where id in (select id from (select id, row_number() over (partition by uid order by priority, acquired_at desc, id) as rn
                             from staged_slabs) ranked where rn > 1);

insert into public.slabs (id, uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at)
select id, uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at from staged_slabs;

insert into public.card_completions (player_id, card_id)
select s.user_id, e.key
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each(coalesce(s.data -> 'completeGems', '{}'::jsonb)) e
join public.cards c on c.id = e.key
where e.value = 'true'::jsonb;

insert into public.player_achievements (player_id, achievement_id)
select s.user_id, e.key
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each(coalesce(s.data -> 'achieved', '{}'::jsonb)) e
where e.value = 'true'::jsonb;

insert into public.bonus_claims (player_id, kind)
select s.user_id, 'discord_login'::public.bonus_kind from public.legacy_saves s join public.players pl on pl.id = s.user_id
where coalesce((s.data ->> 'discordBonus')::boolean, false)
union all
select s.user_id, 'server_join'::public.bonus_kind from public.legacy_saves s join public.players pl on pl.id = s.user_id
where coalesce((s.data ->> 'serverBonus')::boolean, false);

-- Cosmetics: monthly champion titles were stored as per-player labels; they become catalog rows
insert into public.cosmetics (id, slot, origin, label)
select distinct on (l.key) l.key, 'title'::public.cosmetic_slot, 'monthly_champion'::public.cosmetic_origin, l.value
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each_text(coalesce(s.data #> '{cosmetics,labels}', '{}'::jsonb)) l
where l.key like 'title:%'
on conflict (id) do nothing;

insert into public.player_cosmetics (player_id, cosmetic_id)
select s.user_id, e.key
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each(coalesce(s.data #> '{cosmetics,owned}', '{}'::jsonb)) e
join public.cosmetics c on c.id = e.key
where e.value = 'true'::jsonb;

insert into public.player_equipped_cosmetics (player_id, slot, cosmetic_id)
select s.user_id, c.slot, c.id
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each_text(coalesce(s.data #> '{cosmetics,equipped}', '{}'::jsonb)) e
join public.cosmetics c on c.id = e.value and c.slot::text = e.key
join public.player_cosmetics pc on pc.player_id = s.user_id and pc.cosmetic_id = c.id;

-- Quests: only the current day / week matter, stale periods are dropped
insert into public.quest_progress (player_id, period, period_start, metric, value)
select s.user_id, 'daily'::public.quest_period, (s.data #>> '{quests,day}')::date, e.key::public.quest_metric, floor(e.value::numeric)::int
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each_text(coalesce(s.data #> '{quests,d}', '{}'::jsonb)) e
where s.data #>> '{quests,day}' is not null and e.key = any (enum_range(null::public.quest_metric)::text[]) and floor(e.value::numeric) >= 1
union all
select s.user_id, 'weekly'::public.quest_period, (s.data #>> '{quests,week}')::date, e.key::public.quest_metric, floor(e.value::numeric)::int
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each_text(coalesce(s.data #> '{quests,w}', '{}'::jsonb)) e
where s.data #>> '{quests,week}' is not null and e.key = any (enum_range(null::public.quest_metric)::text[]) and floor(e.value::numeric) >= 1;

insert into public.quest_claims (player_id, quest_id, period_start)
select s.user_id, split_part(e.key, '@', 1), split_part(e.key, '@', 2)::date
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join lateral jsonb_each(coalesce(s.data #> '{quests,claimed}', '{}'::jsonb)) e
where e.value = 'true'::jsonb and e.key ~ '^[^@]+@\d{4}-\d{2}-\d{2}$';

insert into public.game_plays (player_id, mode, play_day, plays)
select s.user_id, m.mode::public.game_mode, (s.data #>> '{games,day}')::date, pg_temp.to_nat(s.data #>> array['games', m.mode])
from public.legacy_saves s
join public.players pl on pl.id = s.user_id
cross join (values ('pixel'), ('zoom')) m (mode)
where s.data #>> '{games,day}' is not null and pg_temp.to_nat(s.data #>> array['games', m.mode]) > 0;

insert into public.monthly_grading (month, player_id, graded, updated_at, reward_claimed_at)
select (m.month || '-01')::date, m.user_id, m.graded, m.updated_at,
  case when coalesce((s.data #> '{monthlyClaimed}') -> m.month = 'true'::jsonb, false) then now() end
from public.legacy_monthly_stats m
join public.players pl on pl.id = m.user_id
left join public.legacy_saves s on s.user_id = m.user_id
where m.month ~ '^\d{4}-\d{2}$';

-- Trades (history included). Items of resolved trades are matched by uid when the slab still exists.
insert into public.trades (id, proposer_id, recipient_id, status, created_at, resolved_at)
select t.id, t.from_user, t.to_user, t.status::public.trade_status, t.created_at, t.resolved_at
from public.legacy_trades t
join public.players a on a.id = t.from_user
join public.players b on b.id = t.to_user
where t.from_user <> t.to_user;

insert into public.trade_cards (trade_id, side, card_id, quantity)
select t.id, side.side::public.trade_side, e.key, floor(e.value::numeric)::int
from public.legacy_trades t
join public.trades nt on nt.id = t.id
cross join lateral (values ('offer', t.offer), ('want', t.want)) side (side, items)
cross join lateral jsonb_each_text(coalesce(side.items -> 'cards', '{}'::jsonb)) e
join public.cards c on c.id = e.key
where floor(e.value::numeric) >= 1
on conflict do nothing;

insert into public.trade_slabs (trade_id, side, slab_id)
select st.source_ref, 'offer'::public.trade_side, st.id from staged_slabs st where st.source = 'trade_offer'
on conflict do nothing;

insert into public.trade_slabs (trade_id, side, slab_id)
select t.id, side.side::public.trade_side, s.id
from public.legacy_trades t
join public.trades nt on nt.id = t.id
cross join lateral (values ('offer', t.offer), ('want', t.want)) side (side, items)
cross join lateral jsonb_array_elements(coalesce(side.items -> 'slabs', '[]'::jsonb)) e
join public.slabs s on s.uid = e ->> 'uid' and s.card_id = e ->> 'cardId'
where (t.status <> 'pending' and side.side = 'offer')
   or (side.side = 'want' and (t.status <> 'pending' or s.owner_id = t.to_user))
on conflict do nothing;

-- A pending trade whose wanted slab no longer exists in the recipient's inventory can never be accepted
-- as described: cancel it and hand the escrow back to the proposer.
create temp table broken_trades as
select t.id from public.legacy_trades t
join public.trades nt on nt.id = t.id and nt.status = 'pending'
where jsonb_array_length(coalesce(t.want -> 'slabs', '[]'::jsonb))
    <> (select count(*) from public.trade_slabs ts where ts.trade_id = t.id and ts.side = 'want');

update public.slabs s set owner_id = nt.proposer_id
from public.trade_slabs ts
join public.trades nt on nt.id = ts.trade_id
where ts.slab_id = s.id and ts.side = 'offer' and ts.trade_id in (select id from broken_trades);

insert into public.player_cards (player_id, card_id, quantity)
select nt.proposer_id, tc.card_id, tc.quantity
from public.trade_cards tc join public.trades nt on nt.id = tc.trade_id
where tc.side = 'offer' and tc.trade_id in (select id from broken_trades)
on conflict (player_id, card_id) do update set quantity = public.player_cards.quantity + excluded.quantity;

update public.trades set status = 'cancelled', resolved_at = now() where id in (select id from broken_trades);

-- Active market listings (sold / cancelled ones were never displayed)
insert into public.market_listings (id, seller_id, card_id, slab_id, price, status, created_at)
select l.id, l.seller, l.card_id, st.id, l.price, 'active'::public.listing_status, l.created_at
from public.legacy_market_listings l
join public.players seller on seller.id = l.seller
join public.cards c on c.id = l.card_id
left join staged_slabs st on st.source = 'listing' and st.source_ref = l.id
where l.status = 'active' and l.price > 0 and (l.kind = 'card' or st.id is not null);

-- Deliveries not yet received: credit them now (their notes are dropped)
update public.players p set
  coins = p.coins + d.coins, gems = p.gems + d.gems
from (select user_id,
        sum(pg_temp.to_nat(payload ->> 'coins')) as coins, sum(pg_temp.to_nat(payload ->> 'gems')) as gems
      from public.legacy_deliveries group by user_id) d
where p.id = d.user_id;

insert into public.player_cards (player_id, card_id, quantity)
select d.user_id, e.key, sum(floor(e.value::numeric))::int
from public.legacy_deliveries d
join public.players pl on pl.id = d.user_id
cross join lateral jsonb_each_text(coalesce(d.payload -> 'cards', '{}'::jsonb)) e
join public.cards c on c.id = e.key
where floor(e.value::numeric) >= 1
group by d.user_id, e.key
on conflict (player_id, card_id) do update set quantity = public.player_cards.quantity + excluded.quantity;

update public.player_stats ps set
  sales = ps.sales + d.sales, trades_completed = ps.trades_completed + d.trades
from (select user_id,
        sum(pg_temp.to_nat(payload #>> '{stats,sales}')) as sales, sum(pg_temp.to_nat(payload #>> '{stats,trades}')) as trades
      from public.legacy_deliveries group by user_id) d
where ps.player_id = d.user_id;

drop table staged_slabs;
drop table broken_trades;

-- 10. Read models -----------------------------------------------------------------------------------------
-- Rankings are computed from the inventory instead of being cached on the profile by a trigger.
create view public.player_progress as
select p.id as player_id,
  coalesce(c.unique_cards, 0) as unique_cards,
  coalesce(c.total_cards, 0) as total_cards,
  coalesce(s.graded_count, 0) as graded_count,
  coalesce(s.best_grade, 0) as best_grade,
  coalesce(g.graded_pairs, 0) as graded_pairs,
  coalesce(g.complete_cards, 0) as complete_cards,
  coalesce(c.rarity_points, 0) + coalesce(g.graded_pairs, 0) * 2 + coalesce(g.complete_cards, 0) * 20 as score,
  1 + floor(sqrt((coalesce(c.rarity_points, 0) + coalesce(g.graded_pairs, 0) * 2 + coalesce(g.complete_cards, 0) * 20) / 3.0))::int as level
from public.players p
left join lateral (
  select count(*)::int as unique_cards, sum(pc.quantity)::int as total_cards,
         sum(public.rarity_score(cd.rarity))::int as rarity_points
  from public.player_cards pc join public.cards cd on cd.id = pc.card_id
  where pc.player_id = p.id) c on true
left join lateral (
  select count(*)::int as graded_count, max(grade) as best_grade
  from public.slabs where owner_id = p.id) s on true
left join lateral (
  select (select count(*) from (select distinct card_id, grade from public.slabs where owner_id = p.id) d)::int as graded_pairs,
         (select count(*) from (select sl.card_id from public.slabs sl where sl.owner_id = p.id
                                group by sl.card_id having count(distinct sl.grade) = 11) f
          where exists (select 1 from public.player_cards pc where pc.player_id = p.id and pc.card_id = f.card_id))::int as complete_cards
  ) g on true;

create view public.player_appearance as
select p.id as player_id,
  (select c.label from public.player_equipped_cosmetics e join public.cosmetics c on c.id = e.cosmetic_id
   where e.player_id = p.id and e.slot = 'title') as title,
  (select split_part(e.cosmetic_id, ':', 2) from public.player_equipped_cosmetics e where e.player_id = p.id and e.slot = 'banner') as banner,
  (select split_part(e.cosmetic_id, ':', 2) from public.player_equipped_cosmetics e where e.player_id = p.id and e.slot = 'frame') as frame,
  (select split_part(e.cosmetic_id, ':', 2) from public.player_equipped_cosmetics e where e.player_id = p.id and e.slot = 'cardback') as cardback
from public.players p;

-- The 8 best graded cards, shown on the public profile
create view public.player_showcase as
select p.id as player_id,
  (select coalesce(jsonb_agg(jsonb_build_object('cardId', t.card_id, 'grade', t.grade, 'bl', t.black_label)
                             order by t.grade desc, t.quality desc), '[]'::jsonb)
   from (select card_id, grade, black_label, quality from public.slabs
         where owner_id = p.id order by grade desc, quality desc limit 8) t) as showcase
from public.players p;

create view public.leaderboard as
select p.username, pr.level, pr.score, pr.unique_cards, pr.total_cards, pr.graded_count, pr.best_grade,
       pr.graded_pairs, pr.complete_cards, ap.title, ap.frame, p.avatar_url
from public.players p
join public.player_progress pr on pr.player_id = p.id
join public.player_appearance ap on ap.player_id = p.id
where p.is_public;

create view public.public_profiles as
select p.username, pr.level, pr.score, pr.unique_cards, pr.total_cards, pr.graded_count, pr.best_grade,
       pr.graded_pairs, pr.complete_cards, ap.title, ap.banner, ap.frame, p.bio, p.avatar_url, sc.showcase
from public.players p
join public.player_progress pr on pr.player_id = p.id
join public.player_appearance ap on ap.player_id = p.id
join public.player_showcase sc on sc.player_id = p.id
where p.is_public;

create view public.monthly_leaderboard as
select to_char(m.month, 'YYYY-MM') as month, p.username, m.graded, ap.title, ap.frame, p.avatar_url
from public.monthly_grading m
join public.players p on p.id = m.player_id
join public.player_appearance ap on ap.player_id = p.id
where p.is_public;

-- 11. Access: the browser only reads the public views; everything else goes through the Edge Function -------
do $$
declare t text;
begin
  foreach t in array array[
    'players', 'player_stats', 'player_cards', 'slabs', 'card_completions', 'player_achievements', 'quest_progress',
    'quest_claims', 'game_plays', 'game_rounds', 'bonus_claims', 'monthly_grading', 'cosmetics', 'player_cosmetics',
    'player_equipped_cosmetics', 'trades', 'trade_cards', 'trade_slabs', 'market_listings', 'notifications']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

revoke all on public.player_progress, public.player_appearance, public.player_showcase from anon, authenticated;
revoke all on public.leaderboard, public.public_profiles, public.monthly_leaderboard from anon, authenticated;
grant select on public.leaderboard, public.public_profiles, public.monthly_leaderboard to anon, authenticated;
grant select on public.player_progress, public.player_appearance, public.player_showcase to service_role;
