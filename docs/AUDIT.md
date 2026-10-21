# Vocalizor — Baseline Audit (Checkpoint 1)

Date: 2026-10-16. Source: fresh clone of `Bul1dozer/Vocalizor`, branch `main`
(commits `9919120`, `0a82973`). Uncommitted local changes on the owner's machine
are NOT visible to this audit.

## Baseline commands (run before any code change)

| Command | Result |
|---|---|
| `npm ci` | OK. `npm audit`: 11 vulnerabilities (8 high, 3 moderate) |
| `npx tsc -b` | Pass (exit 0) |
| `npm test` (`vitest run`) | Pass: 7 files, 57 tests |
| `npm run build` | Pass. Single JS chunk 869.71 kB (251.59 kB gzip) |
| `npm run lint` | FAIL: no `eslint.config.*` existed, ESLint could not start |
| `npm run lint` (after adding config, no code changes) | 10 errors, 1 warning (listed below) |

Note: `npm run build` rewrites the tracked `dist/` directory. No `.gitignore` existed,
so `node_modules/` would have been committed by `git add .`.

## Are the existing tests passing only because Supabase fails silently?

Partly, yes. A probe test (not committed) ran against the placeholder Supabase URL used
when env vars are missing:

- `saveAssessment(...)` returned `false` (request failed; no exception).
- `syncOfflineData()` with one queued item then left the queue at length **0**.

So the failed write was counted as success and the queued item was discarded. The
existing test "clears queue after sync" passes for exactly that reason and therefore
does not prove persistence. This is the data-loss defect fixed in Milestone 2.

## Existing lint findings (with the new config)

- `src/App.tsx`: unused import `useStore`
- `src/audio/classifier.test.ts:105`: `no-explicit-any`
- `src/components/choir/ChoirMode.tsx` (3): React-compiler / set-state-in-effect rules
- `src/components/pitch/PitchGraph.tsx:57`: unused `lastY`
- `src/components/pitch/PitchMonitor.tsx`: unused `useState`; empty `catch {}` (swallows mic errors)
- `src/hooks/useAuth.ts`: `fetchProfile` used before declaration (+ exhaustive-deps warning)
- `vite.config.ts:10`: `@ts-ignore` should be `@ts-expect-error`

## Dependency vulnerabilities: affected paths

`npm audit` reports a non-breaking fix (`fixAvailable: true`) for every entry.

| Package | Path | Runtime in browser bundle? |
|---|---|---|
| react-router / react-router-dom | direct dependency | Yes (advisory concerns RSC mode, which this app does not use) |
| undici | devDependency `jsdom` | No (test environment) |
| vitest, @vitest/mocker | direct devDependency | No |
| postcss, nanoid, source-map-js, browserslist, baseline-browser-mapping, brace-expansion | transitive, build tooling | No (build time) |

## Code defects identified (see implementation milestones)

1. Save functions return `false` on error; callers ignore it; queue only used when `navigator.onLine === false`.
2. `syncOfflineData` clears queue unless a call throws (API never throws); no single-flight guard; queue not scoped per user; stored in localStorage.
3. Sign-out only calls `setUser(null)`; assessments, sessions, calibration and queue remain for the next user in the same browser.
4. `supabase.ts` silently falls back to a placeholder URL/key.
5. `AudioProcessor.start()` creates the `AudioContext` before `getUserMedia`; failure leaks the context. No unmount cleanup; double-start creates overlapping processors.
6. `reading.accuracy` is overwritten with the stability score, so "Accuracy" and "Stability" show the same number; training counts a "hit" when stability > 50 (no target note).
7. Calibration: hard-coded `stabilityScore = 70`, tessitura = comfort x 1.1 / x 0.9, no low<high validation, minimum 5 readings with no duration or noise check.
8. Voice-classification "confidence" is a heuristic score, shown as a percentage.

## Out of scope for this checkpoint (waiting on Supabase schema + RLS)

Choir invitations, membership, authorization review, database constraints, migrations.


---

# Results after Checkpoint 1

| Command | Result |
|---|---|
| `npx tsc -b` | Pass (exit 0) |
| `npx vitest run` | Pass: 14 files, 122 tests (57 before) |
| `npm run lint` | 3 errors remain, all in `ChoirMode.tsx` (deferred: choir flow awaits the real schema). 0 other findings |
| `npm run build` | Pass |
| `npm audit` | 0 vulnerabilities (was 11) |

Measured on synthetic voice-like signals (fundamental plus two harmonics), E2 to C6, every semitone:
worst error 0.44 cents at 44.1 kHz and 0.31 cents at 48 kHz, no missed notes, noise correctly rejected.
`detect()` takes about 6.3 ms per frame in a Node/jsdom benchmark. This justifies NOT replacing YIN on accuracy grounds;
the per-frame cost on real phones is untested and is the next thing to measure. Real voices and real microphones are untested.

Mutation checks: reverting the key fixes (deleting after any result, accuracy overwritten by stability, tracks not stopped)
makes the new regression tests fail.

## Deferred on purpose
Choir invitations and membership, RLS and migrations review, `dist/` tracking, code-splitting (bundle 895 kB), PWA/service worker,
target-note scoring, comparing a retake with previous assessments.
