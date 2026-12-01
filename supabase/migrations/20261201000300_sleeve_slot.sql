-- A fifth cosmetic slot, the sleeve: a protective sleeve drawn around the cards a player sees.
--
-- On its own because a value added to an enum cannot be used before the transaction that adds it commits: the shop
-- migration, which sells the first sleeves, must run after this one.

alter type public.cosmetic_slot add value if not exists 'sleeve';
