-- Player roles. An `admin` can use the admin section of the site (the `admin_*` actions of the `game` Edge Function).
--
-- Admins are set by hand, from the Supabase dashboard (table editor or SQL editor), and nowhere else:
--   * the browser has no access to `players` (row level security, no grant to `anon` / `authenticated`);
--   * no action of the `game` function writes `role`, and the trigger below refuses it if one ever does.
-- The function connects with the same database role as the dashboard, so the trigger tells them apart with a marker the
-- function sets on each of its transactions (`set local tcg.caller = 'game'`, see core/db.ts).

create type public.player_role as enum ('user', 'admin');

alter table public.players add column role public.player_role not null default 'user';

create function public.guard_player_role() returns trigger language plpgsql as
$$
begin
  if current_setting('tcg.caller', true) = 'game'
     and ((tg_op = 'INSERT' and new.role <> 'user') or (tg_op = 'UPDATE' and new.role is distinct from old.role)) then
    raise exception 'the role of a player can only be changed from the Supabase dashboard' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger players_guard_role before insert or update of role on public.players
  for each row execute function public.guard_player_role();
