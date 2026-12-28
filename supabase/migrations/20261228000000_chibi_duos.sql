-- Three more secret duos for the Chibi edition (E5): 68 cards, 10 of them secret.
-- The function must already share the weight of the secret cards between 10 (EDITION_DROP_WEIGHTS in config/rarity.ts).
-- A plain insert on purpose, like the first 65: an id already taken fails instead of being skipped.

insert into public.cards (id, name, rarity, edition, series, handmade, emoji, bg) values
  ('171', 'Le Héros et son Louveteau', 'SEC', 'E5', null, false, '🌌', 'linear-gradient(135deg, #312e81, #22d3ee)'),
  ('172', 'Le Mage et son Dragon d''Encre', 'SEC', 'E5', null, false, '🪄', 'linear-gradient(135deg, #0f172a, #d4a94e)'),
  ('173', 'Duel Soleil contre Lune', 'SEC', 'E5', null, false, '🌗', 'linear-gradient(135deg, #f59e0b, #4338ca)');
