set search_path = extensions, public, tests;
begin;
select no_plan();
select tests.seed();

\set alpha 00000000-0000-0000-0000-0000000000a1
\set beta  00000000-0000-0000-0000-0000000000b1
\set alice '00000000-0000-0000-0000-00000000000a'
\set bob   '00000000-0000-0000-0000-00000000000b'
\set carol '00000000-0000-0000-0000-00000000000c'
\set dave  '00000000-0000-0000-0000-00000000000d'
\set erin  '00000000-0000-0000-0000-00000000000e'
\set frank '00000000-0000-0000-0000-00000000000f'

-- ================= creating invitations =================
select tests.as_user(:'erin');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'x@example.test', 'Tenor')$$, :'alpha'), '42501', 'not_authorized', 'non-admin cannot invite');
select tests.as_user(:'bob');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'x@example.test', 'Tenor')$$, :'alpha'), '42501', 'not_authorized', 'a plain member cannot invite');
select tests.as_user(:'dave');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'x@example.test', 'Tenor')$$, :'alpha'), '42501', 'not_authorized', 'another choir''s admin cannot invite into Alpha');

select tests.as_user(:'alice');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'not-an-email', 'Tenor')$$, :'alpha'), '22023', 'invalid_email', 'malformed email rejected');
select throws_ok(format($$select * from public.create_choir_invitation(%L, null, 'Tenor')$$, :'alpha'), '22023', 'invalid_email', 'null email rejected');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'a@example.test', 'Descant')$$, :'alpha'), '22023', 'invalid_section', 'section outside SATB rejected');

select tests.stash('erin_tok', (select token from public.create_choir_invitation(:'alpha', '  ERIN@Example.TEST ', 'Tenor')));
select tests.stash('erin_inv', (select id::text from public.choir_invitations where email = 'erin@example.test'));
select is(length(tests.stashed('erin_tok')), 64, 'token is 64 hex characters (about 244 random bits)');
select is((select email from public.choir_invitations where id = tests.stashed('erin_inv')::uuid), 'erin@example.test', 'email is trimmed and lower-cased');
select is((select expires_at > now() + interval '6 days 23 hours' and expires_at < now() + interval '7 days 1 hour' from public.choir_invitations where id = tests.stashed('erin_inv')::uuid), true, 'default expiry is 7 days');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'erin@example.test', 'Alto')$$, :'alpha'), 'P0001', 'invitation_already_pending', 'a second live invitation for the same address is refused');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'ERIN@example.test', 'Alto')$$, :'alpha'), 'P0001', 'invitation_already_pending', '...even with different letter case');

-- the raw token is never stored, only its hash
select tests.as_owner();
select is((select count(*)::int from public.choir_invitations where token_hash = sha256(convert_to(tests.stashed('erin_tok'), 'UTF8'))), 1, 'only the SHA-256 hash is stored');
select is((select count(*)::int from public.choir_invitations i where i::text like '%' || tests.stashed('erin_tok') || '%'), 0, 'the raw token appears nowhere in the stored row');

-- who can see invitations
select tests.as_user(:'alice');
select is((select count(*)::int from public.choir_invitations), 1, 'admin can list her invitations');
select lives_ok($$select id, email, status, expires_at from public.choir_invitations$$, 'admin can read the safe columns');
select throws_ok($$select token_hash from public.choir_invitations$$, '42501', null, 'admin cannot read token_hash');
select throws_ok($$select * from public.choir_invitations$$, '42501', null, 'select * is refused because it includes token_hash');
select throws_ok(format($$insert into public.choir_invitations (choir_id, email, section, token_hash, invited_by, expires_at) values (%L, 'a@example.test', 'Tenor', '\x00', auth.uid(), now() + interval '1 day')$$, :'alpha'), '42501', null, 'no direct invitation INSERT, even for the admin');
select throws_ok($$update public.choir_invitations set expires_at = now() + interval '1 year'$$, '42501', null, 'no direct invitation UPDATE (cannot extend expiry)');
select throws_ok($$delete from public.choir_invitations$$, '42501', null, 'no direct invitation DELETE');
select tests.as_user(:'erin');
select is((select count(*)::int from public.choir_invitations), 0, 'the invitee cannot list invitations either (RPC only)');
select tests.as_user(:'bob');
select is((select count(*)::int from public.choir_invitations), 0, 'a member cannot list invitations');

