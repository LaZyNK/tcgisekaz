-- An admin can change the number (id) of a card: every table that refers to a card follows the change.
--
-- Each foreign key to public.cards is recreated with ON UPDATE CASCADE (what it does on delete is kept). The `game`
-- function then renumbers a card with a single `update cards set id = ...`, and the copies, slabs, completions, trades,
-- listings, notifications, game rounds, image and crops of the card move with it.

do $$
declare
  fk record;
begin
  for fk in
    select con.conname, con.conrelid::regclass as tbl, pg_get_constraintdef(con.oid) as def
    from pg_constraint con
    where con.contype = 'f' and con.confrelid = 'public.cards'::regclass and con.confupdtype <> 'c'
  loop
    execute format('alter table %s drop constraint %I', fk.tbl, fk.conname);
    execute format('alter table %s add constraint %I %s on update cascade', fk.tbl, fk.conname, fk.def);
  end loop;
end $$;
