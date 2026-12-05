-- Needed before switching on the Google provider.
--
-- A new account's profile row copied the provider's display name. cng_require_phone() rejects a named profile
-- without a phone number, so a NEW driver signing in with Google would be refused ("Database error saving new
-- user"). Email-code sign-ups never had a name here, so nothing changes for them. The app asks for the name
-- (pre-filled from Google) together with the phone number. The provider's picture is still copied.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  insert into profiles (id, email, name, avatar)
  values (
    new.id,
    coalesce(new.email, ''),
    '',
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;
