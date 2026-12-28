-- The banner booster deals every rarity: one banner per card, except the cards whose banner is sold in the shop.
insert into public.cosmetics (id, slot, origin, price, label)
select 'banner:a' || id, 'banner', 'draw', null, name from public.cards where id ~ '^\d{3}$'
on conflict (id) do nothing;
