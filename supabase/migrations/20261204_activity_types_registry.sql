-- Canonical activity types + provider aliases.
-- activities.activity_type becomes the type slug (run, ride, strength, …).

create table if not exists public.activity_types (
  slug text primary key,
  name text not null check (length(trim(name)) > 0 and length(name) <= 80),
  family text not null check (
    family = any (array[
      'run'::text, 'swim'::text, 'bike'::text, 'ebike'::text, 'walk'::text,
      'ski'::text, 'strength'::text, 'water'::text, 'other'::text
    ])
  ),
  metrics text not null check (
    metrics = any (array[
      'distance_pace'::text, 'distance_speed'::text, 'swim'::text, 'duration'::text
    ])
  ),
  user_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists activity_types_family_idx on public.activity_types (family);
create index if not exists activity_types_user_id_idx on public.activity_types (user_id);

create table if not exists public.activity_type_aliases (
  provider text not null check (provider = any (array['strava'::text, 'garmin'::text, 'manual'::text, 'legacy'::text])),
  provider_key text not null check (length(trim(provider_key)) > 0),
  type_slug text not null references public.activity_types (slug) on delete cascade,
  primary key (provider, provider_key)
);

create index if not exists activity_type_aliases_slug_idx on public.activity_type_aliases (type_slug);

alter table public.activity_types enable row level security;
alter table public.activity_types force row level security;
alter table public.activity_type_aliases enable row level security;
alter table public.activity_type_aliases force row level security;

-- System types (user_id is null) are readable by everyone authenticated.
-- User-owned types are readable/writable by owner.
drop policy if exists activity_types_select on public.activity_types;
create policy activity_types_select on public.activity_types
  for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));

drop policy if exists activity_types_insert on public.activity_types;
create policy activity_types_insert on public.activity_types
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists activity_types_update on public.activity_types;
create policy activity_types_update on public.activity_types
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists activity_types_delete on public.activity_types;
create policy activity_types_delete on public.activity_types
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Aliases: readable by authenticated; writes via service role / edge functions only.
drop policy if exists activity_type_aliases_select on public.activity_type_aliases;
create policy activity_type_aliases_select on public.activity_type_aliases
  for select to authenticated
  using (true);

revoke all on table public.activity_types from anon;
revoke all on table public.activity_type_aliases from anon;
grant select, insert, update, delete on table public.activity_types to authenticated;
grant select on table public.activity_type_aliases to authenticated;
revoke insert, update, delete, truncate, references, trigger on table public.activity_type_aliases from authenticated;
revoke truncate, references, trigger on table public.activity_types from authenticated;

-- Seed system types
insert into public.activity_types (slug, name, family, metrics, user_id) values
  ('run', 'Running', 'run', 'distance_pace', null),
  ('trail_run', 'Trail Run', 'run', 'distance_pace', null),
  ('treadmill_run', 'Treadmill Run', 'run', 'distance_pace', null),
  ('track_run', 'Track Run', 'run', 'distance_pace', null),
  ('ride', 'Ride', 'bike', 'distance_speed', null),
  ('gravel_ride', 'Gravel Ride', 'bike', 'distance_speed', null),
  ('mountain_bike', 'Mountain Bike', 'bike', 'distance_speed', null),
  ('virtual_ride', 'Virtual Ride', 'bike', 'distance_speed', null),
  ('road_ride', 'Road Ride', 'bike', 'distance_speed', null),
  ('ebike', 'E-Bike', 'ebike', 'distance_speed', null),
  ('pool_swim', 'Pool Swim', 'swim', 'swim', null),
  ('open_water_swim', 'Open Water Swim', 'swim', 'swim', null),
  ('swim', 'Swim', 'swim', 'swim', null),
  ('walk', 'Walk', 'walk', 'distance_pace', null),
  ('hike', 'Hike', 'walk', 'distance_pace', null),
  ('alpine_ski', 'Alpine Ski', 'ski', 'distance_speed', null),
  ('snowboard', 'Snowboard', 'ski', 'distance_speed', null),
  ('cross_country_ski', 'Cross Country Ski', 'ski', 'distance_pace', null),
  ('strength', 'Strength', 'strength', 'duration', null),
  ('yoga', 'Yoga', 'other', 'duration', null),
  ('workout', 'Workout', 'other', 'duration', null),
  ('breathwork', 'Breathwork', 'other', 'duration', null),
  ('kayaking', 'Kayaking', 'water', 'distance_speed', null),
  ('rowing', 'Rowing', 'water', 'distance_speed', null),
  ('elliptical', 'Elliptical', 'other', 'duration', null),
  ('multisport', 'Multisport', 'other', 'duration', null),
  ('other', 'Other', 'other', 'duration', null)
