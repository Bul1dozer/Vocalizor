# Vocalizor: Supabase security model

Migration: `supabase/migrations/20261017120000_security_hardening.sql`
Rollback: `supabase/rollback/20261017120000_security_hardening_down.sql`

> **Status: tested locally, NOT yet applied to or verified against your live project.**
> Everything below marked "verified" was run against a real local PostgreSQL 16 database built from a
> *reconstruction* of your baseline (the facts you gave me plus the application code). Column types and
> policy names on the live project may differ in detail. Run `supabase/queries/verify_live_baseline.sql`
> first (see "Verify the baseline").

## 1. What changed and why

| Problem in the baseline | Fix |
|---|---|
| `anon` held ALL privileges (SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER) on all five tables. RLS hid rows from anon, but `TRUNCATE` is not subject to RLS. | All `anon` and `PUBLIC` table privileges removed. Future tables/functions no longer auto-grant to `anon`/`authenticated`/`PUBLIC`. |
| `authenticated` held ALL privileges. | Reduced to the exact matrix in section 3 (column-level where needed). |
| Any signed-in user could read every choir and every membership row in the system. | Choirs are visible to their admin and members only. Memberships: own row, or all rows of a choir you administer. |
| Any signed-in user could insert themselves into any choir by supplying its id, with a self-declared voice type and "confidence" (baseline test: `confidence_score = 100` was stored as typed). | No client INSERT on `choir_members`. Membership is created only by `accept_choir_invitation`. |
| A member could `UPDATE` their own row freely, including `choir_id`, `section`, `voice_type`, `confidence_score`. | Only `section` is updatable, and only by the choir admin. |
| Choir admin could change `admin_user_id` (column was writable). | `admin_user_id` is immutable from the client. |
| The UI joined `profiles(email)` into the member list and used a random UUID as `user_id`. | Roster comes from `get_choir_roster` (display names only). The insecure client functions were deleted. |

### Invitation workflow (new)

1. Admin calls `create_choir_invitation(choir, email, section)`. The server checks the caller administers the
   choir, normalises the address, caps pending invitations at 200 per choir, refuses a second live invitation for
   the same address, and returns a random 244-bit token **once**. Only its SHA-256 is stored.
2. The admin sends the link `https://<app>/choir/join#token=...` (the token is in the URL fragment, so it is not
   sent to servers or written to access logs; the page removes it from the address bar after reading it).
3. The recipient signs in and opens it. `preview` / `accept` / `decline` succeed only if **all** hold:
   the token matches a `pending` invitation, it is not expired, and the signed-in account's **confirmed**
   email (read from `auth.users`, not from the client-controlled JWT) equals the invited address.
   Every failure returns the same message (`invitation_invalid`), so nothing is revealed about which check failed.
4. `accept` locks the invitation row, inserts the membership with `auth.uid()` (never a client-supplied id),
   and marks the invitation `accepted` (single use). If the user is already a member, the existing row is kept and the
   invitation is still consumed. `unique (choir_id, user_id)` remains the last line of defence.

## 2. Decisions made explicitly (change them if you disagree)

| Question | Decision |
|---|---|
| May a member leave a choir? | **Yes**, by deleting their own membership. |
| May a member change their own section? | **No.** Sections are assigned by the admin. |
| May an admin add any account directly? | **No.** Only by invitation to the recipient's confirmed email. |
| May an admin transfer the choir? | **No** (column immutable). A consent-based transfer RPC can be added later. |
| Is there public choir discovery? | **No.** Joining is by invitation only. |
| Who sees a member's voice type / score? | Only the **choir admin** and the member themself, and only if the member **opted in** (checkbox on accept, changeable any time). Other singers never see it. |
| Where does the stored voice type / score come from? | Copied by the server from the member's **own latest assessment**. Clients can no longer write it. It is a *heuristic match score*, not a probability, and the UI says so. Legacy self-typed values stay in storage but are flagged "not shared" and never displayed. |
| Can anyone see other users' emails? | **No.** `profiles` stays owner-only; the roster returns display names. The admin knows an invitee's address only because the admin typed it. |
| `voice_assessments` / `practice_sessions` | Owner policies **unchanged**. UPDATE and DELETE **grants** removed (the app never uses them; records are append-only, which also keeps offline-sync retries safe). Re-grant if you add edit/delete features. |
| `FORCE ROW LEVEL SECURITY` | **Not enabled.** It only affects the table owner (`postgres`), and the SECURITY DEFINER functions here run as that owner, so forcing RLS would block them unless the owner has `BYPASSRLS`. Owner access is not reachable by clients. |
| Email delivery of invitations | **Not implemented.** The admin copies a link. Sending mail needs a trusted server (an Edge Function with a service key stored as a *function secret*, never a `VITE_*` variable). |

