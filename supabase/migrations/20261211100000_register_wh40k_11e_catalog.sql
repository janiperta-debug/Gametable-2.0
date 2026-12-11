-- Register Warhammer 40,000 11th Edition as a distinct catalogue.
-- The existing wh40k-10e system and its 1,710 units remain untouched.
-- Factions are seeded now so the reviewed 11e source import can populate units
-- without ever attaching 11e points to 10e catalogue identities.
--
-- Use NOT EXISTS rather than assuming a particular unique constraint on
-- mini_factions. This migration must be safe on schemas where the faction
-- identity constraint differs.

insert into public.mini_systems (id, name, code, edition)
values ('wh40k-11e', 'Warhammer 40,000', 'wh40k', '11th Edition')
on conflict (id) do update set
  name = excluded.name,
  code = excluded.code,
  edition = excluded.edition;

insert into public.mini_factions (system_id, name, subfaction)
select seed.system_id, seed.name, seed.subfaction
from (values
  ('wh40k-11e', 'Adepta Sororitas', null),
  ('wh40k-11e', 'Adeptus Custodes', null),
  ('wh40k-11e', 'Adeptus Mechanicus', null),
  ('wh40k-11e', 'Aeldari', null),
  ('wh40k-11e', 'Astra Militarum', null),
  ('wh40k-11e', 'Black Templars', null),
  ('wh40k-11e', 'Blood Angels', null),
  ('wh40k-11e', 'Chaos Daemons', null),
  ('wh40k-11e', 'Chaos Knights', null),
  ('wh40k-11e', 'Chaos Space Marines', null),
  ('wh40k-11e', 'Chaos Titan Legions', null),
  ('wh40k-11e', 'Dark Angels', null),
  ('wh40k-11e', 'Death Guard', null),
  ('wh40k-11e', 'Deathwatch', null),
  ('wh40k-11e', 'Drukhari', null),
  ('wh40k-11e', 'Emperor''s Children', null),
  ('wh40k-11e', 'Genestealer Cults', null),
  ('wh40k-11e', 'Grey Knights', null),
  ('wh40k-11e', 'Imperial Agents', null),
  ('wh40k-11e', 'Imperial Knights', null),
  ('wh40k-11e', 'Leagues of Votann', null),
  ('wh40k-11e', 'Necrons', null),
  ('wh40k-11e', 'Orks', null),
  ('wh40k-11e', 'Space Marines', null),
  ('wh40k-11e', 'Space Wolves', null),
  ('wh40k-11e', 'T''au Empire', null),
  ('wh40k-11e', 'Thousand Sons', null),
  ('wh40k-11e', 'Titan Legions', null),
  ('wh40k-11e', 'Tyranids', null),
  ('wh40k-11e', 'World Eaters', null)
) as seed(system_id, name, subfaction)
where not exists (
  select 1
  from public.mini_factions existing
  where existing.system_id = seed.system_id
    and existing.name = seed.name
    and existing.subfaction is not distinct from seed.subfaction
);
