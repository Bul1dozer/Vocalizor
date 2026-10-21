set search_path = extensions, public, tests;
begin;
select no_plan();
select tests.seed();
select tests.as_anon();

-- Signed-out callers are stopped at the privilege layer (not merely by RLS) for every operation.
select throws_ok(format('select count(*) from %s', t), '42501', null, 'anon cannot SELECT ' || t)
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t;
select throws_ok(format('insert into %s default values', t), '42501', null, 'anon cannot INSERT into ' || t)
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t;
select throws_ok(format('update %s set id = id', t), '42501', null, 'anon cannot UPDATE ' || t)
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t;
select throws_ok(format('delete from %s', t), '42501', null, 'anon cannot DELETE from ' || t)
from unnest(array['public.profiles','public.voice_assessments','public.practice_sessions','public.choir_groups','public.choir_members','public.choir_invitations']) t;
select throws_ok(format('truncate %s', t), '42501', null, 'anon cannot TRUNCATE ' || t)
from unnest(array['public.profiles','public.choir_members']) t;

-- Every RPC and helper is closed to anon.
select throws_ok($$select * from public.create_choir_invitation('00000000-0000-0000-0000-0000000000a1','x@example.test','Tenor')$$, '42501', null, 'anon: create_choir_invitation');
select throws_ok($$select public.revoke_choir_invitation('00000000-0000-0000-0000-0000000000a1')$$, '42501', null, 'anon: revoke_choir_invitation');
select throws_ok($$select * from public.preview_choir_invitation('x')$$, '42501', null, 'anon: preview_choir_invitation');
select throws_ok($$select public.accept_choir_invitation('x', false)$$, '42501', null, 'anon: accept_choir_invitation');
select throws_ok($$select public.decline_choir_invitation('x')$$, '42501', null, 'anon: decline_choir_invitation');
select throws_ok($$select * from public.get_choir_roster('00000000-0000-0000-0000-0000000000a1')$$, '42501', null, 'anon: get_choir_roster');
select throws_ok($$select public.set_my_choir_sharing('00000000-0000-0000-0000-0000000000a1', true)$$, '42501', null, 'anon: set_my_choir_sharing');
select throws_ok($$select public.is_choir_admin('00000000-0000-0000-0000-0000000000a1')$$, '42501', null, 'anon: is_choir_admin');
select throws_ok($$select private.caller_invitation('x')$$, '42501', null, 'anon: internal helper');

select * from finish();
rollback;
