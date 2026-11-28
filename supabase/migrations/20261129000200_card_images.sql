-- Card images move from the static site to Supabase Storage, under random file names.
--
-- Players must not be able to see the image of a card they have not discovered by guessing or listing file names, so:
--   * the files are named with a random UUID, kept in `card_images` (not readable by the browser);
--   * the `game` Edge Function hands out a card's URL only when a feature shows that card to the player;
--   * the buckets are public (the browser loads the image directly) but nothing allows listing them.
--
-- `card_crops` does the same for the Pixel / Zoom mini-games: the crops are rendered ahead of time
-- (supabase/scripts/upload-card-images.ts) so the browser never receives the full image of the card to guess.

-- 1. File names ---------------------------------------------------------------------------------------------
create table public.card_images (
  card_id text primary key references public.cards (id) on delete cascade,
  path text not null unique default gen_random_uuid()::text || '.webp'
);

-- `variant` describes the crop (see domain/crops.ts); the path must not reveal the card it comes from
create table public.card_crops (
  card_id text not null references public.cards (id) on delete cascade,
  variant text not null,
  path text not null unique default gen_random_uuid()::text || '.webp',
  primary key (card_id, variant)
);

-- A card gets its file name when it is created, so adding a card never has to remember it
create function public.assign_card_image() returns trigger language plpgsql as
$$ begin insert into public.card_images (card_id) values (new.id); return new; end $$;
create trigger cards_assign_image after insert on public.cards for each row execute function public.assign_card_image();

insert into public.card_images (card_id) select id from public.cards;

-- 2. Access: server only ------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['card_images', 'card_crops']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- 3. Buckets ------------------------------------------------------------------------------------------------
-- A public bucket serves any object whose exact URL is known. Do NOT add a SELECT policy on storage.objects for
-- these buckets: it would let anyone list every file name, which is the thing this migration prevents.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('card-images', 'card-images', true, 5242880, array['image/webp']),
  ('card-crops', 'card-crops', true, 524288, array['image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
