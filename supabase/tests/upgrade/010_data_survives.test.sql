-- The database was seeded under the OLD schema and policies, then migrated. Nothing may be lost.
set search_path = extensions, public, tests;
begin;
select no_plan();
select is((select count(*)::int from public.profiles), 7, 'profiles preserved');
select is((select count(*)::int from public.voice_assessments), 2, 'assessments preserved');
select is((select count(*)::int from public.practice_sessions), 1, 'practice sessions preserved');
select is((select count(*)::int from public.choir_groups), 2, 'choirs preserved');
select is((select count(*)::int from public.choir_members), 3, 'memberships preserved');
select is((select voice_type || '/' || confidence_score::text from public.choir_members where user_id = '00000000-0000-0000-0000-000000000010'), 'Soprano/99', 'legacy self-asserted values are kept in storage (not deleted)...');
select is((select share_voice_summary from public.choir_members where user_id = '00000000-0000-0000-0000-000000000010'), false, '...but flagged as not shared, so they are never displayed');
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), null, 'legacy values stay hidden from the admin');
select is((select count(*)::int from public.voice_assessments), 0, 'owner policies still isolate assessments after the upgrade');
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from public.voice_assessments), 1, 'bob still reads his own assessment');
select is((select count(*)::int from public.choir_members), 1, 'and only his own membership');
select * from finish();
rollback;
