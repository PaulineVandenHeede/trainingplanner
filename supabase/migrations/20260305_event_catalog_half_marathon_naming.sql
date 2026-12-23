-- Prefer “Half marathon” naming (not “Marathon Half”), matching Baloise-style distance names.
update public.race_catalog
set name = 'Sofico Gent Half Marathon'
where name = 'Sofico Gent Marathon Half';

update public.events
set name = 'Sofico Gent Half Marathon'
where name = 'Sofico Gent Marathon Half';

update public.plans
set event_name = 'Sofico Gent Half Marathon'
where event_name = 'Sofico Gent Marathon Half';

-- Catch other “Marathon Half” suffixes in catalog masterdata.
update public.race_catalog
set name = regexp_replace(name, '\s+Marathon\s+Half\b', ' Half Marathon', 'gi')
where name ~* 'Marathon[[:space:]]+Half';

update public.events
set name = regexp_replace(name, '\s+Marathon\s+Half\b', ' Half Marathon', 'gi')
where name ~* 'Marathon[[:space:]]+Half';

update public.plans
set event_name = regexp_replace(event_name, '\s+Marathon\s+Half\b', ' Half Marathon', 'gi')
where event_name ~* 'Marathon[[:space:]]+Half';
