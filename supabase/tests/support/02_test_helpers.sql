-- LOCAL TEST SUPPORT ONLY. Helpers to act as a given database role/user the way PostgREST does.
create schema tests;
grant usage on schema tests to public;

-- Cross-role scratch space so a token returned to one user can be replayed by another in a test.
create table tests.stash (k text primary key, v text);
create function tests.stash(k text, v text) returns text language sql security definer set search_path = '' as $$
  insert into tests.stash values ($1, $2) on conflict (k) do update set v = excluded.v returning v;
$$;
create function tests.stashed(k text) returns text language sql security definer set search_path = '' as $$
  select v from tests.stash where tests.stash.k = $1;
$$;
grant execute on function tests.stash(text, text), tests.stashed(text) to public;

create function tests.create_user(p_id uuid, p_email text, p_name text default null, p_confirmed boolean default true)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at) values (p_id, p_email, case when p_confirmed then now() end);
  insert into public.profiles (id, email, display_name) values (p_id, p_email, p_name);
end $$;

create function tests.as_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;

create function tests.as_anon() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;

create function tests.as_user(p_id uuid) returns void language plpgsql as $$
declare v_email text;
begin
  execute 'reset role';
  select email into v_email from auth.users where id = p_id;
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'email', v_email)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function tests.as_owner(), tests.as_anon(), tests.as_user(uuid) to public;

-- Fixed fixture (runs as the owner).
--   alice = admin of Alpha (not a member)      bob  = Alpha member, shares voice summary, has an assessment
--   gina  = Alpha member, NOT sharing, but with a stale self-asserted voice_type/score in the row (legacy data)
--   dave  = admin of Beta                       carol = Beta member
--   erin  = ordinary user with an assessment    frank = ordinary user whose email is NOT confirmed
create function tests.seed() returns void language plpgsql as $$
begin
  perform tests.as_owner();
  perform tests.create_user('00000000-0000-0000-0000-00000000000a', 'alice@example.test', 'Alice');
  perform tests.create_user('00000000-0000-0000-0000-00000000000b', 'bob@example.test', 'Bob');
  perform tests.create_user('00000000-0000-0000-0000-00000000000c', 'carol@example.test', 'Carol');
  perform tests.create_user('00000000-0000-0000-0000-00000000000d', 'dave@example.test', 'Dave');
  perform tests.create_user('00000000-0000-0000-0000-00000000000e', 'erin@example.test', 'Erin');
  perform tests.create_user('00000000-0000-0000-0000-00000000000f', 'frank@example.test', 'Frank', false);
  perform tests.create_user('00000000-0000-0000-0000-000000000010', 'gina@example.test', 'Gina');

  insert into public.choir_groups (id, name, admin_user_id) values
    ('00000000-0000-0000-0000-0000000000a1', 'Alpha', '00000000-0000-0000-0000-00000000000a'),
    ('00000000-0000-0000-0000-0000000000b1', 'Beta',  '00000000-0000-0000-0000-00000000000d');

  insert into public.voice_assessments (id, user_id, primary_voice_type, confidence_score, created_at) values
    ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000b', 'Tenor', 80, now() - interval '1 day'),
    ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000000e', 'Alto',  66, now());
  insert into public.practice_sessions (id, user_id, exercise_type, voice_type) values
    ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000b', 'Scale', 'Tenor');

  -- Seeded as the owner: clients can no longer create memberships directly.
  insert into public.choir_members (choir_id, user_id, section, voice_type, confidence_score) values
    ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000b', 'Tenor', 'Tenor', 80),
    ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000010', 'Alto', 'Soprano', 99),
    ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000c', 'Alto', 'Alto', 70);
end $$;

-- Runs a DML statement as the CURRENT role (security invoker) and returns how many rows it touched.
-- RLS hides rows rather than raising for UPDATE/DELETE, so "denied" means "0 rows affected".
create function tests.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function tests.affected(text) to public;
