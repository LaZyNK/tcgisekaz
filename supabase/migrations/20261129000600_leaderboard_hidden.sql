-- Hiding a player from the leaderboards, decided by an admin (the admin section of the site).
--
-- A hidden player is in no leaderboard and takes no prize: the public views leave them out, and the monthly ranking
-- (computed by the `game` function, see repositories/monthly.ts) does not count them, so the players below move up.
-- Not the same as `is_public`, which the player chooses and which only hides them from the lists: a private player
-- keeps their rank and their prize.

alter table public.players add column leaderboard_hidden boolean not null default false;

-- Same columns as before, so the grants of the browser roles (read only) are kept by `create or replace`.
create or replace view public.leaderboard as
select p.username, pr.level, pr.score, pr.unique_cards, pr.total_cards, pr.graded_count, pr.best_grade,
       pr.graded_pairs, pr.complete_cards, ap.title, ap.frame, p.avatar_url
from public.players p
join public.player_progress pr on pr.player_id = p.id
join public.player_appearance ap on ap.player_id = p.id
where p.is_public and not p.leaderboard_hidden;

create or replace view public.monthly_leaderboard as
select to_char(m.month, 'YYYY-MM') as month, p.username, m.graded, ap.title, ap.frame, p.avatar_url
from public.monthly_grading m
join public.players p on p.id = m.player_id
join public.player_appearance ap on ap.player_id = p.id
where p.is_public and not p.leaderboard_hidden;
