-- Checks for supabase/private-report-positions.sql.
--
-- The block ALWAYS ends with an error whose message is the list of results, so nothing it does is saved.
--   Before applying: paste the migration and then this file in one run; every line should be PASS.
--   After applying:  run this file alone; every line should be PASS.

do $verify$
declare
  u uuid; u2 uuid; admin_id uuid; st record; r text := ''; v record; n int; has_table boolean;
  jpg text := 'data:image/jpeg;base64,' || repeat('A', 200);
begin
  select p.id into u from profiles p where not p.is_admin and coalesce(p.name, '') <> ''
    and not exists (select 1 from station_reports x where x.user_id = p.id) limit 1;
  select p.id into u2 from profiles p where not p.is_admin and p.id <> u
    and not exists (select 1 from station_reports x where x.user_id = p.id) limit 1;
  select p.id into admin_id from profiles p where p.is_admin limit 1;
  select id, lat, lng into st from stations where lat is not null and coalesce(station_type, 'cng') = 'cng' order by id limit 1;
  has_table := to_regclass('public.report_positions') is not null;

  -- what a visitor with no account can read of rows already stored
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  set local role anon;
  select count(*) into n from station_reports where photo_lat is not null or photo_lng is not null;
  r := r || E'\n' || case when n = 0 then 'PASS' else 'FAIL' end || ' a visitor reads no report positions (' || n || ' readable)';
  select count(*) into n from station_media where geo_lat is not null or geo_lng is not null or geo_accuracy_meters is not null;
  r := r || E'\n' || case when n = 0 then 'PASS' else 'FAIL' end || ' a visitor reads no photo record positions (' || n || ' readable)';
  begin
    perform id, station_id, author, status, status_label, created_at, photo_lat, photo_lng from station_reports limit 1;
    perform id, station_id, report_id, geo_lat, geo_lng, geo_accuracy_meters from station_media limit 1;
    r := r || E'\nPASS control: the lists installed apps ask for still load';
  exception when others then r := r || E'\nFAIL installed apps'' list reads: ' || left(sqlerrm, 90);
  end;
  begin
    execute 'select count(*) from report_positions' into n;
    r := r || E'\nFAIL a visitor cannot open the private positions (opened)';
  exception when insufficient_privilege then r := r || E'\nPASS a visitor cannot open the private positions';
    when others then r := r || E'\nFAIL private positions: ' || left(sqlerrm, 90);
  end;

  -- the leaderboard
  select count(*) filter (where coalesce(community_points, 0) <= 0) as zero, count(*) filter (where vehicle is not null) as vehicles, count(*) as total
    into v from get_leaderboard(100);
  r := r || E'\n' || case when v.zero = 0 then 'PASS' else 'FAIL' end || ' the leaderboard lists only drivers with points (' || v.zero || ' without)';
  r := r || E'\n' || case when v.vehicles = 0 then 'PASS' else 'FAIL' end || ' the leaderboard returns no vehicles (' || v.vehicles || ')';
  r := r || E'\n' || case when v.total > 0 then 'PASS' else 'FAIL' end || ' control: drivers with points are still listed (' || v.total || ')';
  reset role;

  -- a new report, as a signed-in driver
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-pos', st.id, 'x', 'out', 'x', jpg, st.lat, st.lng);
    insert into station_media (station_id, report_id, media_url, geo_lat, geo_lng, geo_accuracy_meters)
    values (st.id, 'chk-pos', jpg, st.lat, st.lng, 10);
    r := r || E'\nPASS control: an honest report with its photo is accepted';
    select photo_lat, photo_lng into v from station_reports where id = 'chk-pos';
    r := r || E'\n' || case when v.photo_lat is null and v.photo_lng is null then 'PASS' else 'FAIL' end || ' the public report row holds no position';
    select geo_lat, geo_lng, geo_accuracy_meters into v from station_media where report_id = 'chk-pos';
    r := r || E'\n' || case when v.geo_lat is null and v.geo_lng is null and v.geo_accuracy_meters is null then 'PASS' else 'FAIL' end || ' the photo record holds no position';
    perform report_station_status(st.id, 'out', 'x');
    perform award_report_points('chk-pos');
    r := r || E'\nPASS control: the station updates and points are paid';

    begin
      execute 'select count(*) from report_positions' into n;
      r := r || E'\n' || case when n = 0 then 'PASS' else 'FAIL' end || ' a driver sees no private positions (' || n || ')';
    exception when others then r := r || E'\nFAIL driver view of private positions: ' || left(sqlerrm, 90);
    end;

    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    begin
      execute 'select count(*) from report_positions where report_id = ''chk-pos'' and photo_lat = $1 and photo_lng = $2' into n using st.lat, st.lng;
      r := r || E'\n' || case when n = 1 then 'PASS' else 'FAIL' end || ' an admin can see where the photo was taken';
    exception when others then r := r || E'\nFAIL admin view: ' || left(sqlerrm, 90);
    end;

    -- another driver re-sending the same report id must not be able to change the stored position
    perform set_config('request.jwt.claim.sub', u2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-pos', st.id, 'x', 'out', 'x', jpg, st.lat + 0.001, st.lng) on conflict (id) do nothing;
    reset role;
    if has_table then
      execute 'select count(*) from report_positions where report_id = ''chk-pos'' and photo_lat = $1' into n using st.lat;
      r := r || E'\n' || case when n = 1 then 'PASS' else 'FAIL' end || ' nobody can overwrite a stored position';
    else
      r := r || E'\nFAIL nobody can overwrite a stored position (no private table)';
    end if;

    -- nor attach one to an earlier report that has none
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into station_reports (id, station_id, author, timestamp, status, status_label) values ('chk-old', st.id, 'x', 'x', 'out', 'x');
    perform set_config('request.jwt.claim.sub', u2::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-old', st.id, 'x', 'out', 'x', jpg, st.lat, st.lng) on conflict (id) do nothing;
    reset role;
    if has_table then
      execute 'select count(*) from report_positions where report_id = ''chk-old''' into n;
      r := r || E'\n' || case when n = 0 then 'PASS' else 'FAIL' end || ' nobody can attach a position to an earlier report';
    else
      r := r || E'\nFAIL nobody can attach a position to an earlier report (no private table)';
    end if;

    -- the link between a position and its report is only checked at commit, so force the check here
    set constraints all immediate;
    r := r || E'\nPASS control: every filed position belongs to a report';
    raise exception 'undo';
  exception when others then
    reset role;
    if sqlerrm <> 'undo' then r := r || E'\nFAIL report block: ' || left(sqlerrm, 90); end if;
  end;

  -- the 1 km rule still applies, and a refused report leaves nothing behind
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-far', st.id, 'x', 'out', 'x', jpg, st.lat + 1, st.lng);
    r := r || E'\nFAIL a report from far away is refused (accepted)';
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then
      r := r || E'\n' || case when sqlerrm like '%REPORT_TOO_FAR%' then 'PASS' else 'FAIL' end || ' control: a report from far away is still refused';
    end if;
  end;
  reset role;

  raise exception 'VERIFY (nothing was saved):%', r;
end
$verify$;
