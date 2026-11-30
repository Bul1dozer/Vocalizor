# Architecture

## Overview

A single-page React app (Vite) talking directly to Supabase from the browser. There is no custom server: authorization is enforced by PostgreSQL (grants, Row Level Security and a few `SECURITY DEFINER` functions; see `SUPABASE_SECURITY.md`).

```
Microphone -> AudioProcessor -> YIN detector -> PitchReading -> screens
                                                    |
        Calibration / Training / Pitch Monitor -----+--> Zustand store (UI state, local history)
                                                    |
                              enqueue -> IndexedDB outbox -> sync engine -> Supabase
```

## Modules

| Folder | Role |
|---|---|
| `src/audio/` | Pure audio and scoring logic. No React. `pitchDetector.ts` (YIN), `pitchMath.ts` (MIDI, cents, nearest note), `audioProcessor.ts` (microphone lifecycle), `calibration.ts` (take validation and derived measurements), `classifier.ts` (voice-type heuristic), `exercises.ts` (library, range fitting, routines), `exerciseScoring.ts` (target-aware scoring state machine and summaries), `assessmentCompare.ts`, `referenceTone.ts`. |
| `src/hooks/` | `useAudioProcessor` (one microphone at a time, guaranteed release), `useReferenceTone`, `useAuth`. |
| `src/lib/` | Data and platform: `supabase.ts` (client, configured flag), `api.ts` (typed `Result` calls and choir RPCs), `result.ts` (error classification), `outbox.ts` + `offlineSync.ts` (durable per-user queue, single-flight sync), `userData.ts` (post-login hydration), `analytics.ts`, `invitation.ts`, `registerServiceWorker.ts`. |
| `src/store/` | Zustand: `useStore` (persisted UI/user data with account isolation), `syncStatus`, `micStatus`, `authFlow` (not persisted). |
| `src/components/` | One folder per screen; screens are lazy-loaded, each inside an error boundary (`RouteBoundary.tsx`). |
| `public/` | `sw.js` (service worker), `manifest.webmanifest`, icons, `_redirects` (SPA fallback). |
| `supabase/` | Migration, rollback, read-only verification SQL, pgTAP suites. |

## Audio pipeline

1. `AudioProcessor.start()` asks for the microphone **first**, then creates the `AudioContext`. A denial never leaves a context behind. Echo cancellation, noise suppression and auto gain are disabled for a raw voice signal.
2. Each animation frame, a 4096-sample window is read and `YinPitchDetector.detect()` returns frequency, nearest note, `cents`, `accuracy` (closeness to the nearest semitone) and `clarity` (YIN periodicity).
3. Stability is measured over the last 10 voiced frames (reset after a 250 ms pause) and is `undefined` until three frames exist; no default is invented.
4. Errors are typed (`permission-denied`, `no-device`, `device-in-use`, `device-lost`, `unsupported`, ...) with user-facing messages. `stop()` is idempotent, cancels an in-flight start, and releases tracks, nodes, context and animation frame.

## Training

`exercises.ts` describes exercises as semitone offsets. `planExercise()` fits one into the singer's comfortable range (from calibration, else the voice type's typical range minus two semitones at each end) by reducing passes and centring the climb; an exercise wider than the range is flagged, never silently moved out of range. `ExerciseRunner` consumes timestamped samples and judges them against the **target**: tolerance in cents, minimum clarity, a continuous hold, brief dropouts tolerated, a find-the-note timeout. It is a pure state machine, tested without a microphone. `summarizeSession()` produces the summary and rule-based suggestions. Totals are saved as a `practice_sessions` row; per-note detail is shown only.

## Persistence and sync

Writes go to an IndexedDB outbox keyed by `userId|kind|recordId` **first**. The sync engine sends only the signed-in account's items, one run at a time (also across tabs when Web Locks exist), with exponential backoff. An item is deleted only when the server confirms it (a duplicate primary key counts as confirmed, so retries are idempotent). Permission and validation failures are kept as `failed` with a Retry action; nothing is deleted automatically. Sign-out clears local user data but never the outbox.

## Authentication and authorization

Email/password through Supabase Auth. A password-reset link raises `PASSWORD_RECOVERY`, which routes to the new-password screen. Every authorization decision is made in the database; hiding a button is never a control. Choir membership is created only by `accept_choir_invitation`, which checks the token hash, expiry, single use and that the caller's **confirmed** email equals the invited address.

## Build and deploy

`npm run build` produces `dist/` (screens code-split; entry bundle about 480 kB (about 140 kB gzipped; the charts library loads only with the Analytics screen)). `npm run check:dist` verifies packaging. The service worker handles only same-origin GETs: navigations network-first with an offline shell, hashed assets cache-first; Supabase and other origins are never touched.
