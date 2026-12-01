-- A sixth rarity, the variante (VAR): an alternate version of a card, rarer than a secret.
--
-- On its own because a value added to an enum cannot be used before the transaction that adds it commits: the
-- chibi_edition migration, which scores and inserts the first variantes, must run after this one.

alter type public.card_rarity add value if not exists 'VAR' after 'SEC';
