-- Checks for supabase/server-owned-fields.sql, run as an ordinary signed-in driver.
--
-- The block ALWAYS ends with an error whose message is the list of results, so nothing it does is saved.
--   Before applying: paste the migration and then this file in one run; every line should be PASS.
--   After applying:  run this file alone; every line should be PASS.

do $verify$
declare
  u uuid; cng record; ev record; other text; r text := ''; v record; n int; i int; pts int; pts2 int;
  jpg  text := 'data:image/jpeg;base64,' || repeat('A', 200);
  jpg2 text := 'data:image/jpeg;base64,' || repeat('B', 200);
  web  text := 'https://example.invalid/p.jpg?' || repeat('x', 120);
  huge text := 'data:image/jpeg;base64,' || repeat('A', 950001);
  old  text := 'data:image/jpeg;base64,' || repeat('A', 900000);
begin
  select p.id into u from profiles p where not p.is_admin and coalesce(p.name, '') <> ''
    and not exists (select 1 from community_managers m where m.user_id = p.id)
    and not exists (select 1 from station_reports x where x.user_id = p.id)
    and not exists (select 1 from station_comments x where x.user_id = p.id)
    and not exists (select 1 from community_posts x where x.user_id = p.id)
    and not exists (select 1 from station_suggestions x where x.user_id = p.id) limit 1;
  select id, lat, lng into cng from stations where lat is not null and coalesce(station_type, 'cng') = 'cng' order by id limit 1;
  select id, lat, lng into ev from stations where lat is not null and station_type = 'ev_charging' order by id limit 1;
  select id into other from stations where id <> cng.id order by id desc limit 1;

  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- comments: a back-dated time must not escape the 30 per 10 minutes limit
  n := 0;
  begin
    for i in 1..40 loop
      begin insert into station_comments (station_id, content, created_at) values (cng.id, 'check', '2000-01-01'); n := n + 1;
      exception when others then exit; end;
    end loop;
    r := r || E'\n' || case when n = 30 then 'PASS' else 'FAIL' end || ' back-dated comments stop at the limit (accepted ' || n || ')';
    raise exception 'undo';
  exception when others then null; end;

  -- posts: badge, likes, date and counters are the database's
  begin
    insert into community_posts (id, category, category_label, time_ago, title, content, author, verified, likes, replies_count, created_at, comments, image)
    values ('chk-post', 'deals', 'Deals', 'x', 'check', 'check', 'x', true, 99999, 50, '2099-01-01', '[{"author":"x"}]', null);
    select verified, likes, replies_count, created_at, comments, time_ago into v from community_posts where id = 'chk-post';
    r := r || E'\n' || case when not v.verified and v.likes <= 1 and v.replies_count = 0 and v.created_at < now() + interval '1 day'
        and v.comments = '[]'::jsonb and v.time_ago = 'Just now' then 'PASS' else 'FAIL' end || ' forged post fields are replaced';
    insert into community_posts (id, category, category_label, time_ago, title, content, author, verified, image)
    values ('chk-web', 'deals', 'Deals', 'x', 'check', 'check', 'x', true, web);
    select verified, image into v from community_posts where id = 'chk-web';
    r := r || E'\n' || case when v.image is null and not v.verified then 'PASS' else 'FAIL' end || ' a web address is not accepted as a post picture';
    insert into community_posts (id, category, category_label, time_ago, title, content, author, verified, likes, image)
    values ('chk-img', 'deals', 'Deals', 'Just now', 'check', 'check', 'x', true, 1, jpg);
    select verified, image, likes into v from community_posts where id = 'chk-img';
    r := r || E'\n' || case when v.image = jpg and v.verified and v.likes = 1 then 'PASS' else 'FAIL' end || ' control: a post with a camera picture is unchanged';
    insert into post_comments (post_id, content, author) values ('chk-img', 'check', 'x');
    r := r || E'\nPASS control: a comment on a post is accepted';
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL posts block: ' || left(sqlerrm, 90); end if;
  end;

  -- reports: the photo must be picture data of a sensible size
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-web-rep', cng.id, 'x', 'out', 'x', web, cng.lat, cng.lng);
    raise exception 'ACCEPTED';
  exception when others then
    r := r || E'\n' || case when sqlerrm like '%REPORT_PROOF_REQUIRED%' then 'PASS' else 'FAIL' end || ' a report with a web address as its photo is refused';
  end;
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-huge-rep', cng.id, 'x', 'out', 'x', huge, cng.lat, cng.lng);
    raise exception 'ACCEPTED';
  exception when others then
    r := r || E'\n' || case when sqlerrm like '%REPORT_PROOF_REQUIRED%' then 'PASS' else 'FAIL' end || ' an oversized report photo is refused';
  end;
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-old-rep', cng.id, 'x', 'out', 'x', old, cng.lat, cng.lng);
    r := r || E'\nPASS control: a large camera photo from an older copy of the app is accepted';
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL large older photo: ' || left(sqlerrm, 90); end if;
  end;

  -- an honest report in the app's own shape, with the forgeable fields tampered with
  begin
    select coalesce(community_points, 0) into pts from profiles where id = u;
    insert into station_reports (id, station_id, author, author_avatar, verified, is_photo_verified, verification_level, verification_weight,
      timestamp, status, status_label, wait_minutes, comment, likes, dislikes, photo, photo_lat, photo_lng)
    values ('chk-rep', cng.id, 'x', '', false, false, 'unverified_text', 0.1, 'x', 'out', 'CALL 0800 TO PAY', -5, 'check', 5000, 77, jpg, cng.lat, cng.lng);
    select * into v from station_reports where id = 'chk-rep';
    r := r || E'\n' || case when v.status_label = 'Reported Out of gas' then 'PASS' else 'FAIL' end || ' report label comes from the status (' || v.status_label || ')';
    r := r || E'\n' || case when v.verified and v.is_photo_verified and v.verification_level = 'verified_live_photo' and v.verification_weight = 1
        and v.likes = 1 and v.dislikes = 0 and v.wait_minutes = 0 and v.timestamp like '20%' then 'PASS' else 'FAIL' end || ' report trust fields are set by the database';

    insert into station_media (station_id, report_id, media_url, is_verified, geo_lat, geo_lng, photo_timestamp)
    values (other, 'chk-rep', jpg2, false, cng.lat, cng.lng, '2000-01-01');
    select station_id, media_url, is_verified, photo_timestamp into v from station_media where report_id = 'chk-rep';
    r := r || E'\n' || case when v.station_id = cng.id and v.media_url = jpg and v.is_verified and v.photo_timestamp > now() - interval '1 minute'
        then 'PASS' else 'FAIL' end || ' report media follows its report (station, picture, time)';
    begin
      insert into station_media (station_id, report_id, media_url) values (cng.id, 'chk-rep', jpg);
      raise exception 'ACCEPTED';
    exception when others then
      r := r || E'\n' || case when sqlerrm like '%station_media_one_per_report%' then 'PASS' else 'FAIL' end || ' only one media row per report';
    end;

    perform report_station_status(cng.id, 'out', 'CALL 0800 TO PAY');
    r := r || E'\n' || case when (select status_label from stations where id = cng.id) = 'Out of gas' then 'PASS' else 'FAIL' end || ' station label ignores the text sent';

    perform award_report_points('chk-rep');
    reset role;
    select coalesce(community_points, 0) into pts2 from profiles where id = u;
    set local role authenticated;
    r := r || E'\n' || case when pts2 - pts = 100 then 'PASS' else 'FAIL' end || ' an accepted report is paid as a photo report (100 points)';
    begin
      perform award_report_points('chk-rep');
      raise exception 'ACCEPTED';
    exception when others then
      r := r || E'\n' || case when sqlerrm like '%already awarded%' then 'PASS' else 'FAIL' end || ' points are not paid twice';
    end;
    r := r || E'\n' || case when (select prosrc from pg_proc where proname = 'award_report_points') ~* 'for update' then 'PASS' else 'FAIL' end || ' paying points locks the report first';
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL honest report block: ' || left(sqlerrm, 90); end if;
  end;

  -- the retired "low" status reads as queuing, and electric stations keep their own words
  begin
    insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
    values ('chk-low', cng.id, 'x', 'low', 'anything', jpg, cng.lat, cng.lng);
    r := r || E'\n' || case when (select status_label from station_reports where id = 'chk-low') = 'Reported Queuing' then 'PASS' else 'FAIL' end || ' retired low status reads as queuing';
    if ev.id is null then
      r := r || E'\nPASS electric labels (no electric station to try)';
    else
      insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
      values ('chk-ev', ev.id, 'x', 'out', 'anything', jpg, ev.lat, ev.lng);
      r := r || E'\n' || case when (select status_label from station_reports where id = 'chk-ev') = 'Reported Out of Service' then 'PASS' else 'FAIL' end || ' electric station report label';
    end if;
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL label block: ' || left(sqlerrm, 90); end if;
  end;

  -- suggestions wait for review
  begin
    insert into station_suggestions (id, name, address, city, state, status, created_at, photo)
    values ('chk-sug', 'check', 'a', 'c', 'Lagos', 'approved', '2000-01-01', web);
    select status, created_at, photo into v from station_suggestions where id = 'chk-sug';
    r := r || E'\n' || case when v.status = 'pending' and v.created_at > now() - interval '1 day' and v.photo is null then 'PASS' else 'FAIL' end || ' a suggestion starts as pending';
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL suggestion block: ' || left(sqlerrm, 90); end if;
  end;

  -- oversized free text
  begin
    update profiles set vehicle = repeat('v', 5000) where id = u;
    raise exception 'ACCEPTED';
  exception when others then
    r := r || E'\n' || case when sqlerrm like '%cng_cap_profiles%' then 'PASS' else 'FAIL' end || ' oversized profile text is refused';
  end;
  begin
    insert into station_comments (id, station_id, content) values (repeat('i', 5000), cng.id, 'check');
    raise exception 'ACCEPTED';
  exception when others then
    r := r || E'\n' || case when sqlerrm like '%cng_cap_station_comments%' then 'PASS' else 'FAIL' end || ' oversized row id is refused';
  end;

  -- daily limits: seed a day's worth made earlier today, then try one more
  begin
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into station_reports (id, station_id, author, timestamp, status, status_label, created_at)
      select 'seed-' || g, cng.id, 'x', 'x', 'out', 'x', now() - interval '2 hours' from generate_series(1, 40) g;
    r := r || E'\n' || case when (select count(*) from station_reports where id like 'seed-%' and created_at < now() - interval '1 hour') = 40
        then 'PASS' else 'FAIL' end || ' control: rows added without a sign-in keep their values';
    update station_reports set user_id = u where id like 'seed-%';
    perform set_config('request.jwt.claim.sub', u::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      insert into station_reports (id, station_id, timestamp, status, status_label, photo, photo_lat, photo_lng)
      values ('chk-41', cng.id, 'x', 'out', 'x', jpg, cng.lat, cng.lng);
      r := r || E'\nFAIL a 41st report in one day is refused (accepted)';
    exception when others then
      r := r || E'\n' || case when sqlerrm like 'Too many%' then 'PASS' else 'FAIL' end || ' a 41st report in one day is refused';
    end;
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then r := r || E'\nFAIL daily limit block: ' || left(sqlerrm, 90); end if;
  end;
  r := r || E'\n' || case when (select count(*) from pg_trigger where tgname in
      ('zz_daily_limit_station_reports', 'zz_daily_limit_community_posts', 'zz_daily_limit_station_suggestions')) = 3
      then 'PASS' else 'FAIL' end || ' daily limits are on reports, posts and suggestions';

  raise exception 'VERIFY (nothing was saved):%', r;
end
$verify$;
