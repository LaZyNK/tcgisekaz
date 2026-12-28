-- One banner per common card, won at random for coins (action `draw_banner`). They have no price: `buy_cosmetic` refuses them.
-- Like the banners of the shop, `banner:a001` shows card 001.
insert into public.cosmetics (id, slot, origin, price, label)
select 'banner:a' || id, 'banner', 'draw', null, name from public.cards where rarity = 'C' and id ~ '^\d{3}$'
on conflict (id) do nothing;
