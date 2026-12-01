-- Edition 4, CHIBI: 60 cards (ids 106 to 165), the cult characters of the first three editions in chibi form.
-- 23 C, 14 UC, 10 R, 7 UR, 4 SEC and the first 2 variantes. Apply after variant_rarity (it adds the VAR value).
--
-- The cards are those of the `CARD_DATABASE` copy in cards.js. They have no image yet: the browser draws their emoji
-- and gradient until one is uploaded from the admin section (the card_images trigger gives each one a file name).

-- Score points of a variante (the browser's RARITY_POINTS says the same)
create or replace function public.rarity_score(r public.card_rarity) returns int
  language sql immutable parallel safe as
$$ select case r when 'C' then 1 when 'UC' then 2 when 'R' then 5 when 'UR' then 12 when 'SEC' then 30 when 'VAR' then 60 end $$;

insert into public.cards (id, name, rarity, edition, series, handmade, emoji, bg) values
  ('106', 'Chibi Louveteau Astral', 'C', 'E5', null, false, '🐺', 'linear-gradient(135deg, #3730a3, #a5b4fc)'),
  ('107', 'Chibi Feu Follet', 'C', 'E5', null, false, '🌿', 'linear-gradient(135deg, #047857, #6ee7b7)'),
  ('108', 'Chibi Lapin d''Écorce', 'C', 'E5', null, false, '🐇', 'linear-gradient(135deg, #4d7c0f, #bef264)'),
  ('109', 'Chibi Hibou de Brume', 'C', 'E5', null, false, '🦉', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('110', 'Chibi Champignon Sporé', 'C', 'E5', null, false, '🍄', 'linear-gradient(135deg, #b91c1c, #fca5a5)'),
  ('111', 'Chibi Renardeau des Brumes', 'C', 'E5', null, false, '🦊', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('112', 'Chibi Gobelin Mineur', 'C', 'E5', null, false, '👺', 'linear-gradient(135deg, #4d7c0f, #bef264)'),
  ('113', 'Chibi Corbeau Messager', 'C', 'E5', null, false, '🐦', 'linear-gradient(135deg, #3730a3, #a5b4fc)'),
  ('114', 'Chibi Golem de Basalte', 'C', 'E5', null, false, '🪨', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('115', 'Chibi Scarabée de Jade', 'C', 'E5', null, false, '🪲', 'linear-gradient(135deg, #047857, #6ee7b7)'),
  ('116', 'Chibi Torche Vivante', 'C', 'E5', null, false, '🔥', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('117', 'Chibi Poisson-Lanterne', 'C', 'E5', null, false, '🐠', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('118', 'Chibi Crabe Cuirassé', 'C', 'E5', null, false, '🦀', 'linear-gradient(135deg, #b91c1c, #fca5a5)'),
  ('119', 'Chibi Tortue des Récifs', 'C', 'E5', null, false, '🐢', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('120', 'Chibi Phoque Givré', 'C', 'E5', null, false, '🦭', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('121', 'Chibi Pingouin Glissant', 'C', 'E5', null, false, '🐧', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('122', 'Chibi Bulle Vivante', 'C', 'E5', null, false, '🫧', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('123', 'Chibi Loutre Pilleuse', 'C', 'E5', null, false, '🦦', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('124', 'Chibi Poisson-Globe', 'C', 'E5', null, false, '🐡', 'linear-gradient(135deg, #a16207, #fde047)'),
  ('125', 'Chibi Robot Sentinelle', 'C', 'E5', null, false, '🤖', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('126', 'Chibi Alien Curieux', 'C', 'E5', null, false, '👽', 'linear-gradient(135deg, #4d7c0f, #bef264)'),
  ('127', 'Chibi Soucoupe Rebelle', 'C', 'E5', null, false, '🛸', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('128', 'Chibi Ampoule Vivante', 'C', 'E5', null, false, '💡', 'linear-gradient(135deg, #a16207, #fde047)'),
  ('129', 'Chibi Alchimiste Lunaire', 'UC', 'E5', null, false, '🧪', 'linear-gradient(135deg, #6d28d9, #c4b5fd)'),
  ('130', 'Chibi Archère Sylvestre', 'UC', 'E5', null, false, '🧝', 'linear-gradient(135deg, #047857, #6ee7b7)'),
  ('131', 'Chibi Sorcier des Marais', 'UC', 'E5', null, false, '🧙', 'linear-gradient(135deg, #6d28d9, #c4b5fd)'),
  ('132', 'Chibi Ours Gardien', 'UC', 'E5', null, false, '🐻', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('133', 'Chibi Fée des Tempêtes', 'UC', 'E5', null, false, '🧚', 'linear-gradient(135deg, #a21caf, #f0abfc)'),
  ('134', 'Chibi Paladin de l''Aube', 'UC', 'E5', null, false, '🗡️', 'linear-gradient(135deg, #a16207, #fde047)'),
  ('135', 'Chibi Pirate Fantôme', 'UC', 'E5', null, false, '☠️', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('136', 'Chibi Sirène Gardienne', 'UC', 'E5', null, false, '🧜', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('137', 'Chibi Requin des Glaces', 'UC', 'E5', null, false, '🦈', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('138', 'Chibi Marsouin Sonique', 'UC', 'E5', null, false, '🐬', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('139', 'Chibi Homard Forgeron', 'UC', 'E5', null, false, '🦞', 'linear-gradient(135deg, #b91c1c, #fca5a5)'),
  ('140', 'Chibi Chat Quantique', 'UC', 'E5', null, false, '🐱', 'linear-gradient(135deg, #a21caf, #f0abfc)'),
  ('141', 'Chibi Cyborg Rebelle', 'UC', 'E5', null, false, '🦾', 'linear-gradient(135deg, #b91c1c, #fca5a5)'),
  ('142', 'Chibi Loup de la Pleine Lune', 'UC', 'E5', null, false, '🌕', 'linear-gradient(135deg, #3730a3, #a5b4fc)'),
  ('143', 'Chibi Chevalier du Néant', 'R', 'E5', null, false, '⚔️', 'linear-gradient(135deg, #3730a3, #a5b4fc)'),
  ('144', 'Chibi Dragon des Cendres', 'R', 'E5', null, false, '🐉', 'linear-gradient(135deg, #b91c1c, #fca5a5)'),
  ('145', 'Chibi Griffon des Cimes', 'R', 'E5', null, false, '🦅', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('146', 'Chibi Licorne des Brumes', 'R', 'E5', null, false, '🦄', 'linear-gradient(135deg, #a21caf, #f0abfc)'),
  ('147', 'Chibi Roi Troll', 'R', 'E5', null, false, '🧌', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('148', 'Chibi Calmar Colossal', 'R', 'E5', null, false, '🦑', 'linear-gradient(135deg, #be185d, #f9a8d4)'),
  ('149', 'Chibi Baleine Spectrale', 'R', 'E5', null, false, '🐋', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('150', 'Chibi Dragon Céleste', 'R', 'E5', null, false, '🐲', 'linear-gradient(135deg, #0f766e, #5eead4)'),
  ('151', 'Chibi Assassin de l''Éclipse', 'R', 'E5', null, false, '🥷', 'linear-gradient(135deg, #475569, #cbd5e1)'),
  ('152', 'Chibi Lion Solaire', 'R', 'E5', null, false, '🦁', 'linear-gradient(135deg, #a16207, #fde047)'),
  ('153', 'Chibi Archimage Céleste', 'UR', 'E5', null, false, '🔮', 'linear-gradient(135deg, #6d28d9, #c4b5fd)'),
  ('154', 'Chibi Valkyrie Solaire', 'UR', 'E5', null, false, '🪽', 'linear-gradient(135deg, #c2410c, #fdba74)'),
  ('155', 'Chibi Arbre-Monde Éveillé', 'UR', 'E5', null, false, '🌳', 'linear-gradient(135deg, #4d7c0f, #bef264)'),
  ('156', 'Chibi Reine des Marées', 'UR', 'E5', null, false, '🌊', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('157', 'Chibi Titan de Glace', 'UR', 'E5', null, false, '🧊', 'linear-gradient(135deg, #0369a1, #7dd3fc)'),
  ('158', 'Chibi Déesse Éclipsée', 'UR', 'E5', null, false, '🌘', 'linear-gradient(135deg, #a21caf, #f0abfc)'),
  ('159', 'Chibi Horloger du Temps', 'UR', 'E5', null, false, '⏳', 'linear-gradient(135deg, #a16207, #fde047)'),
  ('160', 'Chibi Cerf Lunaire Alpha', 'SEC', 'E5', null, false, '🦌', 'linear-gradient(135deg, #4c1d95, #fde047)'),
  ('161', 'Chibi Kraken Éveillé', 'SEC', 'E5', null, false, '🐙', 'linear-gradient(135deg, #701a75, #fde047)'),
  ('162', 'Chibi Roi des Abysses', 'SEC', 'E5', null, false, '🔱', 'linear-gradient(135deg, #1e3a8a, #fde047)'),
  ('163', 'Chibi Titan de l''Éclipse', 'SEC', 'E5', null, false, '🌑', 'linear-gradient(135deg, #18181b, #fde047)'),
  ('164', 'Chibi Louveteau Astral (Variante)', 'VAR', 'E5', null, false, '🐺✨', 'linear-gradient(135deg, #db2777, #22d3ee)'),
  ('165', 'Chibi Kraken Éveillé (Variante)', 'VAR', 'E5', null, false, '🐙✨', 'linear-gradient(135deg, #7c3aed, #34d399)')
on conflict (id) do nothing;

-- Title of the "Maître Chibi" achievement (own every Chibi card)
insert into public.cosmetics (id, slot, origin, price, label) values ('title:r_chibi', 'title', 'achievement', null, 'Maître Chibi')
on conflict (id) do nothing;