-- ================= wrong people / bad tokens =================
select tests.as_user(:'bob'); -- wrong recipient
select throws_ok(format($$select * from public.preview_choir_invitation(%L)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'wrong recipient: preview refused');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'wrong recipient: accept refused');
select throws_ok(format($$select public.decline_choir_invitation(%L)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'wrong recipient: decline refused');
select tests.as_user(:'erin');
select throws_ok($$select public.accept_choir_invitation('abc', false)$$, 'P0001', 'invitation_invalid', 'short token refused');
select throws_ok($$select public.accept_choir_invitation(repeat('a', 64), false)$$, 'P0001', 'invitation_invalid', 'unknown token refused (same message as every other failure)');
select throws_ok($$select public.accept_choir_invitation(null, false)$$, 'P0001', 'invitation_invalid', 'null token refused');
select tests.as_owner();
select is((select count(*)::int from public.choir_members where user_id = :'erin'), 0, 'none of the failed attempts created a membership');

-- a JWT for a user that does not exist in auth.users
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'email', 'erin@example.test')::text, true);
select set_config('role', 'authenticated', true);
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'claiming the right email in the JWT without a real confirmed account is not enough');

-- ================= unverified email cannot claim =================
select tests.as_user(:'alice');
select tests.stash('frank_tok', (select token from public.create_choir_invitation(:'alpha', 'frank@example.test', 'Bass')));
select tests.as_user(:'frank');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('frank_tok')), 'P0001', 'invitation_invalid', 'unconfirmed email address cannot accept');
select tests.as_owner();
update auth.users set email_confirmed_at = now() where id = :'frank';
select tests.as_user(:'frank');
select lives_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('frank_tok')), 'after confirming the address, frank can accept');
select tests.as_owner();