## 3. Access matrix

`own` = row where `user_id`/`id = auth.uid()`. Enforcement is in the database (grants + RLS + SECURITY DEFINER), never in the UI.
Cells show the intended result; every one is covered by a test (section 5).

### Tables

| Table | anon | authenticated (ordinary) | choir admin | choir member | service_role |
|---|---|---|---|---|---|
| **profiles** | none | SELECT own · INSERT own (`id,email,display_name,avatar_url`) · UPDATE own (`display_name,avatar_url,updated_at`) · no DELETE · other users' rows: none | same as ordinary | same as ordinary | bypasses RLS (server only) |
| **voice_assessments** | none | SELECT own · INSERT own · no UPDATE/DELETE · others: none | no extra access | no extra access | bypass |
| **practice_sessions** | none | SELECT own · INSERT own · no UPDATE/DELETE · others: none | no extra access | no extra access | bypass |
| **choir_groups** | none | INSERT only with `admin_user_id = self` (`name,admin_user_id`) · cannot see other choirs | SELECT own choir · UPDATE `name` · DELETE (cascades) · cannot change `admin_user_id` | SELECT own choir only · no write | bypass |
| **choir_members** | none | **no INSERT** · nothing visible unless a member/admin | SELECT all rows of own choir · UPDATE `section` only · DELETE any member of own choir · **no INSERT** | SELECT own row only · DELETE own row (leave) · no UPDATE · **no INSERT** | bypass |
| **choir_invitations** | none | nothing visible | SELECT own choir's invitations (all columns **except** `token_hash`) · no direct writes | nothing visible | bypass |

### Functions (all `SECURITY DEFINER`, `search_path = ''`, EXECUTE revoked from PUBLIC and anon)

| Function | Who may call it successfully | Denied |
|---|---|---|
| `create_choir_invitation(choir, email, section, days=7)` | admin of that choir | everyone else (`not_authorized`), anon |
| `revoke_choir_invitation(id)` | admin of that invitation's choir | everyone else; unknown id gives the same error |
| `preview_choir_invitation(token)` | account whose **confirmed** email equals the invited address | all others (`invitation_invalid`) |
| `accept_choir_invitation(token, share)` | same as preview | same; replay of a used token; expired/revoked/declined |
| `decline_choir_invitation(token)` | same as preview | same |
| `get_choir_roster(choir)` | admin or member of that choir (names, sections; voice summary only to admin/self and only if opted in; never email) | everyone else |
| `set_my_choir_sharing(choir, share)` | a member of that choir, for themself only | non-members |
| `is_choir_admin(choir)`, `is_choir_member(choir)` | any signed-in user, but they only report about the caller | anon |
| `private.caller_invitation(...)` | internal only (no schema USAGE for clients) | all clients |

## 4. Deploy and roll back

**Never run this against production first.** Use a staging project (or a Supabase branch) restored from a recent backup.

