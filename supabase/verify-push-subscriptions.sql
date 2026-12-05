-- Smoke test for supabase/push-subscriptions.sql. It installs the migration INSIDE this transaction,
-- tests it, and rolls everything back, so nothing is changed or saved by running it.
-- The last SELECT lists one row per check; every row should be PASS.

begin;

-- ---- the migration (same text as supabase/push-subscriptions.sql) ----
-- Push notifications for community manager posts: where each opted-in phone is registered. Safe to re-run.
--
-- * push_subscriptions holds one row per registered phone/browser: the push service address (endpoint) and
--   its two keys, the driver's state, and the stations they favourited. A person can read and delete only
--   their own rows. Rows are written only by save_push_subscription(), which checks the input.
-- * The server function that sends notifications reads this table with the service role (it bypasses row
--   security). No policy lets anyone read other people's rows.
-- * push_notification_log remembers the last notification per station (to avoid repeats and floods). It is
--   used only by the server function (service role); row security is on and there is no policy.
-- * Nothing here touches reports, points, flags or stations.

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  state text,
  favorite_station_ids text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_state_idx on push_subscriptions (state);
create index if not exists push_subscriptions_user_idx on push_subscriptions (user_id);

alter table push_subscriptions enable row level security;

drop policy if exists "read own push subscriptions" on push_subscriptions;
create policy "read own push subscriptions" on push_subscriptions
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "delete own push subscriptions" on push_subscriptions;
create policy "delete own push subscriptions" on push_subscriptions
  for delete to authenticated
  using (user_id = auth.uid());

-- No insert/update policy on purpose: rows are written only by save_push_subscription().

create table if not exists push_notification_log (
  id uuid primary key default gen_random_uuid(),
  station_id text not null,
  state text not null,
  recipients integer not null default 0,
  sent_at timestamptz not null default now()
);

create index if not exists push_notification_log_station_idx on push_notification_log (station_id, sent_at desc);

alter table push_notification_log enable row level security;
-- No policies: only the service role (the server function) reads or writes this table.

-- ---- register (or update) the caller's phone ----
create or replace function save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_state text default null,
  p_favorites text[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_favorites text[] := coalesce(p_favorites, '{}');
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;
  -- Only the push services browsers really use: the server later sends a request to this address.
  -- The same pattern is in both api/notify-*.ts files (a test keeps them identical).
  if p_endpoint is null or length(p_endpoint) > 2000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[A-Za-z0-9._~:/?=&%+-]+$' then
    raise exception 'Invalid subscription';
  end if;
  if coalesce(p_p256dh, '') = '' or length(p_p256dh) > 200 or coalesce(p_auth, '') = '' or length(p_auth) > 200 then
    raise exception 'Invalid subscription';
  end if;
  if cardinality(v_favorites) > 100 then
    raise exception 'Too many favourites';
  end if;

  -- one registration at a time per person, so two at once cannot slip past the limit below
  perform pg_advisory_xact_lock(hashtext('pushsub:' || auth.uid()::text));

  -- A phone that changes account is re-assigned to the new account: the endpoint is the phone itself.
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, state, favorite_station_ids)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, nullif(left(trim(coalesce(p_state, '')), 80), ''), v_favorites)
  on conflict (endpoint) do update
    set user_id = auth.uid(),
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        state = excluded.state,
        favorite_station_ids = excluded.favorite_station_ids,
        updated_at = now();

  -- Five phones or browsers per person. A sixth replaces the one not seen for longest.
  delete from push_subscriptions
  where id in (
    select id from push_subscriptions
    where user_id = auth.uid() and endpoint <> p_endpoint
    order by updated_at desc, created_at desc, id
    offset 4
  );
end;
$$;

-- ---- stop notifications for this phone ----
create or replace function remove_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end;
$$;

revoke all on function save_push_subscription(text, text, text, text, text[]) from public, anon;
revoke all on function remove_push_subscription(text) from public, anon;
grant execute on function save_push_subscription(text, text, text, text, text[]) to authenticated;
grant execute on function remove_push_subscription(text) to authenticated;

