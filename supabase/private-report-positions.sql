-- Drivers' positions are no longer readable by the public. Safe to re-run.
--
-- * Where a report's photo was taken is kept in report_positions, which only admins can read. The 1 km rule
--   still checks it first. The public columns stay, empty: installed copies of the app ask for them by name.
-- * The position on a photo record (the phone's last saved location) is no longer stored at all.
-- * THIS CHANGES EXISTING ROWS (moves report positions, empties photo record positions). Save a copy first.
-- * The leaderboard lists only drivers who have points, and no longer returns their vehicle.
-- Check with supabase/verify-private-report-positions.sql.

set local lock_timeout = '3s';

create table if not exists public.report_positions (
  -- checked at the end of the transaction: the row is written just before its report
  report_id text primary key references public.station_reports(id) on delete cascade deferrable initially deferred,
  photo_lat double precision not null,
  photo_lng double precision not null,
  created_at timestamptz not null default now()
);
alter table public.report_positions enable row level security;
revoke all on public.report_positions from public, anon, authenticated;
grant select on public.report_positions to authenticated;
drop policy if exists "admins read report positions" on public.report_positions;
create policy "admins read report positions" on public.report_positions
  for select to authenticated using (public.cng_is_admin());

-- "strip_*" sorts after require_report_proof, which needs the position for the 1 km check.
create or replace function public.cng_hide_report_position()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- only for a report that is new: re-sending an earlier report's id can neither change nor add a position
  if new.photo_lat is not null and new.photo_lng is not null
     and not exists (select 1 from station_reports r where r.id = new.id) then
    insert into report_positions (report_id, photo_lat, photo_lng)
    values (new.id, new.photo_lat, new.photo_lng)
    on conflict (report_id) do nothing;
  end if;
  new.photo_lat := null;
  new.photo_lng := null;
  return new;
end;
$$;

create or replace function public.cng_hide_media_position()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.geo_lat := null;
  new.geo_lng := null;
  new.geo_accuracy_meters := null;
  return new;
end;
$$;

drop trigger if exists strip_position_station_reports on public.station_reports;
create trigger strip_position_station_reports before insert on public.station_reports
  for each row execute function public.cng_hide_report_position();
drop trigger if exists strip_position_station_media on public.station_media;
create trigger strip_position_station_media before insert on public.station_media
  for each row execute function public.cng_hide_media_position();

-- rows already stored
insert into public.report_positions (report_id, photo_lat, photo_lng, created_at)
  select id, photo_lat, photo_lng, created_at from public.station_reports
  where photo_lat is not null and photo_lng is not null
  on conflict (report_id) do nothing;
update public.station_reports set photo_lat = null, photo_lng = null
  where photo_lat is not null or photo_lng is not null;
update public.station_media set geo_lat = null, geo_lng = null, geo_accuracy_meters = null
  where geo_lat is not null or geo_lng is not null or geo_accuracy_meters is not null;

-- same columns as before, so installed apps are unaffected
create or replace function public.get_leaderboard(p_limit integer default 100)
returns table(id uuid, name text, avatar text, state text, vehicle text, community_points integer, reports_count integer)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.avatar, p.state, null::text, p.community_points, p.reports_count
  from profiles p
  where coalesce(p.community_points, 0) > 0
  order by p.community_points desc
  limit least(greatest(coalesce(p_limit, 100), 1), 100);
$$;
