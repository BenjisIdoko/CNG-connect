-- The database, not the phone, decides the fields a driver must not be able to forge. Safe to re-run.
--
-- Rows added through the API (a driver or a visitor) get their time, badges, labels and counters from here,
-- whatever was sent. Rows added without a sign-in context (SQL editor, seed scripts, restores) are left alone.
-- Installed copies of the app keep working: it already sends the same values. Existing rows are not changed.
-- Check with supabase/verify-server-owned-fields.sql.

set local lock_timeout = '3s';

-- A picture is image data made on the phone, of a sensible size. Anything else (a web address, a huge file) is null.
-- The app sends about 200,000 characters; older installed copies sent up to about 600,000, so the cap is well above.
create or replace function public.cng_clean_image(p text)
returns text language sql immutable set search_path = public as $$
  select case when p ~ '^data:image/(jpeg|png|webp|heic|heif);base64,' and length(p) <= 950000 then p end
$$;
revoke execute on function public.cng_clean_image(text) from public, anon, authenticated;

-- Reports. require_report_proof (fires first) still checks the photo position is within 1 km.
create or replace function public.cng_server_report_fields()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_electric boolean;
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;

  if public.cng_clean_image(new.photo) is null then
    raise exception 'REPORT_PROOF_REQUIRED' using errcode = '23514';
  end if;

  select coalesce(station_type = 'ev_charging', false) into v_electric from stations where id = new.station_id;
  -- 'low' is a retired status from old app builds; it reads as queuing.
  new.status_label := case
    when new.status = 'full' then case when v_electric then 'Reported Available' else 'Reported Full stock' end
    when new.status = 'out' then case when v_electric then 'Reported Out of Service' else 'Reported Out of gas' end
    else case when v_electric then 'Reported Busy' else 'Reported Queuing' end
  end;

  -- every report that gets this far carries a live photo taken at the station
  new.verified := true;
  new.is_photo_verified := true;
  new.verification_level := 'verified_live_photo';
  new.verification_weight := 1.0;
  new.likes := 1;
  new.dislikes := 0;
  new.timestamp := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  new.wait_minutes := least(greatest(coalesce(new.wait_minutes, 0), 0), 600);
  new.hidden_reason := null;
  new.hidden_at := null;
  new.hidden_by := null;
  return new;
end;
$$;

-- A report's media row is a copy of the report: same station, same picture.
create or replace function public.cng_server_media_fields()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_report record;
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;
  new.created_at := now();
  new.photo_timestamp := now();
  select station_id, photo, is_photo_verified into v_report
    from station_reports where id = new.report_id and user_id = auth.uid();
  if found then
    new.station_id := v_report.station_id;
    new.media_url := v_report.photo;
    new.is_verified := v_report.is_photo_verified;
  end if; -- otherwise row security refuses the row
  return new;
end;
$$;

create or replace function public.cng_server_post_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;
  new.created_at := now();
  new.time_ago := 'Just now';
  new.image := public.cng_clean_image(new.image);
  new.verified := new.image is not null; -- the badge means "has a camera picture", as in the app
  new.likes := least(greatest(coalesce(new.likes, 0), 0), 1);
  new.replies_count := 0;
  new.comments := '[]'::jsonb;
  return new;
end;
$$;

create or replace function public.cng_server_suggestion_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;
  new.created_at := now();
  new.status := 'pending';
  new.photo := public.cng_clean_image(new.photo);
  return new;
end;
$$;

-- Comments: the time is what the rate limit counts, so the sender may not choose it.
create or replace function public.cng_server_created_at()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then new.created_at := now(); end if;
  return new;
end;
$$;

-- "server_fields_*" runs before the "zz_*" limit triggers.
drop trigger if exists server_fields_station_reports on public.station_reports;
create trigger server_fields_station_reports before insert on public.station_reports
  for each row execute function public.cng_server_report_fields();
drop trigger if exists server_fields_station_media on public.station_media;
create trigger server_fields_station_media before insert on public.station_media
  for each row execute function public.cng_server_media_fields();
drop trigger if exists server_fields_community_posts on public.community_posts;
create trigger server_fields_community_posts before insert on public.community_posts
  for each row execute function public.cng_server_post_fields();
drop trigger if exists server_fields_station_suggestions on public.station_suggestions;
create trigger server_fields_station_suggestions before insert on public.station_suggestions
  for each row execute function public.cng_server_suggestion_fields();
drop trigger if exists server_fields_station_comments on public.station_comments;
create trigger server_fields_station_comments before insert on public.station_comments
  for each row execute function public.cng_server_created_at();
drop trigger if exists server_fields_post_comments on public.post_comments;
create trigger server_fields_post_comments before insert on public.post_comments
  for each row execute function public.cng_server_created_at();

create unique index if not exists station_media_one_per_report
  on public.station_media (report_id) where report_id is not null;