-- ---- the sender claims the right to notify a station, atomically ----
-- Called only by the server function (service role). Under a lock per station it checks the last
-- notification and, if the station may be notified now, records the new one and returns its id; otherwise
-- it returns null. Rules: the same status is not repeated within 6 hours; a CHANGED status goes out after a
-- 2 minute pause (so a correction reaches drivers); and a station gets at most 4 notifications an hour (so
-- a flapping status cannot flood phones). Doing the check and the insert together stops two simultaneous
-- requests from both sending.
create or replace function claim_push_slot(p_station_id text, p_state text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last record;
  v_recent integer;
  v_id uuid;
begin
  if coalesce(p_station_id, '') = '' or p_state is null or p_state not in ('selling', 'out') then
    raise exception 'Invalid request';
  end if;

  perform pg_advisory_xact_lock(hashtext('push:' || p_station_id));

  select state, sent_at into v_last
  from push_notification_log
  where station_id = p_station_id
  order by sent_at desc
  limit 1;

  if found then
    if v_last.state = p_state then
      if v_last.sent_at > now() - interval '6 hours' then
        return null;
      end if;
    elsif v_last.sent_at > now() - interval '2 minutes' then
      return null;
    end if;
  end if;

  select count(*) into v_recent
  from push_notification_log
  where station_id = p_station_id and sent_at > now() - interval '1 hour';
  if v_recent >= 4 then
    return null;
  end if;

  insert into push_notification_log (station_id, state, recipients)
  values (p_station_id, p_state, 0)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function claim_push_slot(text, text) from public, anon, authenticated;
grant execute on function claim_push_slot(text, text) to service_role;

-- ---- the checks ----
create temp table verify_results (step text, ok boolean, detail text);

create or replace function pg_temp.expect_error(p_step text, p_sql text, p_fragment text)
returns void
language plpgsql
as $f$
declare
  v_msg text;
begin
  begin
    execute p_sql;
    insert into verify_results values (p_step, false, 'expected an error, got none');
  exception when others then
    get stacked diagnostics v_msg = message_text;
    insert into verify_results values (p_step, position(p_fragment in v_msg) > 0, v_msg);
  end;
end
$f$;

do $$
declare
  v_u1 uuid;
  v_u2 uuid;
  v_n integer;
  r record;
begin
  select id into v_u1 from auth.users order by id limit 1;
  select id into v_u2 from auth.users where id <> v_u1 order by id limit 1;
  if v_u1 is null or v_u2 is null then
    raise exception 'need two accounts to test with';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  perform save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'p256dh-key', 'auth-key', 'Abuja FCT', array['s1','s2']);
  select count(*) into v_n from push_subscriptions where user_id = v_u1;
  insert into verify_results values ('a: a signed-in person registers a phone', v_n = 1, v_n::text);

  perform save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'p256dh-key2', 'auth-key2', 'Lagos', array['s3']);
  select * into r from push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  insert into verify_results values ('b: saving the same phone again updates it, never duplicates',
    (select count(*) from push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/abc') = 1 and r.state = 'Lagos' and r.favorite_station_ids = array['s3'] and r.p256dh = 'p256dh-key2', coalesce(r.state, 'null'));

  perform pg_temp.expect_error('c: a non-https address is refused',
    $q$select save_push_subscription('http://fcm.googleapis.com/fcm/send/x', 'k', 'a')$q$, 'Invalid subscription');
  perform pg_temp.expect_error('c2: missing keys are refused',
    $q$select save_push_subscription('https://fcm.googleapis.com/fcm/send/y', '', 'a')$q$, 'Invalid subscription');
  perform pg_temp.expect_error('c3: more than 100 favourites are refused',
    format($q$select save_push_subscription('https://fcm.googleapis.com/fcm/send/z', 'k', 'a', 'Lagos', %L::text[])$q$, (select array_agg('s' || g) from generate_series(1, 101) g)), 'Too many favourites');

  -- another person cannot remove it
  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  perform remove_push_subscription('https://fcm.googleapis.com/fcm/send/abc');
  select count(*) into v_n from push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  insert into verify_results values ('d: another person cannot remove it', v_n = 1, v_n::text);

  -- the owner can
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  perform remove_push_subscription('https://fcm.googleapis.com/fcm/send/abc');
  select count(*) into v_n from push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  insert into verify_results values ('e: the owner can remove it', v_n = 0, v_n::text);

  -- a phone that changes account moves to the new account
  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  perform save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'k', 'a', 'Lagos', '{}');
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  perform save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'k', 'a', 'Abuja FCT', '{}');
  select user_id into r from push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  insert into verify_results values ('f: a phone that changes account moves to the new account', r.user_id = v_u1, coalesce(r.user_id::text, 'null'));

  perform set_config('request.jwt.claims', '', true);
