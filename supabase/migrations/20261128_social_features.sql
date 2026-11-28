-- Phase 3 : profils, quêtes/succès, classement mensuel, cosmétiques, échanges, marché.
-- Tout passe par l'Edge Function "game" (service_role) ; le navigateur ne lit que des vues publiques.

-- 0) Sécurité : le navigateur n'a pas à toucher ces tables (TRUNCATE & co étaient accordés par défaut)
revoke all on public.profiles, public.cards_ref, public.bonus_claims from anon, authenticated;

-- 1) Profils enrichis
alter table public.profiles
  add column if not exists name_locked boolean not null default false,
  add column if not exists name_changed_at timestamptz,
  add column if not exists is_public boolean not null default true,
  add column if not exists bio text,
  add column if not exists title text,
  add column if not exists banner text,
  add column if not exists frame text,
  add column if not exists cardback text,
  add column if not exists avatar_url text,
  add column if not exists showcase jsonb;

create unique index if not exists profiles_username_lower_idx on public.profiles (lower(username));

-- Le pseudo est choisi à la création (unique) puis n'est plus écrasé par le nom Discord
create or replace function public.refresh_profile()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_unique int; v_total int; v_rarity int; v_graded int; v_best numeric; v_pairs int; v_complete int; v_score int;
  v_did text; v_name text; v_base text; v_n int := 0; v_avatar text;
begin
  select count(*), coalesce(sum(h.qty), 0),
    coalesce(sum(case r.rarity when 'C' then 1 when 'UC' then 2 when 'R' then 5 when 'UR' then 12 when 'SEC' then 30 else 0 end), 0)
  into v_unique, v_total, v_rarity
  from (select key as id, value::int as qty from jsonb_each_text(coalesce(new.data->'collection', '{}'::jsonb))) h
  join public.cards_ref r on r.id = h.id where h.qty > 0;

  select count(*), coalesce(max((e->>'grade')::numeric), 0) into v_graded, v_best
  from jsonb_array_elements(coalesce(new.data->'gradedCards', '[]'::jsonb)) e;

  select count(*) into v_pairs from (
    select distinct e->>'cardId' as id, (e->>'grade')::numeric as grade
    from jsonb_array_elements(coalesce(new.data->'gradedCards', '[]'::jsonb)) e) p
  join public.cards_ref r on r.id = p.id
  where p.grade in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10);

  select count(*) into v_complete from (
    select p.id from (
      select distinct e->>'cardId' as id, (e->>'grade')::numeric as grade
      from jsonb_array_elements(coalesce(new.data->'gradedCards', '[]'::jsonb)) e) p
    where p.grade in (1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10)
    group by p.id having count(*) = 11) full_cards
  join (select key as id from jsonb_each_text(coalesce(new.data->'collection', '{}'::jsonb)) where value::int > 0) o on o.id = full_cards.id
  join public.cards_ref r on r.id = full_cards.id;

  v_score := v_rarity + v_pairs * 2 + v_complete * 20;

  select u.raw_user_meta_data->>'provider_id',
         regexp_replace(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', 'Joueur'), '[^A-Za-z0-9._-]', '', 'g'),
         u.raw_user_meta_data->>'avatar_url'
  into v_did, v_name, v_avatar from auth.users u where u.id = new.user_id;
  if v_name is null or length(v_name) < 3 then v_name := 'Joueur' || substr(replace(new.user_id::text, '-', ''), 1, 4); end if;
  v_name := left(v_name, 24);

  -- pseudo unique à la création
  if not exists (select 1 from public.profiles where user_id = new.user_id) then
    v_base := v_name;
    while exists (select 1 from public.profiles where lower(username) = lower(v_name)) loop
      v_n := v_n + 1; v_name := left(v_base, 24 - length(v_n::text)) || v_n::text;
    end loop;
  end if;

  insert into public.profiles (user_id, discord_id, username, unique_cards, total_cards, graded_count, best_grade, graded_pairs, complete_cards, score, level, avatar_url, updated_at)
  values (new.user_id, v_did, v_name, v_unique, v_total, v_graded, v_best, v_pairs, v_complete, v_score, 1 + floor(sqrt(v_score / 3.0))::int, v_avatar, now())
  on conflict (user_id) do update set
    discord_id = excluded.discord_id, unique_cards = excluded.unique_cards, total_cards = excluded.total_cards,
    graded_count = excluded.graded_count, best_grade = excluded.best_grade, graded_pairs = excluded.graded_pairs,
    complete_cards = excluded.complete_cards, score = excluded.score, level = excluded.level,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url), updated_at = now();
  return new;
end;
$function$;

-- 2) Vues publiques (sans discord_id ni user_id)
drop view if exists public.leaderboard;
create view public.leaderboard as
  select username, level, score, unique_cards, total_cards, graded_count, best_grade, graded_pairs, complete_cards, title, frame, avatar_url
  from public.profiles where is_public;