-- ================= accept: success, single use, no replay =================
select tests.as_user(:'erin');
select is((select choir_name || '/' || section from public.preview_choir_invitation(tests.stashed('erin_tok'))), 'Alpha/Tenor', 'recipient can preview the choir and section');
select is(public.accept_choir_invitation(tests.stashed('erin_tok'), false), '00000000-0000-0000-0000-0000000000a1'::uuid, 'recipient accepts and gets the choir id');
select tests.as_owner();
select is((select section || '|' || coalesce(voice_type, 'NULL') || '|' || coalesce(confidence_score::text, 'NULL') || '|' || share_voice_summary::text from public.choir_members where user_id = :'erin' and choir_id = '00000000-0000-0000-0000-0000000000a1'), 'Tenor|NULL|NULL|false', 'membership uses the invited section and carries no self-declared voice data');
select is((select status || '/' || (accepted_by = :'erin')::text from public.choir_invitations where id = tests.stashed('erin_inv')::uuid), 'accepted/true', 'invitation is marked accepted by erin');
select tests.as_user(:'erin');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'single use: replaying the token fails');
select throws_ok(format($$select * from public.preview_choir_invitation(%L)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'a used invitation cannot be previewed');
select tests.as_user(:'bob');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('erin_tok')), 'P0001', 'invitation_invalid', 'another user cannot use the consumed token');
select tests.as_owner();
select is((select count(*)::int from public.choir_members where user_id = :'erin'), 1, 'exactly one membership, and only in the invited choir');
select is((select count(*)::int from public.choir_members where user_id = :'erin' and choir_id = '00000000-0000-0000-0000-0000000000b1'), 0, 'cross-choir: the Alpha token never grants Beta access');
select tests.as_user(:'erin');
select is((select count(*)::int from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')), 4, 'the new member can now read the Alpha roster');

-- ================= already a member: no duplicate, invitation still consumed =================
select tests.as_user(:'alice');
select tests.stash('bob_tok', (select token from public.create_choir_invitation(:'alpha', 'bob@example.test', 'Bass')));
select tests.as_user(:'bob');
select lives_ok(format($$select public.accept_choir_invitation(%L, true)$$, tests.stashed('bob_tok')), 'an existing member can accept a redundant invitation');
select tests.as_owner();
select is((select count(*)::int from public.choir_members where user_id = :'bob' and choir_id = '00000000-0000-0000-0000-0000000000a1'), 1, 'duplicate membership prevented');
select is((select section from public.choir_members where user_id = :'bob'), 'Tenor', 'the existing membership is untouched (no section change via invitation)');

-- ================= opt-in voice summary, taken from the member''s own assessment =================
select tests.create_user('00000000-0000-0000-0000-000000000011', 'hank@example.test', 'Hank');
insert into public.voice_assessments (user_id, primary_voice_type, confidence_score, created_at) values
  ('00000000-0000-0000-0000-000000000011', 'Bass', 55, now() - interval '3 days'),
  ('00000000-0000-0000-0000-000000000011', 'Baritone', 72, now());
select tests.as_user(:'alice');
select tests.stash('hank_tok', (select token from public.create_choir_invitation(:'alpha', 'hank@example.test', 'Bass')));
select tests.as_user('00000000-0000-0000-0000-000000000011');
select lives_ok(format($$select public.accept_choir_invitation(%L, true)$$, tests.stashed('hank_tok')), 'hank accepts and opts in to sharing');
select tests.as_owner();
select is((select voice_type || '/' || confidence_score::text from public.choir_members where user_id = '00000000-0000-0000-0000-000000000011'), 'Baritone/72', 'the summary is copied from his LATEST assessment, not typed by the client');
select tests.as_user(:'alice');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Hank'), 'Baritone', 'the admin sees it');
select tests.as_user('00000000-0000-0000-0000-000000000011');
select is(public.set_my_choir_sharing('00000000-0000-0000-0000-0000000000a1', false), true, 'hank can withdraw sharing');
select tests.as_user(:'alice');
select is((select voice_type from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1') where display_name = 'Hank'), null, 'the admin no longer sees it');
select tests.as_owner();
select is((select voice_type is null and confidence_score is null from public.choir_members where user_id = '00000000-0000-0000-0000-000000000011'), true, 'and the stored copy is cleared');
select tests.as_user(:'carol'); -- carol is not a member of Alpha
select throws_ok($$select public.set_my_choir_sharing('00000000-0000-0000-0000-0000000000a1', true)$$, '42501', 'not_authorized', 'a non-member cannot touch sharing for a choir');

-- ================= expiry =================
select tests.as_user(:'alice');
select tests.stash('carol_tok', (select token from public.create_choir_invitation(:'alpha', 'carol@example.test', 'Bass')));
select tests.stash('carol_inv', (select id::text from public.choir_invitations where email = 'carol@example.test'));
select tests.as_owner();
update public.choir_invitations set expires_at = now() - interval '1 hour' where id = tests.stashed('carol_inv')::uuid;
select tests.as_user(:'carol');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('carol_tok')), 'P0001', 'invitation_invalid', 'expired invitation cannot be accepted');
select throws_ok(format($$select * from public.preview_choir_invitation(%L)$$, tests.stashed('carol_tok')), 'P0001', 'invitation_invalid', 'expired invitation cannot be previewed');
select tests.as_user(:'alice');
select lives_ok(format($$select * from public.create_choir_invitation(%L, 'carol@example.test', 'Bass')$$, :'alpha'), 'an expired invitation does not block a fresh one');
select is((select status from public.choir_invitations where id = tests.stashed('carol_inv')::uuid), 'expired', 'the old one is marked expired');

-- ================= revoke =================
select tests.stash('carol_inv2', (select id::text from public.choir_invitations where email = 'carol@example.test' and status = 'pending'));
select tests.as_user(:'bob');
select throws_ok(format($$select public.revoke_choir_invitation(%L)$$, tests.stashed('carol_inv2')), '42501', 'not_authorized', 'a member cannot revoke');
select tests.as_user(:'dave');
select throws_ok(format($$select public.revoke_choir_invitation(%L)$$, tests.stashed('carol_inv2')), '42501', 'not_authorized', 'another choir''s admin cannot revoke');
select throws_ok($$select public.revoke_choir_invitation(gen_random_uuid())$$, '42501', 'not_authorized', 'unknown invitation id gives the same answer');
select tests.as_user(:'alice');
select is(public.revoke_choir_invitation(tests.stashed('carol_inv2')::uuid), true, 'admin revokes a pending invitation');
select is(public.revoke_choir_invitation(tests.stashed('carol_inv2')::uuid), false, 'revoking twice is a no-op');
select tests.as_owner();
select is((select status from public.choir_invitations where id = tests.stashed('carol_inv2')::uuid), 'revoked', 'status is revoked');

-- ================= decline =================
select tests.as_user(:'alice');
select tests.stash('dave_tok', (select token from public.create_choir_invitation(:'alpha', 'dave@example.test', 'Alto')));
select tests.as_user(:'dave');
select is(public.decline_choir_invitation(tests.stashed('dave_tok')), true, 'recipient declines');
select throws_ok(format($$select public.accept_choir_invitation(%L, false)$$, tests.stashed('dave_tok')), 'P0001', 'invitation_invalid', 'a declined invitation cannot be accepted');
select tests.as_owner();
select is((select count(*)::int from public.choir_members where user_id = :'dave' and choir_id = '00000000-0000-0000-0000-0000000000a1'), 0, 'declining created no membership');
select tests.as_user(:'alice');
select lives_ok(format($$select * from public.create_choir_invitation(%L, 'dave@example.test', 'Alto')$$, :'alpha'), 'after a decline the admin may invite again');

-- ================= abuse limit =================
select tests.as_owner();
insert into public.choir_invitations (choir_id, email, section, token_hash, invited_by, expires_at)
select '00000000-0000-0000-0000-0000000000a1', 'bulk' || g || '@example.test', 'Tenor', sha256(convert_to('bulk' || g, 'UTF8')), :'alice', now() + interval '1 day'
from generate_series(1, 200) g;
select tests.as_user(:'alice');
select throws_ok(format($$select * from public.create_choir_invitation(%L, 'one-too-many@example.test', 'Tenor')$$, :'alpha'), 'P0001', 'too_many_pending', 'pending invitations per choir are capped');

select * from finish();
rollback;