on conflict (slug) do nothing;

-- Provider aliases (normalized keys: lowercase, spaces/underscores collapsed)
insert into public.activity_type_aliases (provider, provider_key, type_slug) values
  -- Strava sport_type / type
  ('strava', 'run', 'run'),
  ('strava', 'trailrun', 'trail_run'),
  ('strava', 'virtualrun', 'treadmill_run'),
  ('strava', 'ride', 'ride'),
  ('strava', 'gravelride', 'gravel_ride'),
  ('strava', 'mountainbikeride', 'mountain_bike'),
  ('strava', 'virtualride', 'virtual_ride'),
  ('strava', 'ebikeride', 'ebike'),
  ('strava', 'swim', 'swim'),
  ('strava', 'walk', 'walk'),
  ('strava', 'hike', 'hike'),
  ('strava', 'alpineski', 'alpine_ski'),
  ('strava', 'backcountryski', 'cross_country_ski'),
  ('strava', 'nordicski', 'cross_country_ski'),
  ('strava', 'snowboard', 'snowboard'),
  ('strava', 'weighttraining', 'strength'),
  ('strava', 'workout', 'workout'),
  ('strava', 'yoga', 'yoga'),
  ('strava', 'kayaking', 'kayaking'),
  ('strava', 'rowing', 'rowing'),
  ('strava', 'elliptical', 'elliptical'),
  ('strava', 'rockclimbing', 'other'),
  ('strava', 'stairstepper', 'other'),
  ('strava', 'ice skate', 'other'),
  ('strava', 'iceskate', 'other'),
  ('strava', 'soccer', 'other'),
  ('strava', 'golf', 'other'),
  ('strava', 'handcycle', 'other'),
  ('strava', 'inline skate', 'other'),
  ('strava', 'inlineskate', 'other'),
  ('strava', 'canoeing', 'kayaking'),
  ('strava', 'kitesurf', 'kayaking'),
  ('strava', 'sail', 'kayaking'),
  ('strava', 'standuppaddling', 'kayaking'),
  ('strava', 'surfing', 'kayaking'),
  ('strava', 'windsurf', 'kayaking'),
  -- Garmin type keys
  ('garmin', 'running', 'run'),
  ('garmin', 'trail_running', 'trail_run'),
  ('garmin', 'treadmill_running', 'treadmill_run'),
  ('garmin', 'track_running', 'track_run'),
  ('garmin', 'cycling', 'ride'),
  ('garmin', 'road_biking', 'road_ride'),
  ('garmin', 'gravel_cycling', 'gravel_ride'),
  ('garmin', 'mountain_biking', 'mountain_bike'),
  ('garmin', 'virtual_ride', 'virtual_ride'),
  ('garmin', 'indoor_cycling', 'virtual_ride'),
  ('garmin', 'e_bike_fitness', 'ebike'),
  ('garmin', 'e_biking', 'ebike'),
  ('garmin', 'lap_swimming', 'pool_swim'),
  ('garmin', 'pool_swim', 'pool_swim'),
  ('garmin', 'open_water_swimming', 'open_water_swim'),
  ('garmin', 'swimming', 'swim'),
  ('garmin', 'walking', 'walk'),
  ('garmin', 'hiking', 'hike'),
  ('garmin', 'resort_skiing', 'alpine_ski'),
  ('garmin', 'resort_snowboarding', 'snowboard'),
  ('garmin', 'backcountry_skiing', 'cross_country_ski'),
  ('garmin', 'cross_country_skiing_ws', 'cross_country_ski'),
  ('garmin', 'strength_training', 'strength'),
  ('garmin', 'yoga', 'yoga'),
  ('garmin', 'breathwork', 'breathwork'),
  ('garmin', 'kayaking', 'kayaking'),
  ('garmin', 'rowing', 'rowing'),
  ('garmin', 'rowing_v2', 'rowing'),
  ('garmin', 'elliptical', 'elliptical'),
  ('garmin', 'multi_sport', 'multisport'),
  ('garmin', 'multisport', 'multisport'),
  ('garmin', 'other', 'other'),
  -- Manual log families → default type
  ('manual', 'run', 'run'),
  ('manual', 'bike', 'ride'),
  ('manual', 'ebike', 'ebike'),
  ('manual', 'swim', 'pool_swim'),
  ('manual', 'walk', 'walk'),
  ('manual', 'ski', 'alpine_ski'),
  ('manual', 'strength', 'strength'),
  ('manual', 'water', 'kayaking'),
  ('manual', 'other', 'other'),
  -- Legacy stored display labels → slug
  ('legacy', 'run', 'run'),
  ('legacy', 'running', 'run'),
  ('legacy', 'trail run', 'trail_run'),
  ('legacy', 'trail running', 'trail_run'),
  ('legacy', 'ride', 'ride'),
  ('legacy', 'cycling', 'ride'),
  ('legacy', 'road cycling', 'road_ride'),
  ('legacy', 'road biking', 'road_ride'),
  ('legacy', 'gravel ride', 'gravel_ride'),
  ('legacy', 'mountain bike ride', 'mountain_bike'),
  ('legacy', 'virtual ride', 'virtual_ride'),
  ('legacy', 'ebike ride', 'ebike'),
  ('legacy', 'e bike ride', 'ebike'),
  ('legacy', 'e-bike', 'ebike'),
  ('legacy', 'e bike fitness', 'ebike'),
  ('legacy', 'swim', 'swim'),
  ('legacy', 'pool swim', 'pool_swim'),
  ('legacy', 'lap swimming', 'pool_swim'),
  ('legacy', 'open water swimming', 'open_water_swim'),
  ('legacy', 'walk', 'walk'),
  ('legacy', 'walking', 'walk'),
  ('legacy', 'hike', 'hike'),
  ('legacy', 'hiking', 'hike'),
  ('legacy', 'alpine ski', 'alpine_ski'),
  ('legacy', 'resort skiing', 'alpine_ski'),
  ('legacy', 'ski', 'alpine_ski'),
  ('legacy', 'snowboard', 'snowboard'),
  ('legacy', 'strength training', 'strength'),
  ('legacy', 'breathwork', 'breathwork'),
  ('legacy', 'kayaking', 'kayaking'),
  ('legacy', 'multisport', 'multisport'),
  ('legacy', 'other', 'other'),
  ('legacy', 'yoga', 'yoga'),
  ('legacy', 'workout', 'workout')