-- Daily limits on the rows that can carry pictures (the 10 and 60 minute limits stay).
drop trigger if exists zz_daily_limit_station_reports on public.station_reports;
create trigger zz_daily_limit_station_reports before insert on public.station_reports
  for each row execute function public.cng_rate_limit('40', '1440');
drop trigger if exists zz_daily_limit_community_posts on public.community_posts;
create trigger zz_daily_limit_community_posts before insert on public.community_posts
  for each row execute function public.cng_rate_limit('20', '1440');
drop trigger if exists zz_daily_limit_station_suggestions on public.station_suggestions;
create trigger zz_daily_limit_station_suggestions before insert on public.station_suggestions
  for each row execute function public.cng_rate_limit('20', '1440');

-- Length limits on free text, far above anything stored today. "not valid" leaves existing rows alone.
alter table public.profiles drop constraint if exists cng_cap_profiles;
alter table public.profiles add constraint cng_cap_profiles check (
  length(name) <= 120 and length(phone) <= 40 and length(email) <= 320 and length(avatar) <= 2000
  and length(vehicle) <= 200 and length(cng_installed_date) <= 60 and length(cng_kit) <= 200 and length(state) <= 80) not valid;
alter table public.community_posts drop constraint if exists cng_cap_community_posts;
alter table public.community_posts add constraint cng_cap_community_posts check (
  length(id) <= 64 and length(category_label) <= 60 and length(price) <= 40 and length(car_details) <= 500) not valid;
alter table public.post_comments drop constraint if exists cng_cap_post_comments;
alter table public.post_comments add constraint cng_cap_post_comments check (length(id) <= 64) not valid;
alter table public.station_comments drop constraint if exists cng_cap_station_comments;
alter table public.station_comments add constraint cng_cap_station_comments check (length(id) <= 64) not valid;
alter table public.station_reports drop constraint if exists cng_cap_station_reports;
alter table public.station_reports add constraint cng_cap_station_reports check (length(id) <= 64) not valid;
alter table public.station_media drop constraint if exists cng_cap_station_media;
alter table public.station_media add constraint cng_cap_station_media check (
  length(id) <= 64 and length(perceptual_hash) <= 100) not valid;
alter table public.station_presence drop constraint if exists cng_cap_station_presence;
alter table public.station_presence add constraint cng_cap_station_presence check (length(id) <= 64) not valid;
alter table public.station_suggestions drop constraint if exists cng_cap_station_suggestions;
alter table public.station_suggestions add constraint cng_cap_station_suggestions check (
  length(id) <= 64 and length(city) <= 80 and length(state) <= 80 and length(operator) <= 120 and length(submitted_by) <= 120) not valid;

-- The station's label comes from the status; the text the phone sends is ignored (kept so old builds still call it).
create or replace function public.report_station_status(p_station_id text, p_status text, p_status_label text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_status not in ('full', 'low', 'queue', 'out') then
    raise exception 'Invalid status';
  end if;
  if not exists (
    select 1 from station_reports r
    where r.station_id = p_station_id
      and r.user_id = auth.uid()
      and r.status = p_status
      and r.hidden = false
      and r.created_at > now() - interval '10 minutes'
  ) then
    raise exception 'No matching recent report from you for this station';
  end if;

  update stations
     set status = p_status,
         status_label = case p_status when 'full' then 'Full stock' when 'out' then 'Out of gas' else 'Queuing' end,
         last_updated = 'Just now'
   where id = p_station_id;

  if not found then
    raise exception 'Station not found: %', p_station_id;
  end if;
end;
$$;

-- As before, but the report row is locked first, so calls made at the same moment cannot pay it twice.
create or replace function public.award_report_points(p_report_id text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_user_id uuid;
  v_is_photo_verified boolean;
  v_already_awarded boolean;
  v_points integer;
  v_new_points integer;
  v_new_reports_count integer;
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;

  select user_id, is_photo_verified, points_awarded
    into v_user_id, v_is_photo_verified, v_already_awarded
    from station_reports
    where id = p_report_id
    for update;

  if not found then
    raise exception 'report not found';
  end if;
  if v_user_id is distinct from auth.uid() then
    raise exception 'not authorized';
  end if;
  if v_already_awarded then
    raise exception 'points already awarded for this report';
  end if;

  v_points := case when v_is_photo_verified then 100 else 50 end;

  update station_reports set points_awarded = true where id = p_report_id;

  update profiles
    set community_points = coalesce(community_points, 0) + v_points,
        reports_count = coalesce(reports_count, 0) + 1
    where id = auth.uid()
    returning community_points, reports_count into v_new_points, v_new_reports_count;

  return json_build_object(
    'points_awarded', v_points,
    'community_points', v_new_points,
    'reports_count', v_new_reports_count
  );
end;
$$;
