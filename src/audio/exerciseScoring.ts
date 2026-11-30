/**
 * Target-aware scoring. A note counts as a hit only when the singer holds the TARGET pitch (within tolerance,
 * with a reliable reading) continuously for the required hold time. All scoring rules are explicit and configurable.
 * Pure state machine: it never touches the microphone, timers or React; callers feed timestamped samples.
 */
import { centsBetween } from './pitchMath';
import type { PlannedNote } from './exercises';

/** Allowed deviation from the target, by exercise difficulty. Wider for beginners, tighter for intonation work. */
export const DIFFICULTY_TOLERANCE_CENTS = { 1: 50, 2: 35, 3: 25 } as const;

export interface ScoringConfig {
  /** hit window: |deviation from target| must be within this many cents */
  toleranceCents: number;
  /** minimum YIN clarity for a frame to count as a reliable reading */
  minClarity: number;
  /** time allowed to find the note before the hold must start */
  findMs: number;
  /** brief dropouts shorter than this do not reset an in-progress hold */
  gapMs: number;
  minHz: number; maxHz: number;
}
export const DEFAULT_SCORING: ScoringConfig = { toleranceCents: 35, minClarity: 0.9, findMs: 4000, gapMs: 250, minHz: 50, maxHz: 1500 };

export interface Sample { frequency: number | null; clarity: number; timestamp: number }

export interface NoteResult {
  index: number; pass: number; name: string; targetMidi: number; status: 'hit' | 'miss';
  timeToHitMs: number | null;
  /** mean absolute deviation (cents): over the held segment for hits, over all reliable frames for misses */
  meanAbsCents: number | null;
  /** signed mean (positive = sharp, negative = flat) */
  meanSignedCents: number | null;
  /** standard deviation of pitch during the held segment (cents); hits only */
  stabilityCents: number | null;
  voicedFrames: number;
}

export type RunnerPhase = 'idle' | 'resting' | 'listening' | 'holding' | 'finished';
export interface RunnerView {
  phase: RunnerPhase; index: number; target: PlannedNote | null; total: number; completed: number; hits: number; misses: number;
  heldMs: number; holdMs: number; restRemainingMs: number;
  detectedFreq: number | null; /** deviation from the target in cents, or null when nothing reliable is heard */ cents: number | null;
  onTarget: boolean;
}

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const std = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); };

export class ExerciseRunner {
  private cfg: ScoringConfig;
  private plan: PlannedNote[];
  private phase: RunnerPhase = 'idle';
  private i = 0;
  private noteStart = 0; private restUntil = 0; private pausedUntil = 0;
  private holdStart: number | null = null; private lastOn = 0; private holdCents: number[] = [];
  private voicedCents: number[] = [];
  private lastFreq: number | null = null; private lastCents: number | null = null;
  private done: NoteResult[] = [];

  constructor(plan: PlannedNote[], config: Partial<ScoringConfig> = {}) { this.plan = plan; this.cfg = { ...DEFAULT_SCORING, ...config }; }

  start(ts: number): RunnerView {
    this.done = []; this.i = 0;
    if (this.plan.length === 0) { this.phase = 'finished'; return this.view(ts); }
    this.beginNote(ts, this.plan[0].restBeforeMs);
    return this.view(ts);
  }

  /** Ignore input until `ts` (e.g. while a reference tone is playing so the microphone does not score the speaker). */
  pauseUntil(ts: number) { this.pausedUntil = Math.max(this.pausedUntil, ts); this.holdStart = null; this.holdCents = []; }

  results(): NoteResult[] { return [...this.done]; }
  isFinished() { return this.phase === 'finished'; }

  /** Stop early. The note in progress is not counted: only notes the singer fully attempted are scored. */
  stop(): NoteResult[] { this.phase = 'finished'; return this.results(); }

  feed(s: Sample): RunnerView {
    if (this.phase === 'finished' || this.phase === 'idle') return this.view(s.timestamp);
    const ts = s.timestamp;
    if (this.phase === 'resting') { if (ts >= this.restUntil) this.beginNote(ts, 0); else return this.view(ts); }
    if (ts < this.pausedUntil) return this.view(ts);

    const target = this.plan[this.i];
    const c = this.cfg;
    const voiced = s.frequency != null && Number.isFinite(s.frequency) && s.frequency >= c.minHz && s.frequency <= c.maxHz && s.clarity >= c.minClarity;
    let onTarget = false;
    if (voiced) {
      const cents = centsBetween(s.frequency as number, target.frequency);
      this.lastFreq = s.frequency; this.lastCents = cents;
      this.voicedCents.push(cents);
      if (Math.abs(cents) <= c.toleranceCents) {
        onTarget = true;
        if (this.holdStart === null) { this.holdStart = ts; this.holdCents = []; }
        this.holdCents.push(cents); this.lastOn = ts;
      }
    } else { this.lastFreq = null; this.lastCents = null; }

    if (!onTarget && this.holdStart !== null && ts - this.lastOn > c.gapMs) { this.holdStart = null; this.holdCents = []; this.phase = 'listening'; }
    if (this.holdStart !== null) this.phase = 'holding';

    if (this.holdStart !== null && ts - this.holdStart >= target.holdMs) {
      this.record('hit', target, ts);
      return this.view(ts, true);
    }
    if (ts - this.noteStart >= c.findMs + target.holdMs) { this.record('miss', target, ts); return this.view(ts, false); }
    return this.view(ts, onTarget);
  }

  // ---- internals ----
  private beginNote(ts: number, restMs: number) {
    this.holdStart = null; this.holdCents = []; this.voicedCents = []; this.lastFreq = null; this.lastCents = null;
    if (restMs > 0) { this.phase = 'resting'; this.restUntil = ts + restMs; this.noteStart = ts + restMs; }
    else { this.phase = 'listening'; this.noteStart = ts; }
  }