on conflict (provider, provider_key) do nothing;

-- Backfill: remap activities.activity_type (display label) → canonical slug.
-- Prefer keeping Garmin/manual rows when two labels collide on the same started_at.
create temporary table _act_type_map (
  old_type text primary key,
  new_slug text not null
);

insert into _act_type_map (old_type, new_slug)
select distinct a.activity_type,
  coalesce(
    (
      select al.type_slug
      from public.activity_type_aliases al
      where al.provider = 'legacy'
        and al.provider_key = lower(trim(regexp_replace(a.activity_type, '[_]+', ' ', 'g')))
      limit 1
    ),
    (
      select t.slug
      from public.activity_types t
      where t.slug = lower(trim(regexp_replace(a.activity_type, '[\s-]+', '_', 'g')))
      limit 1
    ),
    'other'
  )
from public.activities a;

-- Drop losers of slug collisions (same user + started_at + target slug)
with ranked as (
  select
    a.ctid,
    a.user_id,
    a.started_at,
    m.new_slug,
    row_number() over (
      partition by a.user_id, a.started_at, m.new_slug
      order by
        case
          when coalesce(a.raw->>'Source', '') = 'garmin-api' then 0
          when coalesce(a.raw->>'Source', '') = 'manual' then 1
          else 2
        end,
        a.imported_at desc nulls last
    ) as rn
  from public.activities a
  join _act_type_map m on m.old_type = a.activity_type
)
delete from public.activities a
using ranked r
where a.ctid = r.ctid and r.rn > 1;

update public.activities a
set
  activity_type = m.new_slug,
  raw = case
    when jsonb_typeof(a.raw) = 'object' then
      a.raw
        || jsonb_build_object(
          'typeSlug', m.new_slug,
          'Activity Type', coalesce(
            (select t.name from public.activity_types t where t.slug = m.new_slug),
            a.activity_type
          )
        )
    else a.raw
  end
from _act_type_map m
where m.old_type = a.activity_type
  and a.activity_type is distinct from m.new_slug;

drop table _act_type_map;
