-- profiles / voice_assessments / practice_sessions: the owner policies are preserved; grants narrowed.
set search_path = extensions, public, tests;
begin;
select no_plan();
select tests.seed();

-- bob (owner)
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from public.profiles), 1, 'profiles: bob sees only his own row (no other emails)');
select is((select email from public.profiles), 'bob@example.test', 'profiles: it is his row');
select is(tests.affected($$update public.profiles set display_name = 'Robert' where id = auth.uid()$$), 1, 'profiles: bob can update his display_name');
select throws_ok($$update public.profiles set email = 'x@example.test' where id = auth.uid()$$, '42501', null, 'profiles: bob cannot change his email column');
select throws_ok($$update public.profiles set id = gen_random_uuid() where id = auth.uid()$$, '42501', null, 'profiles: bob cannot change his id');
select is(tests.affected($$update public.profiles set display_name = 'Hacked' where id = '00000000-0000-0000-0000-00000000000a'$$), 0, 'profiles: bob cannot update alice');
select throws_ok($$delete from public.profiles where id = auth.uid()$$, '42501', null, 'profiles: no client DELETE');
select throws_ok($$insert into public.profiles (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'ghost@example.test')$$, '42501', null, 'profiles: bob cannot create a profile for another id');

select is((select count(*)::int from public.voice_assessments), 1, 'assessments: bob sees only his own');
select lives_ok($$insert into public.voice_assessments (user_id, primary_voice_type, confidence_score) values (auth.uid(), 'Tenor', 70)$$, 'assessments: bob can insert his own');
select throws_ok($$insert into public.voice_assessments (user_id, primary_voice_type) values ('00000000-0000-0000-0000-00000000000a', 'Bass')$$, '42501', null, 'assessments: bob cannot insert for alice');
select throws_ok($$update public.voice_assessments set confidence_score = 100$$, '42501', null, 'assessments: append-only (no UPDATE grant)');
select throws_ok($$delete from public.voice_assessments$$, '42501', null, 'assessments: no client DELETE');

select is((select count(*)::int from public.practice_sessions), 1, 'sessions: bob sees only his own');
select lives_ok($$insert into public.practice_sessions (user_id, exercise_type) values (auth.uid(), 'Arpeggio')$$, 'sessions: bob can insert his own');
select throws_ok($$insert into public.practice_sessions (user_id, exercise_type) values ('00000000-0000-0000-0000-00000000000a', 'Scale')$$, '42501', null, 'sessions: bob cannot insert for alice');
select throws_ok($$update public.practice_sessions set notes_hit = 999$$, '42501', null, 'sessions: append-only');
select throws_ok($$delete from public.practice_sessions$$, '42501', null, 'sessions: no client DELETE');

-- alice (a different user) cannot read bob's private rows, even though the two share no choir.
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.voice_assessments), 0, 'alice cannot read bob''s assessments');
select is((select count(*)::int from public.practice_sessions), 0, 'alice cannot read bob''s sessions');
select is((select count(*)::int from public.profiles where id <> auth.uid()), 0, 'alice cannot read other profiles (even choir members)');

select * from finish();
rollback;