end
$$;

-- ---- which addresses are accepted, and how many phones one person can keep ----
do $$
declare
  v_u1 uuid;
  v_u2 uuid;
  v_n integer;
  v_address text;
  v_wrong text[] := '{}';
  v_base constant text := 'https://fcm.googleapis.com/fcm/send/verify-';
begin
  select u.id into v_u1 from auth.users u where not exists (select 1 from push_subscriptions s where s.user_id = u.id) order by u.id limit 1;
  select u.id into v_u2 from auth.users u where u.id <> v_u1 and not exists (select 1 from push_subscriptions s where s.user_id = u.id) order by u.id limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  perform save_push_subscription(v_base || 'other', 'k', 'a');
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);

  foreach v_address in array array[
    'https://attacker.example/collect',
    'https://fcm.googleapis.com.attacker.example/x',
    'https://fcm.googleapis.com@attacker.example/x',
    'https://attacker.example\@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'https://169.254.169.254/latest/meta-data',
    E'https://fcm.googleapis.com/x\nhttps://attacker.example/x']
  loop
    begin
      perform save_push_subscription(v_address, 'k', 'a');
      v_wrong := v_wrong || v_address;
    exception when others then null;
    end;
  end loop;
  insert into verify_results values ('c4: an address that is not a push service is refused', cardinality(v_wrong) = 0, cardinality(v_wrong) || ' accepted');
  delete from push_subscriptions where user_id = v_u1;

  v_wrong := '{}';
  foreach v_address in array array[
    'https://fcm.googleapis.com/fcm/send/verify:APA91b-_x',
    'https://android.googleapis.com/gcm/send/verify',
    'https://jmt17.google.com/fcm/send/verify',
    'https://web.push.apple.com/verify',
    'https://updates.push.services.mozilla.com/wpush/v2/verify',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2f9%3d']
  loop
    begin
      perform save_push_subscription(v_address, 'k', 'a');
    exception when others then v_wrong := v_wrong || v_address;
    end;
  end loop;
  insert into verify_results values ('c5: the push services browsers use are accepted', cardinality(v_wrong) = 0, array_to_string(v_wrong, ' '));
  delete from push_subscriptions where user_id = v_u1;

  for i in 1..5 loop
    perform save_push_subscription(v_base || i, 'k', 'a');
    update push_subscriptions set updated_at = now() - make_interval(hours => 10 - i) where endpoint = v_base || i;
  end loop;
  perform save_push_subscription(v_base || '6', 'k', 'a');
  select count(*) into v_n from push_subscriptions where user_id = v_u1;
  insert into verify_results values ('p: a sixth phone replaces the one not seen for longest',
    v_n = 5 and not exists (select 1 from push_subscriptions where endpoint = v_base || '1')
    and exists (select 1 from push_subscriptions where endpoint = v_base || '6'), v_n || ' kept');

  perform save_push_subscription(v_base || '3', 'k', 'a');
  select count(*) into v_n from push_subscriptions where user_id = v_u1;
  insert into verify_results values ('p2: saving a registered phone again removes nothing',
    v_n = 5 and exists (select 1 from push_subscriptions where endpoint = v_base || '2'), v_n || ' kept');

  insert into verify_results values ('p3: another person''s phone is untouched',
    exists (select 1 from push_subscriptions where endpoint = v_base || 'other' and user_id = v_u2), '');

  perform set_config('request.jwt.claims', '', true);
end
$$;

-- ---- claim_push_slot ----
do $$
declare
  v_id uuid;
  v_n integer;
begin
  delete from push_notification_log where station_id = 'verify-station';
  v_id := claim_push_slot('verify-station', 'selling');
  insert into verify_results values ('j: the first claim for a station succeeds', v_id is not null, coalesce(v_id::text, 'null'));

  v_id := claim_push_slot('verify-station', 'selling');
  insert into verify_results values ('j2: the same status again right away gets nothing', v_id is null, coalesce(v_id::text, 'null'));
  v_id := claim_push_slot('verify-station', 'out');
  insert into verify_results values ('j3: a different status within 2 minutes gets nothing', v_id is null, coalesce(v_id::text, 'null'));
  select count(*) into v_n from push_notification_log where station_id = 'verify-station';
  insert into verify_results values ('j4: only one log row exists', v_n = 1, v_n::text);

  update push_notification_log set sent_at = now() - interval '3 minutes' where station_id = 'verify-station';
  v_id := claim_push_slot('verify-station', 'selling');
  insert into verify_results values ('k: the same status 3 minutes later is still skipped', v_id is null, coalesce(v_id::text, 'null'));
  v_id := claim_push_slot('verify-station', 'out');
  insert into verify_results values ('k2: a CHANGED status 3 minutes later goes out', v_id is not null, coalesce(v_id::text, 'null'));

  update push_notification_log set sent_at = now() - interval '7 hours' where station_id = 'verify-station';
  v_id := claim_push_slot('verify-station', 'out');
  insert into verify_results values ('l: the same status after 7 hours goes out again', v_id is not null, coalesce(v_id::text, 'null'));

  delete from push_notification_log where station_id = 'verify-station';
  insert into push_notification_log (station_id, state, recipients, sent_at) values
    ('verify-station', 'selling', 0, now() - interval '50 minutes'),
    ('verify-station', 'out', 0, now() - interval '40 minutes'),
    ('verify-station', 'selling', 0, now() - interval '30 minutes'),
    ('verify-station', 'out', 0, now() - interval '20 minutes');
  v_id := claim_push_slot('verify-station', 'selling');
  insert into verify_results values ('m: a fifth notification within an hour is refused (cap of 4)', v_id is null, coalesce(v_id::text, 'null'));
  update push_notification_log set sent_at = now() - interval '70 minutes' where station_id = 'verify-station' and state = 'selling' and sent_at < now() - interval '45 minutes';
  v_id := claim_push_slot('verify-station', 'selling');
  insert into verify_results values ('m2: once one is more than an hour old, there is room again', v_id is not null, coalesce(v_id::text, 'null'));

  begin
    perform claim_push_slot('verify-station', 'closed');
    insert into verify_results values ('o: an unknown status is refused', false, 'expected an error');
  exception when others then
    insert into verify_results values ('o: an unknown status is refused', sqlerrm like '%Invalid request%', sqlerrm);
  end;
end
$$;

insert into verify_results values (
  'n: only the service role can run claim_push_slot',
  not has_function_privilege('anon', 'claim_push_slot(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'claim_push_slot(text, text)', 'execute')
  and has_function_privilege('service_role', 'claim_push_slot(text, text)', 'execute'),
  '');

insert into verify_results values (
  'g: anon cannot run either function, signed-in users can',
  not has_function_privilege('anon', 'save_push_subscription(text, text, text, text, text[])', 'execute')
  and not has_function_privilege('anon', 'remove_push_subscription(text)', 'execute')
  and has_function_privilege('authenticated', 'save_push_subscription(text, text, text, text, text[])', 'execute')
  and has_function_privilege('authenticated', 'remove_push_subscription(text)', 'execute'),
  '');

insert into verify_results values (
  'h: both tables have row security on; the log has no policy; the subscriptions table has no write policy',
  (select relrowsecurity from pg_class where oid = 'push_subscriptions'::regclass)
  and (select relrowsecurity from pg_class where oid = 'push_notification_log'::regclass)
  and not exists (select 1 from pg_policies where tablename = 'push_notification_log')
  and not exists (select 1 from pg_policies where tablename = 'push_subscriptions' and cmd in ('INSERT', 'UPDATE', 'ALL')),
  '');

insert into verify_results values (
  'i: the only read policy limits a signed-in person to their own rows',
  (select count(*) from pg_policies where tablename = 'push_subscriptions' and cmd = 'SELECT' and qual like '%user_id = auth.uid()%') = 1,
  '');

select step, case when ok then 'PASS' else 'FAIL' end as result, detail
from verify_results
order by step;

rollback;
