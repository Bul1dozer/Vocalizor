set search_path = extensions, public, tests;
begin;
select no_plan();

-- anon: nothing, at table or column level, on any application table.
select is(has_table_privilege('anon', t, p), false, format('anon has no %s on %s', p, t))
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t,
     unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p;
select is(has_any_column_privilege('anon', t, 'SELECT,INSERT,UPDATE,REFERENCES'), false, 'anon has no column privilege on ' || t)
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t;
select is((select count(*)::int from information_schema.role_table_grants where grantee = 'PUBLIC' and table_schema = 'public'), 0, 'PUBLIC holds no table grants in public');

-- authenticated: never TRUNCATE / REFERENCES / TRIGGER.
select is(has_table_privilege('authenticated', t, p), false, format('authenticated has no %s on %s', p, t))
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t,
     unnest(array['TRUNCATE','REFERENCES','TRIGGER']) p;

-- authenticated: exact intended table-level matrix.
select is(has_table_privilege('authenticated', 'public.profiles', 'SELECT'), true, 'profiles: SELECT');
select is(has_table_privilege('authenticated', 'public.profiles', 'DELETE'), false, 'profiles: no DELETE');
select is(has_table_privilege('authenticated', 'public.profiles', 'INSERT'), false, 'profiles: no table-level INSERT (columns only)');
select is(has_table_privilege('authenticated', 'public.profiles', 'UPDATE'), false, 'profiles: no table-level UPDATE (columns only)');
select is(has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE'), true, 'profiles.display_name updatable');
select is(has_column_privilege('authenticated', 'public.profiles', 'email', 'UPDATE'), false, 'profiles.email not updatable');
select is(has_column_privilege('authenticated', 'public.profiles', 'id', 'UPDATE'), false, 'profiles.id not updatable');
select is(has_column_privilege('authenticated', 'public.profiles', 'email', 'INSERT'), true, 'profiles.email insertable at sign-up');

select is(has_table_privilege('authenticated', t, 'SELECT') and has_table_privilege('authenticated', t, 'INSERT')
          and not has_any_column_privilege('authenticated', t, 'UPDATE') and not has_table_privilege('authenticated', t, 'DELETE'), true,
          t || ': SELECT+INSERT only (append-only)')
from unnest(array['public.voice_assessments','public.practice_sessions']) t;

select is(has_table_privilege('authenticated', 'public.choir_groups', 'SELECT'), true, 'choir_groups: SELECT');
select is(has_table_privilege('authenticated', 'public.choir_groups', 'DELETE'), true, 'choir_groups: DELETE (admin only via RLS)');
select is(has_column_privilege('authenticated', 'public.choir_groups', 'name', 'UPDATE'), true, 'choir_groups.name updatable');
select is(has_column_privilege('authenticated', 'public.choir_groups', 'admin_user_id', 'UPDATE'), false, 'choir_groups.admin_user_id immutable');
select is(has_column_privilege('authenticated', 'public.choir_groups', 'id', 'UPDATE'), false, 'choir_groups.id immutable');

select is(has_any_column_privilege('authenticated', 'public.choir_members', 'INSERT'), false, 'choir_members: clients cannot INSERT');
select is(has_table_privilege('authenticated', 'public.choir_members', 'SELECT'), true, 'choir_members: SELECT');
select is(has_table_privilege('authenticated', 'public.choir_members', 'DELETE'), true, 'choir_members: DELETE (leave / admin remove)');
select is(has_column_privilege('authenticated', 'public.choir_members', 'section', 'UPDATE'), true, 'choir_members.section updatable (admin via RLS)');
select is(has_column_privilege('authenticated', 'public.choir_members', c, 'UPDATE'), false, 'choir_members.' || c || ' is not updatable')
from unnest(array['id','choir_id','user_id','voice_type','confidence_score','share_voice_summary','joined_at']) c;

select is(has_table_privilege('authenticated', 'public.choir_invitations', 'SELECT'), false, 'choir_invitations: no table-wide SELECT');
select is(has_column_privilege('authenticated', 'public.choir_invitations', 'token_hash', 'SELECT'), false, 'token_hash is unreadable');
select is(has_column_privilege('authenticated', 'public.choir_invitations', 'status', 'SELECT'), true, 'invitation status is readable');
select is(has_any_column_privilege('authenticated', 'public.choir_invitations', 'INSERT,UPDATE'), false, 'choir_invitations: no direct writes');
select is(has_table_privilege('authenticated', 'public.choir_invitations', 'DELETE'), false, 'choir_invitations: no direct delete');

-- RLS is on everywhere; the intended policies exist and there is no client INSERT policy on choir_members.
select is((select count(*)::int from pg_class where oid = any(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']::regclass[]) and relrowsecurity), 6, 'RLS enabled on all six tables');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'choir_members' and cmd = 'INSERT'), 0, 'no INSERT policy on choir_members');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('choir_groups','choir_members','choir_invitations') and 'anon' = any(roles)), 0, 'no choir policy applies to anon');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('choir_groups','choir_members','choir_invitations') and qual = 'true'), 0, 'no choir policy is USING (true)');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('profiles','voice_assessments','practice_sessions')), 3, 'owner policies on profiles/assessments/sessions are untouched');

-- Future objects are not granted to anon/authenticated/PUBLIC automatically.
create table public.zz_future (id int);
create function public.zz_future_fn() returns int language sql as 'select 1';
select is(has_table_privilege('anon', 'public.zz_future', 'SELECT'), false, 'new table: anon has nothing');
select is(has_table_privilege('authenticated', 'public.zz_future', 'SELECT'), false, 'new table: authenticated has nothing until granted');
select is(has_function_privilege('anon', 'public.zz_future_fn()', 'EXECUTE'), false, 'new function: anon cannot execute');
select is(has_function_privilege('authenticated', 'public.zz_future_fn()', 'EXECUTE'), false, 'new function: not executable by default');
select is((select count(*)::int from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'zz_future_fn' and a.grantee = 0), 0, 'new function: PUBLIC cannot execute');

-- Pre-existing public functions (e.g. a trigger helper) lose anon/PUBLIC execute but are not broken.
-- (created in the baseline support file as zz_legacy_fn)
select is(has_function_privilege('anon', 'public.zz_legacy_fn()', 'EXECUTE'), false, 'legacy function: anon cannot execute');
select is(has_function_privilege('authenticated', 'public.zz_legacy_fn()', 'EXECUTE'), true, 'legacy function: authenticated still can');

-- SECURITY DEFINER functions: fixed empty search_path, correct exposure.
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('is_choir_admin','is_choir_member','create_choir_invitation','revoke_choir_invitation','preview_choir_invitation','accept_choir_invitation','decline_choir_invitation','get_choir_roster','set_my_choir_sharing')
             and p.prosecdef and p.proconfig @> array['search_path=""']), 9, 'all nine public functions are SECURITY DEFINER with search_path=""');
select is((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where proname = 'caller_invitation' and pronamespace = 'private'::regnamespace), true, 'private.caller_invitation is SECURITY DEFINER with fixed search_path');
select is(has_function_privilege('anon', f, 'EXECUTE'), false, 'anon cannot execute ' || f)
from unnest(array['public.is_choir_admin(uuid)','public.is_choir_member(uuid)','public.create_choir_invitation(uuid,text,text,int)','public.revoke_choir_invitation(uuid)','public.preview_choir_invitation(text)','public.accept_choir_invitation(text,boolean)','public.decline_choir_invitation(text)','public.get_choir_roster(uuid)','public.set_my_choir_sharing(uuid,boolean)','private.caller_invitation(text,boolean)']) f;
select is(has_function_privilege('authenticated', f, 'EXECUTE'), true, 'authenticated can execute ' || f)
from unnest(array['public.is_choir_admin(uuid)','public.is_choir_member(uuid)','public.create_choir_invitation(uuid,text,text,int)','public.revoke_choir_invitation(uuid)','public.preview_choir_invitation(text)','public.accept_choir_invitation(text,boolean)','public.decline_choir_invitation(text)','public.get_choir_roster(uuid)','public.set_my_choir_sharing(uuid,boolean)']) f;
select is(has_function_privilege('authenticated', 'private.caller_invitation(text,boolean)', 'EXECUTE'), false, 'internal helper is not callable by clients');
select is(has_schema_privilege('authenticated', 'private', 'USAGE'), false, 'clients have no USAGE on the private schema');

select * from finish();
rollback;
