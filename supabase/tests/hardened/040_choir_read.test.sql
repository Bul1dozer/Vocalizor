set search_path = extensions, public, tests;
begin;
select no_plan();
select tests.seed();

-- alice: admin of Alpha (not a member).
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select array_agg(name order by name) from public.choir_groups), array['Alpha'], 'admin sees her own choir only');
select is((select count(*)::int from public.choir_members), 2, 'admin sees the membership rows of her choir (bob, gina)');
select is((select count(*)::int from public.choir_members where choir_id = '00000000-0000-0000-0000-0000000000b1'), 0, 'admin cannot see another choir''s memberships');

-- bob: member of Alpha.
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is((select array_agg(name order by name) from public.choir_groups), array['Alpha'], 'member sees his choir (and no other)');
select is((select count(*)::int from public.choir_members), 1, 'member sees only his own membership row, not gina''s');
select is((select user_id from public.choir_members), '00000000-0000-0000-0000-00000000000b'::uuid, 'and it is his');
select is((select count(*)::int from public.choir_invitations), 0, 'member cannot list invitations');

-- erin: ordinary user with no choir.
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select is((select count(*)::int from public.choir_groups), 0, 'unrelated user cannot list choirs');
select is((select count(*)::int from public.choir_members), 0, 'unrelated user cannot read any membership');
select is((select count(*)::int from public.choir_invitations), 0, 'unrelated user cannot read invitations');
select is((select count(*)::int from public.profiles where id <> auth.uid()), 0, 'unrelated user cannot read other profiles');
select throws_ok($$select * from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')$$, '42501', 'not_authorized', 'unrelated user cannot read a roster');

-- carol: member of Beta cannot read Alpha.
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select is((select array_agg(name) from public.choir_groups), array['Beta'], 'cross-choir: carol sees Beta only');
select is((select count(*)::int from public.choir_members where choir_id = '00000000-0000-0000-0000-0000000000a1'), 0, 'cross-choir: carol cannot read Alpha memberships');
select throws_ok($$select * from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')$$, '42501', 'not_authorized', 'cross-choir: carol cannot read Alpha roster');

-- dave: admin of Beta cannot read Alpha's roster either.
select tests.as_user('00000000-0000-0000-0000-00000000000d');
select throws_ok($$select * from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')$$, '42501', 'not_authorized', 'another choir''s admin cannot read Alpha roster');

-- Roster: display names only, never emails; voice summary only for admin/self and only if opted in.
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')), 2, 'admin roster: two singers');
select is((select string_agg(display_name, ',' order by display_name) from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')), 'Bob,Gina', 'roster carries display names');
select is((select count(*)::int from pg_attribute where attrelid = (select p.oid from pg_proc p where p.proname='get_choir_roster') and attname = 'email'), 0, 'roster has no email column');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), null, 'admin: gina''s stale self-asserted voice_type is hidden because she has not opted in');
select is((select confidence_score from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), null, 'admin: gina''s stale score is hidden too');

select tests.as_owner();
update public.choir_members set share_voice_summary = true where user_id = '00000000-0000-0000-0000-00000000000b';
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Bob'), 'Tenor', 'admin sees bob''s summary once he opted in');

select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')), 2, 'member roster: sees the other singers');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Bob'), 'Tenor', 'member sees his own summary');
select is((select count(*)::int from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where not is_you and voice_type is not null), 0, 'member does NOT see other members'' voice summaries');

-- Make the previous check meaningful: gina now ALSO opts in. Members must still not see her summary, the admin must.
select tests.as_owner();
update public.choir_members set share_voice_summary = true where user_id = '00000000-0000-0000-0000-000000000010';
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), null, 'member cannot see gina''s summary even though gina opted in');
select is((select confidence_score from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), null, '...nor her score');
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Gina'), 'Soprano', 'the admin sees gina''s summary once she opted in');

select * from finish();
rollback;
