#!/usr/bin/env node
// Post-deployment smoke test against your LIVE Supabase project using ONLY the public anon key.
// It performs reads and attempts that must be refused; it cannot create or change data when the
// hardening is in place. It never needs (and must never be given) a service-role key.
//
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_ANON_KEY=... node scripts/verify-live-rls.mjs
//   Optional, to also check signed-in behaviour with a THROWAWAY test account's access token:
//   TEST_USER_JWT=... node scripts/verify-live-rls.mjs
//
// Exit code 0 only if every expectation held. Deleting nothing, inserting nothing that can succeed.
const url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY, jwt = process.env.TEST_USER_JWT;
if (!url || !anon) { console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY'); process.exit(2); }
if (/service_role/i.test(anon) || (anon.split('.')[1] && Buffer.from(anon.split('.')[1], 'base64').toString().includes('service_role'))) {
  console.error('Refusing to run: that looks like a service-role key.'); process.exit(2);
}
const TABLES = ['profiles', 'voice_assessments', 'practice_sessions', 'choir_groups', 'choir_members', 'choir_invitations'];
const RPCS = ['create_choir_invitation', 'revoke_choir_invitation', 'preview_choir_invitation', 'accept_choir_invitation', 'decline_choir_invitation', 'get_choir_roster', 'set_my_choir_sharing', 'is_choir_admin', 'is_choir_member'];
const FAKE = '00000000-0000-4000-8000-000000000000';
let failures = 0;

async function req(path, { method = 'GET', token = anon, body } = {}) {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method, headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}
function expect(name, cond, detail) { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`); if (!cond) failures++; }
const denied = (r) => r.status === 401 || r.status === 403 || r.json?.code === '42501';

for (const t of TABLES) {
  const r = await req(`${t}?select=*&limit=1`);
  expect(`anon cannot read ${t}`, denied(r) || (r.status === 404), `status ${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`);
}
{ // A request that would be a self-enrollment if grants were still open. Random ids: harmless either way.
  const r = await req('choir_members', { method: 'POST', body: { choir_id: FAKE, user_id: FAKE, section: 'Tenor' } });
  expect('anon cannot insert into choir_members', denied(r), `status ${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`);
}
for (const f of RPCS) {
  const r = await req(`rpc/${f}`, { method: 'POST', body: {} });
  // 404 = function not exposed; 401/403/42501 = refused. A 400 about missing arguments would mean it ran.
  expect(`anon cannot call rpc/${f}`, denied(r) || r.status === 404, `status ${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`);
}
if (jwt) {
  const mine = await req('choir_members?select=user_id', { token: jwt });
  const sub = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64').toString()).sub;
  expect('signed-in user sees only their own membership rows', mine.status === 200 && mine.json.every((r) => r.user_id === sub), `status ${mine.status}`);
  const direct = await req('choir_members', { method: 'POST', token: jwt, body: { choir_id: FAKE, user_id: sub, section: 'Tenor' } });
  expect('signed-in user cannot insert a membership directly', denied(direct), `status ${direct.status} ${JSON.stringify(direct.json)?.slice(0, 120)}`);
  const inv = await req('choir_invitations?select=token_hash&limit=1', { token: jwt });
  expect('token_hash is unreadable', inv.status !== 200, `status ${inv.status}`);
  const emails = await req('profiles?select=email', { token: jwt });
  expect('signed-in user sees no other profile', emails.status === 200 && emails.json.length <= 1, `rows ${emails.json?.length}`);
  const roster = await req('rpc/get_choir_roster', { method: 'POST', token: jwt, body: { p_choir_id: FAKE } });
  expect('roster of a choir you do not belong to is refused', roster.status >= 400, `status ${roster.status}`);
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll live checks passed');
process.exit(failures ? 1 : 0);
