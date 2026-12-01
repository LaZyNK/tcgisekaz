-- The shop sells for coins as well as gems, and has new items: sleeves, card backs, frames, banners and titles.
-- Apply after sleeve_slot (it adds the 'sleeve' slot). The browser lists the same items (`COSM` in social.js).

alter table public.cosmetics
  add column currency text not null default 'gems' constraint cosmetics_currency check (currency in ('coins', 'gems'));

insert into public.cosmetics (id, slot, origin, price, label, currency) values
  ('sleeve:clear', 'sleeve', 'shop', 300, null, 'coins'),
  ('sleeve:ruby', 'sleeve', 'shop', 500, null, 'coins'),
  ('sleeve:sapphire', 'sleeve', 'shop', 500, null, 'coins'),
  ('sleeve:jade', 'sleeve', 'shop', 500, null, 'coins'),
  ('sleeve:sakura', 'sleeve', 'shop', 40, null, 'gems'),
  ('sleeve:chibi', 'sleeve', 'shop', 60, null, 'gems'),
  ('sleeve:holo', 'sleeve', 'shop', 120, null, 'gems'),
  ('sleeve:obsidian', 'sleeve', 'shop', 150, null, 'gems'),
  ('back:night', 'cardback', 'shop', 400, null, 'coins'),
  ('back:sakura', 'cardback', 'shop', 600, null, 'coins'),
  ('back:chibi', 'cardback', 'shop', 50, null, 'gems'),
  ('back:rainbow', 'cardback', 'shop', 100, null, 'gems'),
  ('frame:bronze', 'frame', 'shop', 250, null, 'coins'),
  ('frame:silver', 'frame', 'shop', 400, null, 'coins'),
  ('banner:forest', 'banner', 'shop', 300, null, 'coins'),
  ('banner:chibi', 'banner', 'shop', 500, null, 'coins'),
  ('title:petit', 'title', 'shop', 200, 'Petit collectionneur', 'coins'),
  ('title:chibi', 'title', 'shop', 800, 'Fan de Chibi', 'coins')
on conflict (id) do nothing;