### Verify the baseline
1. In the Supabase SQL editor run `supabase/queries/verify_live_baseline.sql` **one numbered section at a time** (the editor shows only the last statement's result when several run together). Save every result. The file is read-only: nine `SELECT`/`WITH` statements, verified in a read-only session.
2. Section 1 must have **no `false` rows**. If one is false (for example a column has a different name or `confidence_score` is not numeric), stop and tell me; the migration or roster function needs adjusting.

### Apply
1. Take a backup (dashboard backup or `pg_dump`).
2. Apply the migration with `supabase link` + `supabase db push`, or paste the file into the SQL editor. It runs in one transaction and is safe to re-run.
3. Re-run `verify_live_baseline.sql` and compare grants/policies with the saved "before" output.
4. Run `SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/verify-live-rls.mjs` (anon key only, no writes that can succeed). Optionally add `TEST_USER_JWT` from a throwaway account.
5. **Smoke-test in staging** with two real accounts: create a choir, invite the second account, accept, check the roster, remove, leave. This confirms two things I could not test locally: that `postgres` may read `auth.users` inside the definer function, and that PostgREST exposes the RPCs.
6. Deploy the new frontend immediately after the migration. Between the two, the old choir screens will not work (the old "Add Singer" never worked anyway). Profiles, assessments and practice sessions are unaffected.

### Roll back
1. Redeploy the previous frontend.
2. Run `supabase/rollback/20261017120000_security_hardening_down.sql`. It restores the previous (weaker) choir policies and `authenticated` grants, drops the new functions and `choir_invitations` (**pending invitations are lost**; memberships are kept), and deliberately does **not** restore `anon` grants.
3. Prefer fixing forward. Compare against the saved "before" output; policy *names* on the live database were not known, so the rollback recreates the policies you described, not byte-identical ones.

## 5. Evidence: what was run, and what was not

### Run locally (real PostgreSQL 16.15 + pgTAP; `npm run test:db`)
Command: `scripts/test-db.sh --all`. Each mode builds a throwaway database, which is dropped afterwards. The script refuses to run against a non-local server or one that already has `anon`/`authenticated`/`service_role`/`authenticator` roles (override only for disposable servers: `VOCALIZOR_TEST_RESET_ROLES=1`, `VOCALIZOR_TEST_ALLOW_REMOTE=1`).

| Mode | Result | What it proves |
|---|---|---|
| `--baseline` | 10 passed | The listed weaknesses really exist in the old schema (a passing test = a confirmed hole). |
| `--upgrade` | 11 passed | Seeded under the old schema, then migrated: no rows lost, legacy values retained but hidden, owner isolation intact. |
| `--rollback` | 7 passed | Migrate then roll back leaves a working schema; new objects are gone; anon stays revoked. |
| hardened | **321 passed, 0 failed** | Migration applies twice (idempotent); grants, default privileges, RLS, helpers, anon, owner tables, choir reads, choir writes, full invitation lifecycle. |

Covered: anonymous / ordinary authenticated / choir admin / choir member / other-choir admin, each with allowed **and** denied
SELECT, INSERT, UPDATE, DELETE; membership spoofing; self-enrollment into unrelated choirs; cross-choir reads; duplicate membership;
protected-column updates (`choir_id`, `user_id`, `voice_type`, `confidence_score`, `share_voice_summary`, `section`, `admin_user_id`, `id`);
wrong recipient; unconfirmed email; forged JWT email; expired, revoked, declined, replayed and already-used tokens; duplicate and
case-variant invitations; invitation cap; token never stored; `token_hash` unreadable; every SECURITY DEFINER function's
`search_path` and exposure; default privileges on newly created objects.

**Mutation check:** I weakened the migration ten ways (e.g. removed the recipient check, the email-confirmed check, the expiry
check, the single-use check; granted client INSERT; opened the member read policy; exposed `token_hash`; granted anon; allowed
member edits of `voice_type`; leaked voice summaries to members). Nine were caught immediately. One (the roster leaking
summaries to members) was **not**, which exposed a vacuous test (the only other member had not opted in). I fixed the test and
the mutation is now caught. The rollback test also found a bug in my own rollback script (helper functions not dropped), now fixed.

### Application tests (`npm test`): 143 passed in 16 files
Mocked Supabase: the API wrappers, error mapping, token-in-fragment, "no client function inserts memberships",
`ChoirMode` (admin vs member UI, one-time link) and `JoinChoir` (accept without sharing by default, decline, invalid token).
`tsc -b` clean, `eslint` clean (0 errors, 0 warnings), production build OK, `npm audit` 0 vulnerabilities.

### NOT verified (be clear about this)
- **Nothing was run against your live Supabase project or its API.** I have no credentials, and no migration was applied anywhere but throwaway local databases.
- The local baseline is a **reconstruction**. Live column types, constraint names, policy names, triggers (e.g. a signup trigger that creates `profiles`) and any extra functions may differ. `verify_live_baseline.sql` exists to close that gap.
- Local tests use a **stub of Supabase** (roles `anon`/`authenticated`/`service_role`, `auth.uid()`, `auth.users`). They do not exercise PostgREST, GoTrue, Realtime or Storage.
- Whether the migration role on Supabase can alter default privileges for `supabase_admin` (the migration tolerates failure there and prints a notice).
- `scripts/verify-live-rls.mjs` was syntax-checked only; it has never been run against a real project.
- No end-to-end browser test of the invitation flow was run.

## 6. Residual risks and follow-ups

- **A leaked invitation link is a bearer token for that one address:** it still requires signing in as the account with that confirmed email, expires in 7 days, and works once. Treat it like a password-reset link.
- Invitations must go to the exact address the singer signs up with (case-insensitive). `name+tag@` and dotted Gmail variants are different addresses.
- **Email-confirmation must be enabled in Supabase Auth.** If sign-ups can use unconfirmed addresses, accept will (correctly) refuse them.
- No rate limit on failed `accept` attempts beyond the 244-bit token space; add one at the API gateway if you want defence in depth.
- Invitation delivery by email, admin transfer with consent, multi-admin roles, and choir deletion confirmation are not built.
- `choir_members.voice_type`/`confidence_score` column names were kept for compatibility; they now hold an opt-in snapshot, documented by column comments.
- Deleting a user cascades through `profiles` to memberships and invitations (existing foreign keys, unchanged).
- Re-run `scripts/test-db.sh --all` in CI against any future migration touching these tables.
