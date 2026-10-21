-- Migration applied, then rolled back. The old application behaviour must work again; new objects must be gone.
set search_path = extensions, public, tests;
begin;
select no_plan();
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_choir_invitation','accept_choir_invitation','get_choir_roster','is_choir_admin','is_choir_member','set_my_choir_sharing')), 0, 'new functions removed');
select is(to_regnamespace('private') is null, true, 'private schema removed');
select is(to_regclass('public.choir_invitations') is null, true, 'invitations table removed');
select is((select count(*)::int from pg_policies where tablename = 'choir_members'), 4, 'the four previous choir_members policies are back');
select is(has_table_privilege('anon', 'public.profiles', 'SELECT'), false, 'anon grants are intentionally NOT restored');
select tests.seed();
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select lives_ok($$insert into public.choir_members (choir_id, user_id, section, voice_type, confidence_score) values ('00000000-0000-0000-0000-0000000000b1', auth.uid(), 'Bass', 'Bass', 50)$$, 'previous behaviour restored: client INSERT works again (this is the weakness being rolled back to)');
select is((select count(*)::int from public.voice_assessments), 1, 'owner policies unaffected by rollback');
select * from finish();
rollback;
