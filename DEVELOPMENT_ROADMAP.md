# Development roadmap

Status as of this branch. "Done" means implemented **and** covered by automated tests; none of it has been verified on a real microphone or a live Supabase project.

## Done

| Area | Delivered | Evidence |
|---|---|---|
| Reliability | Typed errors, durable per-account outbox with single-flight sync, account isolation, microphone lifecycle, calibration validation | Unit and component tests |
| Vocal analysis | YIN validated on synthetic tones E2 to C6 (worst error 0.44 cents), cents and sharp/flat separated from stability, measured stability and tessitura | `yinRange.test.ts`, `calibration.test.ts` |
| Training (Phase 3) | Exercise model, range fitting, target scoring, live feedback, reference tones, guided sessions, summaries, persistence | `exercises`, `exerciseScoring`, `training` tests, mutation-checked |
| Choir (Phase 4, core) | Invitations, roster, sections, remove, leave, opt-in sharing, reference pitch, warm-up shortcuts | pgTAP suites (321 assertions), choir component tests |
| Security | Grants, RLS, definer functions, migration, rollback, verify scripts | pgTAP (local PostgreSQL only) |
| Analytics (Phase 5, part) | Semitone range, weekly summary, honest labels, data export | `analytics` tests |
| PWA (Phase 6, part) | Manifest, icons, conservative service worker, code splitting, release gate | `serviceWorker.test.ts`, `npm run check:dist` |
| Account | Sign-up notice, password reset and recovery, change password | auth tests |

## Remaining, in priority order

| # | Item | Acceptance criteria |
|---|---|---|
| 1 | **Real-world validation** | Run the staging smoke test (`docs/DEPLOYMENT.md`) on at least two phones and two browsers; record pitch accuracy against a tuner or labelled recordings; tune the calibration thresholds in `CALIBRATION_LIMITS`. |
| 2 | Browser end-to-end tests | Playwright covering sign-up, calibration (fake audio device), a training session, an invitation accept; run in CI. |
| 3 | Invitation emails | An Edge Function sends the link; the service key is a function secret; failures are visible to the admin. |
| 4 | Security headers and monitoring | CSP and `Permissions-Policy` at the host; error reporting with no audio or personal data. |
| 5 | Per-session detail history | Needs a schema change: per-note results stored and shown in Analytics. Requires a new migration and tests. |
| 6 | Pitch-detector performance on low-end phones | Measure frame cost on devices; if over budget, evaluate a decimated or FFT-assisted detector **with benchmark evidence** (accuracy must not regress). |
| 7 | Choir rehearsal depth | Rehearsal notes and attendance (schema), multiple admins and consent-based admin transfer, section-specific exercises. |
| 8 | Account deletion and data erasure | Server-side function; documented retention. |
| 9 | Classifier evidence | Collect consented, labelled recordings; validate the voice-type heuristic and its score before calling it anything more than an estimate. |
| 10 | Untrack `dist/` and build in CI | Pipeline builds with env vars and runs `npm run check:dist`. |
