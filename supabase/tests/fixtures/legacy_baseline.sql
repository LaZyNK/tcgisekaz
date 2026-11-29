-- Schema as it was in production before the relational model migration.
-- The original table definitions were created outside the repo, so this is reconstructed from the code and the
-- early migrations. Used to test migrations and to give the integration tests a database to run on.
-- Apply it first, then the migrations in supabase/migrations.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

-- Supabase grants every new table and view of `public` to these roles, with all privileges. A migration that creates one the
-- browser may read must take the rest away itself (`revoke all`, then `grant select`): without this line the tests cannot tell.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

create schema if not exists auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

-- Supabase Storage, reduced to what the migrations touch
create schema if not exists storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]
);

create table public.cards_ref (
  id text primary key, name text not null, rarity text not null, edition text not null,
  series text, handmade boolean default false
);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  discord_id text, username text not null,
  unique_cards int not null default 0, total_cards int not null default 0, graded_count int not null default 0,
  best_grade numeric not null default 0, graded_pairs int not null default 0, complete_cards int not null default 0,
  score int not null default 0, level int not null default 1, avatar_url text, updated_at timestamptz not null default now()
);

create table public.saves (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null, version int not null default 1, updated_at timestamptz not null default now()
);
alter table public.saves enable row level security;
create policy "lire sa sauvegarde" on public.saves for select using (auth.uid() = user_id);

create table public.bonus_claims (
  discord_id text not null, bonus text not null, claimed_at timestamptz not null default now(),
  primary key (discord_id, bonus)
);

-- Placeholder replaced by the real body in 20261128_social_features.sql
create function public.refresh_profile() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger saves_refresh_profile after insert or update on public.saves
  for each row execute function public.refresh_profile();
