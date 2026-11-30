# Changelog

## v1 completion (branch `feature/v1-completion`)

### Fixed
- `.gitignore` and `.env.example` were missing from `main` (the GitHub web upload skips dotfiles): environment files were not ignored. Restored.
- The SPA fallback `_redirects` lived only in the committed `dist/` and was deleted by every build, so deep links such as `/choir/join` would 404. It is now `public/_redirects`.
- Sign-up showed nothing after submit when email confirmation is on. It now explains what to do.
- No way to recover a forgotten password. Added reset and recovery flow, and change password in the profile.
- Page title, header, sign-in screen and social-preview metadata still used the template name and a bolt.new image.
- Navigation had icon-only links with no accessible name on phones; the bottom nav could sit under the home indicator.
- Analytics plotted range in Hz, labelled the heuristic score "Confidence", mixed metrics without explanation, and could crash on an invalid date.
- Voice-type range fallback trimmed a semitone from each end (rounding of table frequencies).
- The reference note was not played when the singer was already on pitch as a note began.
- First-load bundle 895 kB -> about 480 kB, about 140 kB gzipped (screens are lazy-loaded with an error boundary; the charts library loads only with Analytics).

### Added
- **Target-note training**: 12 exercises, range fitting, live cents meter, reference tones, guided sessions, summaries with weak notes and suggestions, saved to history.
- Choir rehearsal tools (reference pitch, warm-up shortcuts), retake comparison, weekly practice summary, JSON data export.
- Installable app: manifest, icons, conservative service worker, registration.
- `npm run check:dist` release gate; `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `DEVELOPMENT_ROADMAP.md`; README rewritten to match the product.

## Supabase security hardening (branch `feature/supabase-security-hardening`)

### Fixed
- `anon` held every privilege on all five tables; it now holds none. `authenticated` is reduced to the minimum (column-level where needed). New tables and functions no longer auto-grant to `anon`, `authenticated` or `PUBLIC`.
- Any signed-in user could read every choir and membership, and could enroll themselves in any choir with a self-declared voice type and confidence. Choirs and memberships are now visible only to their admin and members; clients can no longer insert memberships.
- Members could rewrite `choir_id`, `section`, `voice_type` and `confidence_score` on their own row; admins could change `admin_user_id`. Those columns are no longer writable by clients.
- The choir UI exposed profile emails through a join and attached a random UUID as `user_id`. Removed.

### Added
- Invitation workflow: hashed single-use expiring tokens, intended-recipient check against the confirmed account email, accept/decline/revoke, duplicate prevention, per-choir cap. RPCs: `create/revoke/preview/accept/decline_choir_invitation`, `get_choir_roster`, `set_my_choir_sharing`.
- Opt-in voice summary: copied by the server from the member's own latest assessment, visible only to the choir admin and the member.
- Invite UI (one-time link), join page `/choir/join`, roster with section management, leave and sharing controls.
- `supabase/` migration, rollback, read-only verification SQL, pgTAP suites (baseline, upgrade, rollback, hardened), `scripts/test-db.sh`, `scripts/verify-live-rls.mjs`, `docs/SUPABASE_SECURITY.md`.

### Changed
- Removed `addChoirMember` and `fetchChoirMembers`; choir calls return typed `Result` values.
- The three `ChoirMode` lint errors are gone with the rewrite; `npm run lint` is now clean.

## Checkpoint 1: reliability (branch `feature/checkpoint-1-reliability`)

### Fixed
- Failed saves were treated as success and queued items were deleted unconditionally. Saves now go through a durable per-account IndexedDB outbox and are removed only after the server confirms them (duplicate primary key counts as confirmed, so retries cannot duplicate rows).
- Offline queue was never used when the device was online but a request failed; it is now used for every save.
- User data stayed in localStorage after sign-out and leaked to the next account; it is now cleared on sign-out and account change, while unsent items stay queued per account.
- A missing Supabase config silently used a placeholder URL; the app now shows a configuration screen and data calls return a typed `not_configured` error.
- Microphone start/stop: permission and device errors were swallowed; the AudioContext leaked when the mic request failed; nothing stopped audio on unmount; repeated Start created overlapping processors. All fixed in one shared hook.
- "Accuracy" and "Stability" showed the same number; they are now separate, plus signed cents deviation. Stability is no longer invented (`50`) before enough readings exist.
- Calibration used a hard-coded stability of 70 and an arbitrary tessitura; both are now measured. Takes are validated (length, noise, steadiness, reversed or too-narrow range).

### Added
- Sync status indicator with Retry, "Microphone on" indicator, calibration retake, heuristic-score and estimate wording.
- `.gitignore`, `.env.example`, ESLint flat config, `docs/AUDIT.md`.

### Changed
- API save and fetch functions return `Result` values instead of booleans or empty arrays (choir functions unchanged).
- Dependencies: react-router-dom ^7.18.4, vitest ^4.1.12, patched transitive build/test packages. `npm audit` reports 0 vulnerabilities.
- Replaced the old offline-sync tests, which asserted the defective behavior (queue cleared even when the write failed).
