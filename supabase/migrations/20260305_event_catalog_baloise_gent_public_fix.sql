-- Rename Gent Marathon → Sofico Gent Marathon in race_catalog + rewire user rows.
update public.race_catalog
set name = 'Sofico Gent Marathon'
where id = '664389f1-98f1-4588-974c-4fabfa433995'
  and name = 'Gent Marathon';

update public.events
set name = 'Sofico Gent Marathon'
where name = 'Gent Marathon'
  and date = '2027-03-21';

update public.plans
set event_name = 'Sofico Gent Marathon'
where event_name = 'Gent Marathon'
  and event_date = '2027-03-21';

-- Ensure Baloise Antwerp distances exist as distinct catalog rows.
insert into public.race_catalog (id, name, date, km)
select gen_random_uuid(), v.name, v.date::date, v.km
from (values
  ('Baloise Antwerp 1 Mile', '2027-04-17', 1.6),
  ('Baloise Antwerp 5 Miles', '2027-04-17', 6.0),
  ('Baloise Antwerp 10 Miles', '2027-04-17', 16.1)
) as v(name, date, km)
where not exists (
  select 1 from public.race_catalog rc
  where rc.name = v.name and rc.date = v.date::date and rc.km = v.km
);

-- Catalog-linked agenda rows should stay public (masterdata), effort/note remain personal.
update public.events
set is_public = true
where source_id is not null
  and is_public is distinct from true;