create view public.public_profiles as
  select username, level, score, unique_cards, total_cards, graded_count, best_grade, graded_pairs, complete_cards,
         title, banner, frame, bio, avatar_url, showcase
  from public.profiles where is_public;

-- 3) Classement mensuel (cartes gradées dans le mois)
create table if not exists public.monthly_stats (
  month text not null, user_id uuid not null, graded int not null default 0, updated_at timestamptz not null default now(),
  primary key (month, user_id)
);
create view public.monthly_leaderboard as
  select m.month, p.username, m.graded, p.title, p.frame, p.avatar_url
  from public.monthly_stats m join public.profiles p on p.user_id = m.user_id where p.is_public;

-- 4) Échanges, marché, livraisons
create table if not exists public.trades (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null, to_user uuid not null, from_name text not null, to_name text not null,
  offer jsonb not null, want jsonb not null, status text not null default 'pending',
  created_at timestamptz not null default now(), resolved_at timestamptz
);
create index if not exists trades_from_idx on public.trades (from_user, status);
create index if not exists trades_to_idx on public.trades (to_user, status);
create table if not exists public.market_listings (
  id uuid primary key default gen_random_uuid(),
  seller uuid not null, seller_name text not null, kind text not null, card_id text not null,
  item jsonb not null, price int not null, status text not null default 'active',
  buyer uuid, created_at timestamptz not null default now(), sold_at timestamptz
);
create index if not exists market_active_idx on public.market_listings (status, card_id);
create index if not exists market_seller_idx on public.market_listings (seller, status);
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null, kind text not null default 'bundle', payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists deliveries_user_idx on public.deliveries (user_id);

alter table public.monthly_stats enable row level security;
alter table public.trades enable row level security;
alter table public.market_listings enable row level security;
alter table public.deliveries enable row level security;
revoke all on public.monthly_stats, public.trades, public.market_listings, public.deliveries from anon, authenticated;
grant all on public.monthly_stats, public.trades, public.market_listings, public.deliveries to service_role;
grant select, insert, update, delete on public.profiles to service_role;
revoke all on public.leaderboard, public.public_profiles, public.monthly_leaderboard from anon, authenticated;
grant select on public.leaderboard, public.public_profiles, public.monthly_leaderboard to anon, authenticated;

-- 5) Écriture atomique : sauvegarde + opérations liées (échanges, marché, livraisons, stats) en une transaction
create or replace function public.commit_save(p_user uuid, p_version int, p_data jsonb, p_claim uuid[], p_ops jsonb)
returns text language plpgsql security definer set search_path to 'public' as $$
declare op jsonb; n int;
begin
  begin
    update public.saves set data = p_data, version = p_version + 1, updated_at = now() where user_id = p_user and version = p_version;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'conflict'; end if;
    if p_claim is not null and coalesce(array_length(p_claim, 1), 0) > 0 then
      delete from public.deliveries where user_id = p_user and id = any(p_claim);
      get diagnostics n = row_count;
      if n <> array_length(p_claim, 1) then raise exception 'conflict'; end if;
    end if;
    for op in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) loop
      case op->>'t'
        when 'deliver' then
          insert into public.deliveries (user_id, payload) values ((op->>'user')::uuid, op->'payload');
        when 'trade_new' then
          insert into public.trades (from_user, to_user, from_name, to_name, offer, want)
          values ((op->>'from')::uuid, (op->>'to')::uuid, op->>'from_name', op->>'to_name', op->'offer', op->'want');
        when 'trade_set' then
          update public.trades set status = op->>'to', resolved_at = now() where id = (op->>'id')::uuid and status = op->>'from';
          get diagnostics n = row_count;
          if n <> 1 then raise exception 'conflict'; end if;
        when 'listing_new' then
          insert into public.market_listings (seller, seller_name, kind, card_id, item, price)
          values (p_user, op->>'seller_name', op->>'kind', op->>'card_id', op->'item', (op->>'price')::int);
        when 'listing_set' then
          update public.market_listings set status = op->>'to', buyer = nullif(op->>'buyer', '')::uuid,
            sold_at = case when op->>'to' = 'sold' then now() else null end
          where id = (op->>'id')::uuid and status = op->>'from';
          get diagnostics n = row_count;
          if n <> 1 then raise exception 'conflict'; end if;
        when 'monthly_inc' then
          insert into public.monthly_stats (month, user_id, graded) values (op->>'month', p_user, (op->>'n')::int)
          on conflict (month, user_id) do update set graded = public.monthly_stats.graded + excluded.graded, updated_at = now();
        else raise exception 'bad_op';
      end case;
    end loop;
    return 'ok';
  exception when others then
    return 'fail:' || sqlerrm;
  end;
end $$;
revoke execute on function public.commit_save(uuid, int, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.commit_save(uuid, int, jsonb, uuid[], jsonb) to service_role;
