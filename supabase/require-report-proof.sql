-- Reports only from the station. Safe to re-run.
--
-- For a signed-in user, a new row in station_reports must carry a photo plus the position it was taken at, and
-- that position must be within 1 km of the station (REPORT_GEOFENCE_METERS in the app; a test keeps the two in
-- step). The app already checks this; this is the same rule where it cannot be skipped. A station's status can
-- only be changed by someone with their own report from the last 10 minutes (report_station_status), so this
-- covers status changes too.
--
-- The database cannot see the phone's GPS, only the position the app sends, so this stops an old or modified app
-- and direct calls without a position or from far away, not someone who forges coordinates.
--
-- The report time, hidden flag and points flag are set here, so a report cannot be dated into the future to
-- stay "live". Inserts made with no login (SQL editor, seed scripts) are not blocked. Existing rows are untouched.

create or replace function public.cng_require_report_proof()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lat double precision;
  v_lng double precision;
  v_away double precision;
begin
  if auth.uid() is null then
    return new;
  end if;

  new.created_at := now();
  new.hidden := false;
  new.points_awarded := false;

  if new.photo is null or length(new.photo) < 100 or new.photo_lat is null or new.photo_lng is null then
    raise exception 'REPORT_PROOF_REQUIRED' using errcode = '23514';
  end if;

  select s.lat, s.lng into v_lat, v_lng from stations s where s.id = new.station_id;
  if not found or v_lat is null or v_lng is null then
    raise exception 'REPORT_TOO_FAR' using errcode = '23514';
  end if;

  -- great-circle (haversine) distance in metres
  v_away := 2 * 6371000 * asin(sqrt(
    power(sin(radians(new.photo_lat - v_lat) / 2), 2)
    + cos(radians(v_lat)) * cos(radians(new.photo_lat)) * power(sin(radians(new.photo_lng - v_lng) / 2), 2)
  ));
  if v_away is null or v_away > 1000 then
    raise exception 'REPORT_TOO_FAR' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists require_report_proof on public.station_reports;
create trigger require_report_proof
  before insert on public.station_reports
  for each row execute function public.cng_require_report_proof();
