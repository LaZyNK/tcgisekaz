-- The card catalog becomes manageable from the admin section, and the browser loads it from the database.
--
-- Until now a card existed twice: as a row here (name, rarity, edition: what the server uses) and as an entry of cards.js
-- (plus the emoji and gradient the browser draws when it has no image). The browser now reads the catalog from the
-- `card_catalog` view and keeps cards.js only as the copy it shows when that request fails.

-- 1. What the browser draws for a card whose image it does not have --------------------------------------------
alter table public.cards
  add column emoji text not null default '🃏',
  add column bg text not null default 'linear-gradient(135deg, #1e293b, #334155)';

update public.cards set emoji = '🐺', bg = 'linear-gradient(135deg, #1e293b, #334155)' where id = '001';
update public.cards set emoji = '🌿', bg = 'linear-gradient(135deg, #14532d, #166534)' where id = '002';
update public.cards set emoji = '🪨', bg = 'linear-gradient(135deg, #3f3f46, #52525b)' where id = '003';
update public.cards set emoji = '✨', bg = 'linear-gradient(135deg, #713f12, #854d0e)' where id = '004';
update public.cards set emoji = '🛡️', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '005';
update public.cards set emoji = '🏹', bg = 'linear-gradient(135deg, #1e3a8a, #1d4ed8)' where id = '006';
update public.cards set emoji = '🧪', bg = 'linear-gradient(135deg, #4c1d95, #6d28d9)' where id = '007';
update public.cards set emoji = '⚔️', bg = 'linear-gradient(135deg, #0c4a6e, #0284c7)' where id = '008';
update public.cards set emoji = '🐉', bg = 'linear-gradient(135deg, #7f1d1d, #dc2626)' where id = '009';
update public.cards set emoji = '🔮', bg = 'linear-gradient(135deg, #581c87, #c026d3)' where id = '010';
update public.cards set emoji = '🪽', bg = 'linear-gradient(135deg, #7c2d12, #ea580c)' where id = '011';
update public.cards set emoji = '🦌', bg = 'linear-gradient(135deg, #311042, #facc15)' where id = '012';
update public.cards set emoji = '🐇', bg = 'linear-gradient(135deg, #365314, #84cc16)' where id = '013';
update public.cards set emoji = '🦉', bg = 'linear-gradient(135deg, #0f172a, #475569)' where id = '014';
update public.cards set emoji = '🍄', bg = 'linear-gradient(135deg, #881337, #e11d48)' where id = '015';
update public.cards set emoji = '🪲', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '016';
update public.cards set emoji = '🦊', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '017';
update public.cards set emoji = '👺', bg = 'linear-gradient(135deg, #14532d, #166534)' where id = '018';
update public.cards set emoji = '🔥', bg = 'linear-gradient(135deg, #7f1d1d, #dc2626)' where id = '019';
update public.cards set emoji = '🐦', bg = 'linear-gradient(135deg, #1e293b, #334155)' where id = '020';
update public.cards set emoji = '🧝', bg = 'linear-gradient(135deg, #365314, #84cc16)' where id = '021';
update public.cards set emoji = '🧙', bg = 'linear-gradient(135deg, #4c1d95, #6d28d9)' where id = '022';
update public.cards set emoji = '🐻', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '023';
update public.cards set emoji = '🐍', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '024';
update public.cards set emoji = '🗡️', bg = 'linear-gradient(135deg, #713f12, #854d0e)' where id = '025';
update public.cards set emoji = '🧚', bg = 'linear-gradient(135deg, #134e4a, #0d9488)' where id = '026';
update public.cards set emoji = '🦅', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '027';
update public.cards set emoji = '🦄', bg = 'linear-gradient(135deg, #701a75, #e879f9)' where id = '028';
update public.cards set emoji = '🧌', bg = 'linear-gradient(135deg, #134e4a, #0d9488)' where id = '029';
update public.cards set emoji = '🌳', bg = 'linear-gradient(135deg, #14532d, #84cc16)' where id = '030';
update public.cards set emoji = '🐠', bg = 'linear-gradient(135deg, #155e75, #06b6d4)' where id = '031';
update public.cards set emoji = '🦀', bg = 'linear-gradient(135deg, #9f1239, #fb7185)' where id = '032';
update public.cards set emoji = '🦐', bg = 'linear-gradient(135deg, #881337, #e11d48)' where id = '033';
update public.cards set emoji = '🐢', bg = 'linear-gradient(135deg, #134e4a, #0d9488)' where id = '034';
update public.cards set emoji = '🦭', bg = 'linear-gradient(135deg, #0f172a, #475569)' where id = '035';
update public.cards set emoji = '🐧', bg = 'linear-gradient(135deg, #1e293b, #334155)' where id = '036';
update public.cards set emoji = '🐚', bg = 'linear-gradient(135deg, #831843, #ec4899)' where id = '037';
update public.cards set emoji = '🫧', bg = 'linear-gradient(135deg, #0c4a6e, #0284c7)' where id = '038';
update public.cards set emoji = '🦦', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '039';
update public.cards set emoji = '❄️', bg = 'linear-gradient(135deg, #164e63, #67e8f9)' where id = '040';
update public.cards set emoji = '💧', bg = 'linear-gradient(135deg, #1e3a8a, #1d4ed8)' where id = '041';
update public.cards set emoji = '🐡', bg = 'linear-gradient(135deg, #713f12, #854d0e)' where id = '042';
update public.cards set emoji = '☠️', bg = 'linear-gradient(135deg, #0f172a, #475569)' where id = '043';
update public.cards set emoji = '🧜', bg = 'linear-gradient(135deg, #134e4a, #0d9488)' where id = '044';
update public.cards set emoji = '🦈', bg = 'linear-gradient(135deg, #164e63, #67e8f9)' where id = '045';
update public.cards set emoji = '⚗️', bg = 'linear-gradient(135deg, #4c1d95, #6d28d9)' where id = '046';
update public.cards set emoji = '⚓', bg = 'linear-gradient(135deg, #0b1f4d, #1d4ed8)' where id = '047';
update public.cards set emoji = '🐬', bg = 'linear-gradient(135deg, #155e75, #06b6d4)' where id = '048';
update public.cards set emoji = '🦞', bg = 'linear-gradient(135deg, #7f1d1d, #dc2626)' where id = '049';
update public.cards set emoji = '🌀', bg = 'linear-gradient(135deg, #312e81, #6366f1)' where id = '050';
update public.cards set emoji = '🎣', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '051';
update public.cards set emoji = '🦑', bg = 'linear-gradient(135deg, #581c87, #c026d3)' where id = '052';
update public.cards set emoji = '🐋', bg = 'linear-gradient(135deg, #0c4a6e, #0284c7)' where id = '053';
update public.cards set emoji = '🚢', bg = 'linear-gradient(135deg, #0b1f4d, #1d4ed8)' where id = '054';
update public.cards set emoji = '🪸', bg = 'linear-gradient(135deg, #9f1239, #fb7185)' where id = '055';
update public.cards set emoji = '🐊', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '056';
update public.cards set emoji = '🌊', bg = 'linear-gradient(135deg, #164e63, #22d3ee)' where id = '057';
update public.cards set emoji = '🐙', bg = 'linear-gradient(135deg, #581c87, #c026d3)' where id = '058';
update public.cards set emoji = '🧊', bg = 'linear-gradient(135deg, #1e3a8a, #67e8f9)' where id = '059';
update public.cards set emoji = '🔱', bg = 'linear-gradient(135deg, #0b1f4d, #facc15)' where id = '060';
update public.cards set emoji = '🤖', bg = 'linear-gradient(135deg, #0f172a, #475569)' where id = '061';
update public.cards set emoji = '🛰️', bg = 'linear-gradient(135deg, #1e293b, #334155)' where id = '062';
update public.cards set emoji = '🌠', bg = 'linear-gradient(135deg, #312e81, #6366f1)' where id = '063';
update public.cards set emoji = '☄️', bg = 'linear-gradient(135deg, #7f1d1d, #dc2626)' where id = '064';
update public.cards set emoji = '🌙', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '065';
update public.cards set emoji = '🚀', bg = 'linear-gradient(135deg, #1e3a8a, #1d4ed8)' where id = '066';
update public.cards set emoji = '⚙️', bg = 'linear-gradient(135deg, #3f3f46, #52525b)' where id = '067';
update public.cards set emoji = '💡', bg = 'linear-gradient(135deg, #713f12, #854d0e)' where id = '068';
update public.cards set emoji = '👽', bg = 'linear-gradient(135deg, #365314, #84cc16)' where id = '069';
update public.cards set emoji = '🛸', bg = 'linear-gradient(135deg, #134e4a, #0d9488)' where id = '070';
update public.cards set emoji = '🔋', bg = 'linear-gradient(135deg, #064e3b, #047857)' where id = '071';
update public.cards set emoji = '🧲', bg = 'linear-gradient(135deg, #881337, #e11d48)' where id = '072';
update public.cards set emoji = '🔧', bg = 'linear-gradient(135deg, #0c4a6e, #0284c7)' where id = '073';
update public.cards set emoji = '🌕', bg = 'linear-gradient(135deg, #2e1065, #8b5cf6)' where id = '074';
update public.cards set emoji = '☀️', bg = 'linear-gradient(135deg, #7c2d12, #ea580c)' where id = '075';
update public.cards set emoji = '🦾', bg = 'linear-gradient(135deg, #7f1d1d, #dc2626)' where id = '076';
update public.cards set emoji = '🐱', bg = 'linear-gradient(135deg, #701a75, #e879f9)' where id = '077';
update public.cards set emoji = '🪐', bg = 'linear-gradient(135deg, #4c1d95, #6d28d9)' where id = '078';
update public.cards set emoji = '🕷️', bg = 'linear-gradient(135deg, #1e293b, #334155)' where id = '079';
update public.cards set emoji = '🔭', bg = 'linear-gradient(135deg, #312e81, #6366f1)' where id = '080';
update public.cards set emoji = '🦂', bg = 'linear-gradient(135deg, #78350f, #f59e0b)' where id = '081';
update public.cards set emoji = '🗿', bg = 'linear-gradient(135deg, #3f3f46, #52525b)' where id = '082';
update public.cards set emoji = '🐲', bg = 'linear-gradient(135deg, #155e75, #06b6d4)' where id = '083';
update public.cards set emoji = '🌌', bg = 'linear-gradient(135deg, #2e1065, #8b5cf6)' where id = '084';
update public.cards set emoji = '🥷', bg = 'linear-gradient(135deg, #0f172a, #475569)' where id = '085';
update public.cards set emoji = '🦁', bg = 'linear-gradient(135deg, #7c2d12, #ea580c)' where id = '086';
update public.cards set emoji = '🌘', bg = 'linear-gradient(135deg, #2e1065, #e879f9)' where id = '087';
update public.cards set emoji = '⏳', bg = 'linear-gradient(135deg, #78350f, #facc15)' where id = '088';
update public.cards set emoji = '🧠', bg = 'linear-gradient(135deg, #0f172a, #22d3ee)' where id = '089';
update public.cards set emoji = '🌑', bg = 'linear-gradient(135deg, #050505, #facc15)' where id = '090';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '091';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '092';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '093';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '094';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '095';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '096';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '097';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '098';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '099';
update public.cards set emoji = '⭐', bg = 'linear-gradient(135deg, #7f1d1d, #facc15)' where id = '100';
update public.cards set emoji = '💎', bg = 'linear-gradient(135deg, #1c1917, #fde047)' where id = '101';
update public.cards set emoji = '💎', bg = 'linear-gradient(135deg, #1c1917, #fde047)' where id = '102';
update public.cards set emoji = '💎', bg = 'linear-gradient(135deg, #1c1917, #fde047)' where id = '103';
update public.cards set emoji = '💎', bg = 'linear-gradient(135deg, #1c1917, #fde047)' where id = '104';
update public.cards set emoji = '💎', bg = 'linear-gradient(135deg, #1c1917, #fde047)' where id = '105';

-- 2. Public read model, like leaderboard: guests have no session, so the catalog cannot come from the Edge Function ---
create view public.card_catalog as
select id, name, rarity, edition, series, coalesce(handmade, false) as handmade, emoji, bg from public.cards;

-- Supabase grants every new view of public to these roles with all privileges, and a view over one table accepts writes:
-- without the revoke, the public key found in the page could edit or delete any card.
revoke all on public.card_catalog from anon, authenticated;
grant select on public.card_catalog to anon, authenticated;

-- 3. A card created from the admin section has no image until the upload script has run ----------------------------
-- The function only hands out the URL of a file that is there: every image that exists today was uploaded by the
-- script (see "Rolling out the card images"), the cards created later start without one.
alter table public.card_images add column uploaded_at timestamptz;
update public.card_images set uploaded_at = now();
