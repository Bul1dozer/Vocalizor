# Vocalizor

Vocal analysis, guided training with live pitch feedback, and choir tools, in the browser.

Vocalizor listens through your microphone, measures the pitches you sing, estimates a voice category from a short calibration, coaches you through exercises that are fitted to your own range, and lets choir directors invite singers and organise sections. **No audio is ever recorded or stored**: the microphone is analysed live on your device and only the resulting numbers are saved.

> Voice types and scores are **automated estimates** from simple range rules, not a diagnosis, and not a substitute for a voice teacher.

## Features

| Area | What it does |
|---|---|
| **Pitch Monitor** | Live note, frequency, deviation in cents from the nearest note, accuracy (closeness to the nearest note) and measured stability, with a scrolling pitch graph. |
| **Calibration** | Four recordings (lowest note, highest note, speaking range, comfortable singing range). Each take is validated (enough clear readings, noise and octave-jump rejection, steady held notes, sensible low/high order). Stability and tessitura are *measured*. The result is a suggested voice category with a **heuristic match score**. Retaking compares with your previous result without claiming "progress". |
| **Vocal Training** | Twelve target-note exercises in eight categories, transposed into your comfortable range (never pushed outside it). Live target note, your note, cents meter and hold progress. A note counts only when you hold the **target** pitch within tolerance (±50/35/25 cents by difficulty). Optional reference tone per note, guided sessions (quick/standard/full, with lengths computed for your range), per-session summary with weak notes and suggestions, saved to your history. |
| **Choir** | Create a choir, invite singers by link (single-use, expiring, bound to the invited email), accept or decline, assign sections, remove members, leave a choir. Members see a roster of display names; a voice summary is visible to the choir admin **only if the singer opts in**. Rehearsal tools: reference pitch and warm-up shortcuts (local to each device; no live sync between phones). |
| **Analytics** | Latest assessment, average target accuracy, practice time, last 7 days, range history in semitones, accuracy by session, export of your own data as JSON. |
| **Account** | Email and password sign-in, confirmation email notice, password reset, change password, display name, plain statement of what is stored. |
| **Offline-friendly saving** | Results are written to a durable per-account queue on the device and synced to Supabase; an item is removed only after the server confirms it. Queued work survives reloads, sign-out and account switches. |
| **Installable app** | Web app manifest, icons and a conservative service worker (app shell and static assets only; API calls are never cached). |

Not built yet (see `DEVELOPMENT_ROADMAP.md`): invitation emails, per-session pitch detail history, rehearsal notes and attendance, multiple choir admins, account deletion, real-time choir sync.

## Setup

```bash
npm ci
cp .env.example .env.local     # then set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

Without these variables the app shows a configuration screen instead of pretending to work. Only the **public anon key** belongs in a `VITE_*` variable, and it is safe only because Row Level Security is configured on every table. **Never put a service-role key in the browser or in any `VITE_*` variable.**

## Commands

```bash
npm run dev            # development server
npx tsc -b             # type-check
npm test               # unit and component tests (vitest)
npm run lint           # eslint
npm run build          # production build
npm run check:dist     # release gate for the built output (run after npm run build)
npm run test:db        # database security tests; needs LOCAL PostgreSQL + pgTAP, never touches Supabase
```

## Deploying

See `docs/DEPLOYMENT.md` (environment, Supabase Auth settings, hosting rules, order of steps, smoke tests) and `docs/SUPABASE_SECURITY.md` (migration, access matrix, rollback).

## Documentation

| File | Contents |
|---|---|
| `docs/ARCHITECTURE.md` | Modules, data flows, audio pipeline, state, persistence and sync |
| `docs/DEPLOYMENT.md` | Everything needed to ship and verify |
| `docs/SUPABASE_SECURITY.md` | Security model, access matrix, migration, rollback, test evidence |
| `docs/AUDIT.md` | Baseline audit from the first checkpoint |
| `DEVELOPMENT_ROADMAP.md` | Done, remaining, and acceptance criteria |
| `CHANGELOG.md` | What changed |

## Voice Types

| Voice Type | Frequency Range | Choir Section |
|---|---|---|
| Soprano | C4 – C6 (261.63 – 1046.50 Hz) | Soprano |
| Mezzo-Soprano | A3 – A5 (220.00 – 880.00 Hz) | Alto |
| Alto | G3 – F5 (196.00 – 698.46 Hz) | Alto |
| Contralto | F3 – D5 (174.61 – 587.33 Hz) | Alto |
| Countertenor | C4 – G5 (261.63 – 783.99 Hz) | Alto |
| Tenor | C3 – B4 (130.81 – 493.88 Hz) | Tenor |
| Baritone | A2 – G4 (110.00 – 392.00 Hz) | Bass |
| Bass-Baritone | G2 – F4 (98.00 – 349.23 Hz) | Bass |
| Bass | E2 – D4 (82.41 – 293.66 Hz) | Bass |

A person's voice type and their assigned choir section are different things: the admin assigns sections.

## Tech Stack

React 19, TypeScript, Vite 8, Tailwind CSS 4, Zustand (with localStorage persistence for UI data), React Router 7, Supabase (PostgreSQL, Auth, Row Level Security), Web Audio API with a custom YIN pitch detector, Recharts, Lucide icons, date-fns, Vitest + Testing Library + jsdom, pgTAP for database tests.

## Known limitations

- **Real-world audio is unproven.** Pitch detection was measured on synthetic tones only (E2 to C6, worst error 0.44 cents) and the calibration thresholds are untuned starting points. Real voices, microphones and phones have not been tested. Detection costs about 6 ms per frame in a Node benchmark.
- **No browser end-to-end tests.** Component tests drive the real components with a simulated microphone; nothing has been run in a real browser against a real Supabase project.
- The security migration has been tested against local PostgreSQL only. Follow `docs/DEPLOYMENT.md` and verify on a staging project first.
- Choir invitations are shared by link; **emails are not sent**.
- Per-note training detail (deviation per note) is shown after a session but is not stored; only totals are saved, because the existing schema has no columns for it.
- Sessions recorded before target-note training measured pitch steadiness, not target accuracy, and the database cannot tell them apart.
- The app shell is cached for offline use, but signing in and syncing need a connection.
- `dist/` is still committed to git; build in your deployment pipeline instead and untrack it when ready.
