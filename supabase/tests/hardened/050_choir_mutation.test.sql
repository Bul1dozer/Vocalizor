set search_path = extensions, public, tests;
begin;
select no_plan();
select tests.seed();

-- ---- INSERT: no client may create a membership, whatever ids they supply ----
select tests.as_user('00000000-0000-0000-0000-00000000000e'); -- erin, unrelated
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000a1', auth.uid(), 'Tenor')$$, '42501', null, 'self-enrollment into an unrelated choir is denied');
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000b1', auth.uid(), 'Bass')$$, '42501', null, 'self-enrollment is denied for every choir id');
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000b', 'Tenor')$$, '42501', null, 'spoofing another user''s id is denied');
select throws_ok($$insert into public.choir_members (choir_id, user_id, section, voice_type, confidence_score) values ('00000000-0000-0000-0000-0000000000a1', auth.uid(), 'Tenor', 'Tenor', 100)$$, '42501', null, 'self-declared voice type / confidence cannot be inserted');

select tests.as_user('00000000-0000-0000-0000-00000000000a'); -- alice, ADMIN of Alpha
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000e', 'Tenor')$$, '42501', null, 'even the admin cannot add an arbitrary account directly (invitation required)');
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000a1', auth.uid(), 'Bass')$$, '42501', null, 'admin cannot insert a membership for herself either');

-- ---- UPDATE on choir_members: only an admin may change a section; nothing else is ever changeable ----
select tests.as_user('00000000-0000-0000-0000-00000000000b'); -- bob, member of Alpha
select throws_ok($$update public.choir_members set choir_id = '00000000-0000-0000-0000-0000000000b1' where user_id = auth.uid()$$, '42501', null, 'member cannot move himself to another choir');
select throws_ok($$update public.choir_members set user_id = '00000000-0000-0000-0000-00000000000e' where user_id = auth.uid()$$, '42501', null, 'member cannot reassign user_id');
select throws_ok($$update public.choir_members set voice_type = 'Bass' where user_id = auth.uid()$$, '42501', null, 'member cannot edit voice_type');
select throws_ok($$update public.choir_members set confidence_score = 100 where user_id = auth.uid()$$, '42501', null, 'member cannot edit confidence_score');
select throws_ok($$update public.choir_members set share_voice_summary = true where user_id = auth.uid()$$, '42501', null, 'member cannot flip the share flag directly (RPC only)');
select throws_ok($$update public.choir_members set id = gen_random_uuid() where user_id = auth.uid()$$, '42501', null, 'member cannot change the row id');
select is(tests.affected($$update public.choir_members set section = 'Bass' where user_id = auth.uid()$$), 0, 'member cannot change his own section (admin decision): 0 rows');
select is(tests.affected($$update public.choir_members set section = 'Bass' where user_id = '00000000-0000-0000-0000-000000000010'$$), 0, 'member cannot change another member''s section');

select tests.as_user('00000000-0000-0000-0000-00000000000d'); -- dave, admin of the OTHER choir
select is(tests.affected($$update public.choir_members set section = 'Bass' where choir_id = '00000000-0000-0000-0000-0000000000a1'$$), 0, 'another choir''s admin cannot change Alpha sections');

select tests.as_user('00000000-0000-0000-0000-00000000000a'); -- alice, admin
select is(tests.affected($$update public.choir_members set section = 'Alto' where user_id = '00000000-0000-0000-0000-00000000000b'$$), 1, 'admin can change a member''s section');
select is((select section from public.choir_members where user_id = '00000000-0000-0000-0000-00000000000b'), 'Alto', 'and it took effect');
select throws_ok($$update public.choir_members set section = 'Tenor2' where user_id = '00000000-0000-0000-0000-00000000000b'$$, '23514', null, 'the SATB check constraint still applies');
select throws_ok($$update public.choir_members set choir_id = '00000000-0000-0000-0000-0000000000b1' where user_id = '00000000-0000-0000-0000-00000000000b'$$, '42501', null, 'admin cannot move a member into another choir');
select throws_ok($$update public.choir_members set user_id = '00000000-0000-0000-0000-00000000000e' where user_id = '00000000-0000-0000-0000-00000000000b'$$, '42501', null, 'admin cannot reassign a membership to another account');
select throws_ok($$update public.choir_members set voice_type = 'Bass', confidence_score = 100$$, '42501', null, 'admin cannot write voice data either');

-- ---- DELETE: leave / remove ----
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is(tests.affected($$delete from public.choir_members where user_id = '00000000-0000-0000-0000-000000000010'$$), 0, 'member cannot remove another member');
select is(tests.affected($$delete from public.choir_members where user_id = auth.uid()$$), 1, 'member can leave his choir');
select tests.as_user('00000000-0000-0000-0000-00000000000d');
select is(tests.affected($$delete from public.choir_members where choir_id = '00000000-0000-0000-0000-0000000000a1'$$), 0, 'another choir''s admin cannot remove Alpha members');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select is(tests.affected($$delete from public.choir_members$$), 0, 'unrelated user deletes nothing');
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is(tests.affected($$delete from public.choir_members where user_id = '00000000-0000-0000-0000-000000000010'$$), 1, 'admin can remove a member of her choir');

-- ---- choir_groups ----
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select lives_ok($$insert into public.choir_groups (name, admin_user_id) values ('Erin''s choir', auth.uid())$$, 'a user can create a choir they administer');
select throws_ok($$insert into public.choir_groups (name, admin_user_id) values ('Hostile', '00000000-0000-0000-0000-00000000000a')$$, '42501', null, 'cannot create a choir administered by someone else');
select throws_ok($$insert into public.choir_groups (id, name, admin_user_id) values (gen_random_uuid(), 'x', auth.uid())$$, '42501', null, 'cannot choose the choir id');
select throws_ok($$update public.choir_groups set admin_user_id = '00000000-0000-0000-0000-00000000000a' where admin_user_id = auth.uid()$$, '42501', null, 'admin cannot hand the choir to another account (no consent)');
select is(tests.affected($$update public.choir_groups set name = 'Renamed' where admin_user_id = auth.uid()$$), 1, 'admin can rename her choir');
select is(tests.affected($$update public.choir_groups set name = 'Hijack' where id = '00000000-0000-0000-0000-0000000000a1'$$), 0, 'non-admin cannot rename a choir');
select is(tests.affected($$delete from public.choir_groups where id = '00000000-0000-0000-0000-0000000000a1'$$), 0, 'non-admin cannot delete a choir');
select tests.as_user('00000000-0000-0000-0000-00000000000b');
select is(tests.affected($$update public.choir_groups set name = 'Hijack'$$), 0, 'member cannot rename the choir');
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select is(tests.affected($$delete from public.choir_groups where id = '00000000-0000-0000-0000-0000000000a1'$$), 1, 'admin can delete her own choir');
select tests.as_owner();
select is((select count(*)::int from public.choir_members where choir_id = '00000000-0000-0000-0000-0000000000a1'), 0, 'deleting a choir cascades to its memberships');

-- ---- Integrity: duplicate memberships are impossible even for a trusted writer ----
select throws_ok($$insert into public.choir_members (choir_id, user_id, section) values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000c', 'Alto')$$, '23505', null, 'unique(choir_id, user_id) still prevents duplicate membership');

select * from finish();
rollback;
