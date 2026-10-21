-- READ-ONLY. Run in the Supabase SQL editor BEFORE applying the migration, and again AFTER.
-- Save the BEFORE output: it is your reference for a rollback. Nothing here changes data.
--
-- HOW TO RUN: this file contains 9 independent SELECT statements (sections 1-9). The Supabase SQL editor shows
-- only the LAST statement's result when you run several at once, so paste and run ONE section at a time and
-- save each result. With psql you can run the whole file: psql "$DB_URL" -f this_file.sql
-- Every statement is a plain SELECT/WITH over system catalogs; the only user data it touches is a row COUNT (section 9).
--
-- Section 1 checks every assumption the migration and tests make about the live schema.
-- Any row with ok = false must be resolved (or reported to me) before deploying.

-- 1. Assumption checks ---------------------------------------------------------------------
with expected(tbl, col) as (values
  ('profiles','id'),('profiles','email'),('profiles','created_at'),('profiles','display_name'),('profiles','avatar_url'),('profiles','updated_at'),
  ('voice_assessments','user_id'),('voice_assessments','primary_voice_type'),('voice_assessments','confidence_score'),('voice_assessments','created_at'),
  ('practice_sessions','user_id'),
  ('choir_groups','id'),('choir_groups','name'),('choir_groups','admin_user_id'),('choir_groups','created_at'),
  ('choir_members','id'),('choir_members','choir_id'),('choir_members','user_id'),('choir_members','section'),
  ('choir_members','voice_type'),('choir_members','confidence_score'),('choir_members','joined_at')
)
select 'column public.' || e.tbl || '.' || e.col || ' exists' as assumption,
       exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = e.tbl and c.column_name = e.col) as ok
from expected e
union all
select 'choir_members.confidence_score is numeric/integer (roster casts to numeric)',
       (select data_type in ('numeric','integer','smallint','bigint','real','double precision') from information_schema.columns
         where table_schema='public' and table_name='choir_members' and column_name='confidence_score')
union all
select 'unique(choir_id, user_id) exists on choir_members',
       exists (select 1 from pg_constraint where conrelid = 'public.choir_members'::regclass and contype = 'u'
               and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = conrelid and a.attnum = any(conkey)) = array['choir_id','user_id'])
union all
select 'SATB check constraint exists on choir_members.section',
       exists (select 1 from pg_constraint where conrelid = 'public.choir_members'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%Soprano%')
union all
select 'auth.users has email and email_confirmed_at',
       (select count(*) = 2 from information_schema.columns where table_schema='auth' and table_name='users' and column_name in ('email','email_confirmed_at'))
union all
select 'gen_random_uuid() and sha256() are available',
       (select count(*) >= 2 from pg_proc where proname in ('gen_random_uuid','sha256'))
union all
select 'choir_members has no extra NOT NULL columns without a default that the RPC does not set',
       not exists (select 1 from information_schema.columns where table_schema='public' and table_name='choir_members'
                   and is_nullable = 'NO' and column_default is null and column_name not in ('choir_id','user_id','section','voice_type','confidence_score'));

-- 2. RLS state ------------------------------------------------------------------------------
select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced, pg_get_userbyid(c.relowner) as owner
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1;

-- 3. Policies (names are NOT assumed by the migration; it drops every policy on the choir tables) ---
select tablename, policyname, cmd, roles, qual as using_expr, with_check from pg_policies where schemaname = 'public' order by tablename, policyname;

-- 4. Table-level grants to anon / authenticated / PUBLIC ------------------------------------------
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon','authenticated','PUBLIC')
group by 1, 2 order by 1, 2;

-- 5. Column-level grants (anything here survives a table-level revoke) ----------------------------
select table_name, grantee, column_name, privilege_type from information_schema.column_privileges
where table_schema = 'public' and grantee in ('anon','authenticated','PUBLIC') and table_name in ('profiles','voice_assessments','practice_sessions','choir_groups','choir_members')
  and grantee <> (select rolname from pg_roles where oid = (select relowner from pg_class where oid = 'public.profiles'::regclass))
order by 1, 2, 3, 4 limit 400;

-- 6. Default privileges (what new tables/functions get automatically) -----------------------------
select pg_get_userbyid(defaclrole) as for_role, defaclnamespace::regnamespace as in_schema, defaclobjtype as object_type, defaclacl as acl from pg_default_acl order by 1, 2, 3;

-- 7. Functions in public and who can execute them -------------------------------------------------
select p.oid::regprocedure as function, pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer, p.proconfig as config,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute
from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1;

-- 8. Triggers on the application tables (a signup trigger may create profiles) ----------------------
select event_object_table as table_name, trigger_name, action_timing, event_manipulation, action_statement
from information_schema.triggers where event_object_schema in ('public','auth') order by 1, 2;

-- 9. Existing choir data that the migration keeps but hides (self-asserted voice data) ---------------
select count(*) as memberships, count(*) filter (where voice_type is not null) as with_self_asserted_voice from public.choir_members;
