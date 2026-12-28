-- Banners won by a draw paid with coins (see the next migration).
-- On its own: a new enum value cannot be used in the transaction that adds it.
alter type public.cosmetic_origin add value if not exists 'draw';
