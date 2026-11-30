# Deployment guide

Do every step on a **staging** project first. Nothing in this repository has been run against a real Supabase project or a real device by its authors; the checks below are how you close that gap.

## 1. What you need

| Item | Notes |
|---|---|
| Node 22 and npm 10 | The lockfile was validated with these. |
| A Supabase project | Staging and production should be separate projects. |
| A static host with a SPA fallback | Netlify: `public/_redirects` already contains `/*    /index.html   200`. Any other host needs the equivalent rewrite, or `/choir/join` invitation links will 404. |
| Custom SMTP for Supabase Auth | Sign-up confirmation, password reset and invitations (once emailed) depend on email delivery. Supabase's built-in sender is meant for testing and is rate-limited and restricted; configure your own SMTP before real users arrive (check your dashboard for current limits). |

## 2. Environment variables

| Variable | Where | Value |
|---|---|---|
| `VITE_SUPABASE_URL` | build time, browser | Project URL |
| `VITE_SUPABASE_ANON_KEY` | build time, browser | The **anon** key. Public by design. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, optional `TEST_USER_JWT` | your shell, for `scripts/verify-live-rls.mjs` only | Same URL and anon key; a throwaway test user's token |

**Never** put a service-role key in any `VITE_*` variable, in the repository, or in the frontend. `npm run check:dist` fails the build if a non-anon JWT is found in the bundle, and fails if the bundle was built without the variables above.

## 3. Supabase settings (Dashboard)

1. **Authentication > Providers > Email**: enable **Confirm email**. Invitations require a confirmed address: accepting checks `auth.users.email_confirmed_at`.
2. **Authentication > URL Configuration**: set **Site URL** to your app's origin and add the origin (and any staging origin) to **Redirect URLs**. Sign-up confirmation and password-reset links return there (the app passes `window.location.origin`). If the origin is not allow-listed Supabase silently falls back to the Site URL.
3. **Authentication > Emails**: review the confirmation and reset templates; configure custom SMTP.
4. **Settings > API**: keep the exposed schema as `public` only. The internal `private` schema must not be exposed.
5. Password policy: the app enforces a minimum of 6 characters in the UI; raise the Supabase minimum and the UI constant (`MIN_PASSWORD_LENGTH`) together if you want stricter rules.

## 4. Order of steps

1. Back up the target database.
2. If the database is empty, apply `supabase/migrations/20261016120000_initial_schema.sql`. If using the SQL Editor, run the complete file once.
3. If the database already has tables, do not apply the initial schema migration. Run `supabase/queries/verify_live_baseline.sql` one numbered section at a time; save the output. No `false` in section 1. Resolve any mismatch before continuing.
4. Apply `supabase/migrations/20261017120000_security_hardening.sql` after the initial schema on a fresh database, or after the baseline verification on an existing database. If using the SQL Editor, run the complete file once.
5. Run the live baseline verification after migration; then run `node scripts/verify-live-rls.mjs`.
6. Build with the environment variables set: `npm run build`, then `npm run check:dist` (must print "Build looks shippable").
7. Deploy `dist/` **immediately after** the migration. Between the two, the old choir screens do not work.
8. Smoke-test (section 5).

Do not deploy a `dist/` that was committed to git by hand; build in your pipeline. (`dist/` is still tracked; untrack it when you move to pipeline builds.)

## 5. Smoke test on staging (real browser, real accounts)

- Sign up with a new address: the page says to check email; the confirmation link returns to the app; sign in works.
- Forgot password: link arrives, opens the new-password screen, the new password works.
- Calibration with a real microphone: permission prompt, four recordings, result labelled "heuristic", row appears in `voice_assessments`.
- A training exercise with headphones: target tone plays, meter moves, summary appears, one row in `practice_sessions`.
- Offline: DevTools Network > Offline, finish a practice, go online: "waiting to sync", then "Saved", exactly one row.
- Choir: create, invite a second real account, accept via the link, roster shows display names only, remove, leave.
- Signed-out visitor: `node scripts/verify-live-rls.mjs` passes; opening `/choir/join` directly loads the app.
- Install: Chrome shows the install option; the installed app opens standalone; with the network off the shell still opens.
- Open the site in a second tab after deploying a new version: it still loads (stale hashed files are handled by the error boundary's Reload).

## 6. Service worker

`public/sw.js` caches only same-origin GET requests. If you change its behaviour, bump `VERSION` in the file: old caches are deleted on activation. The worker only registers in production builds.

## 7. Rollback

Frontend: redeploy the previous build. Database: `supabase/rollback/20261017120000_security_hardening_down.sql` (pending invitations are lost; anon grants are deliberately not restored). Prefer fixing forward.

## 8. Not covered by this repository

Security headers (a Content-Security-Policy and `Permissions-Policy: microphone=(self)` at the host are recommended; a CSP must allow your Supabase origin and Google Fonts), monitoring and error reporting, automated browser tests, rate limiting beyond Supabase's defaults, and account deletion.