  private record(status: 'hit' | 'miss', t: PlannedNote, ts: number) {
    const hit = status === 'hit';
    const cents = hit ? this.holdCents : this.voicedCents;
    this.done.push({
      index: t.index, pass: t.pass, name: t.name, targetMidi: t.midi, status,
      timeToHitMs: hit && this.holdStart !== null ? this.holdStart - this.noteStart : null,
      meanAbsCents: cents.length ? mean(cents.map(Math.abs)) : null,
      meanSignedCents: cents.length ? mean(cents) : null,
      stabilityCents: hit && cents.length > 1 ? std(cents) : hit ? 0 : null,
      voicedFrames: this.voicedCents.length,
    });
    this.i++;
    if (this.i >= this.plan.length) { this.phase = 'finished'; return; }
    this.beginNote(ts, this.plan[this.i].restBeforeMs);
  }

  private view(ts: number, onTarget = false): RunnerView {
    const target = this.phase === 'finished' ? null : this.plan[this.i] ?? null;
    return {
      phase: this.phase, index: this.i, target, total: this.plan.length, completed: this.done.length,
      hits: this.done.filter((r) => r.status === 'hit').length, misses: this.done.filter((r) => r.status === 'miss').length,
      heldMs: this.holdStart !== null ? Math.max(0, ts - this.holdStart) : 0, holdMs: target?.holdMs ?? 0,
      restRemainingMs: this.phase === 'resting' ? Math.max(0, this.restUntil - ts) : 0,
      detectedFreq: this.lastFreq, cents: this.lastCents, onTarget,
    };
  }
}

// ---------- session summary ----------

export interface WeakNote { name: string; misses: number; meanSignedCents: number | null }
export interface SessionSummary {
  totalNotes: number; attempted: number; notesHit: number; notesMissed: number;
  completionPct: number; targetAccuracyPct: number;
  /** mean |deviation| in cents over notes with data (hits: held segment; misses: everything heard) */
  avgDeviationCents: number | null;
  /** 0-100 heuristic: 100 = no wobble, 0 = std-dev of 50 cents or more; hit notes only */
  avgStabilityScore: number | null;
  /** overall tendency across all reliable data: positive = sharp */
  biasCents: number | null;
  weakNotes: WeakNote[];
  suggestions: string[];
  durationSec: number;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function summarizeSession(results: NoteResult[], totalNotes: number, durationSec: number): SessionSummary {
  const attempted = results.length;
  const hits = results.filter((r) => r.status === 'hit');
  const misses = results.filter((r) => r.status === 'miss');
  const withAbs = results.filter((r) => r.meanAbsCents !== null);
  const withSigned = results.filter((r) => r.meanSignedCents !== null);
  const stab = hits.filter((r) => r.stabilityCents !== null);

  const byNote = new Map<string, { misses: number; signed: number[] }>();
  for (const m of misses) { const e = byNote.get(m.name) ?? { misses: 0, signed: [] }; e.misses++; if (m.meanSignedCents !== null) e.signed.push(m.meanSignedCents); byNote.set(m.name, e); }
  const weakNotes: WeakNote[] = [...byNote.entries()]
    .map(([name, e]) => ({ name, misses: e.misses, meanSignedCents: e.signed.length ? r1(mean(e.signed)) : null }))
    .sort((a, b) => b.misses - a.misses || a.name.localeCompare(b.name)).slice(0, 3);

  const summary: SessionSummary = {
    totalNotes, attempted, notesHit: hits.length, notesMissed: misses.length,
    completionPct: totalNotes > 0 ? r1((attempted / totalNotes) * 100) : 0,
    targetAccuracyPct: attempted > 0 ? r1((hits.length / attempted) * 100) : 0,
    avgDeviationCents: withAbs.length ? r1(mean(withAbs.map((r) => r.meanAbsCents as number))) : null,
    avgStabilityScore: stab.length ? Math.round(mean(stab.map((r) => 100 * Math.max(0, 1 - (r.stabilityCents as number) / 50)))) : null,
    biasCents: withSigned.length ? r1(mean(withSigned.map((r) => r.meanSignedCents as number))) : null,
    weakNotes, suggestions: [], durationSec,
  };
  summary.suggestions = suggest(summary);
  return summary;
}

function suggest(s: SessionSummary): string[] {
  if (s.attempted === 0) return ['No notes were attempted. Check that your microphone is on and sing a little closer to it, then try again.'];
  const out: string[] = [];
  if (s.targetAccuracyPct >= 90 && s.completionPct >= 90) out.push('Excellent work. Try a harder exercise or a wider range next time.');
  else if (s.targetAccuracyPct < 50) out.push('Slow down and use the reference note (with headphones) before each attempt. Aim for the centre of the meter.');
  if (s.biasCents !== null && s.biasCents > 15) out.push(`You tended to sing sharp (about ${Math.round(s.biasCents)} cents). Relax your throat and use a lighter, gentler onset.`);
  else if (s.biasCents !== null && s.biasCents < -15) out.push(`You tended to sing flat (about ${Math.round(-s.biasCents)} cents). Support the sound with a steady breath and think of the note as slightly higher.`);
  if (s.weakNotes.length) out.push(`Notes to practise: ${s.weakNotes.map((w) => w.name).join(', ')}.`);
  if (s.avgStabilityScore !== null && s.avgStabilityScore < 50) out.push('Your held notes wobbled. Try a slower, steadier breath and an even volume.');
  if (s.completionPct < 100) out.push(`You stopped early: ${s.attempted} of ${s.totalNotes} notes attempted.`);
  if (out.length === 0) out.push('Good session. Keep practising regularly and repeat this exercise to check your progress.');
  return out;
}
