import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Square, Volume2 } from 'lucide-react';
import { useAudioProcessor } from '../../hooks/useAudioProcessor';
import { useReferenceTone } from '../../hooks/useReferenceTone';
import { ExerciseRunner, DIFFICULTY_TOLERANCE_CENTS, type NoteResult, type RunnerView } from '../../audio/exerciseScoring';
import type { ExercisePlan } from '../../audio/exercises';
import { nearestNote } from '../../audio/pitchMath';
import CentsMeter from './CentsMeter';

export interface SessionOutcome { results: NoteResult[]; durationSec: number; stoppedEarly: boolean; error?: string }
const TONE_MS = 900;
const RENDER_EVERY_MS = 50;

export default function TrainingSession({ plan, playTargets, isDark, onComplete, onCancel }: {
  plan: ExercisePlan; playTargets: boolean; isDark: boolean; onComplete: (o: SessionOutcome) => void; onCancel: () => void;
}) {
  const tolerance = DIFFICULTY_TOLERANCE_CENTS[plan.exercise.difficulty];
  const runnerRef = useRef<ExerciseRunner | null>(null);
  const startedAt = useRef(0);
  const finished = useRef(false);
  const toneIndex = useRef(-1);
  const lastRender = useRef(0);
  const lastKey = useRef('');
  const [view, setView] = useState<RunnerView | null>(null);
  const tone = useReferenceTone();

  const finish = useCallback((stoppedEarly: boolean, error?: string) => {
    if (finished.current) return;
    finished.current = true;
    const runner = runnerRef.current;
    const results = stoppedEarly ? runner?.stop() ?? [] : runner?.results() ?? [];
    onComplete({ results, durationSec: Math.max(0, (Date.now() - startedAt.current) / 1000), stoppedEarly, error });
  }, [onComplete]);

  const finishRef = useRef(finish);
  useEffect(() => { finishRef.current = finish; });
  // If the microphone drops mid-session, keep what was practised instead of silently freezing.
  const audio = useAudioProcessor({ onError: (e) => finishRef.current(true, e.userMessage) });
  const { stop: stopTone, play: playTone } = tone;

  const begin = useCallback(async () => {
    const runner = new ExerciseRunner(plan.notes, { toleranceCents: tolerance });
    runnerRef.current = runner; finished.current = false; toneIndex.current = -1; lastKey.current = '';
    const ok = await audio.start((r) => {
      const t = r?.timestamp ?? Date.now();            // one timeline: the samples' own timestamps
      const v = runner.feed({ frequency: r?.frequency ?? null, clarity: r?.clarity ?? 0, timestamp: t });
      // Play the target whenever a NEW note begins, whatever the singer is already doing.
      if (playTargets && v.target && v.phase !== 'resting' && v.phase !== 'finished' && toneIndex.current !== v.index) {
        toneIndex.current = v.index;
        runner.pauseUntil(t + TONE_MS + 250);        // do not score the speaker, only the singer
        void playTone(v.target.frequency, TONE_MS);
      }
      const key = `${v.phase}|${v.index}|${v.completed}`;
      if (key !== lastKey.current || t - lastRender.current >= RENDER_EVERY_MS) { lastKey.current = key; lastRender.current = t; setView(v); }
      if (v.phase === 'finished') { audio.stop(); stopTone(); finishRef.current(false); }
    });
    if (ok) { startedAt.current = Date.now(); setView(runner.start(Date.now())); }
  }, [audio, plan, tolerance, playTargets, playTone, stopTone]);

  const stopNow = () => { audio.stop(); stopTone(); finish(true); };

  const running = audio.isRunning;
  const target = view?.target ?? null;
  const detected = view?.detectedFreq ? nearestNote(view.detectedFreq) : null;
  const card = `rounded-2xl p-6 ${isDark ? 'bg-gray-900 border border-primary-500/30' : 'bg-white border border-primary-500/30 shadow-lg'}`;
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';

  return (
    <div className="space-y-4">
      <div className={card}>
        <h2 className={`font-[family-name:var(--font-display)] text-xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>{plan.exercise.name}</h2>
        <p className={`text-sm mt-1 ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>{plan.exercise.description}</p>
        {!running && (
          <>
            <ul className={`text-sm mt-3 list-disc pl-5 space-y-1 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>{plan.exercise.instructions.map((t) => <li key={t}>{t}</li>)}</ul>
            <p className={`text-xs mt-3 ${muted}`}>{plan.notes.length} notes, from {plan.notes[0].name} up to {plan.notes.reduce((a, n) => (n.midi > a.midi ? n : a)).name}, transposed to your range. A note counts when you hold it within ±{tolerance} cents for {(plan.notes[0].holdMs / 1000).toFixed(1)} s.</p>
            {!plan.fitsRange && <p role="alert" className="text-xs mt-2 text-amber-500">This exercise is wider than your comfortable range. Stop whenever a note feels strained.</p>}
            {audio.error && <div role="alert" className="mt-3 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">{audio.error.userMessage}</div>}
            {tone.error && <div role="alert" className="mt-3 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-sm text-amber-500">{tone.error}</div>}
            <div className="flex gap-3 mt-4">
              <button onClick={() => void begin()} disabled={audio.isStarting} className="flex items-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white px-5 py-2.5 text-sm font-medium"><Play className="w-4 h-4" /> {audio.isStarting ? 'Starting…' : 'Start'}</button>
              <button onClick={onCancel} className={`rounded-lg border px-5 py-2.5 text-sm font-medium ${isDark ? 'border-gray-700 text-gray-300' : 'border-gray-300 text-gray-700'}`}>Back</button>
            </div>
          </>
        )}
      </div>

      {running && view && (
        <div className={`${card} text-center space-y-4`}>
          <div className="sr-only" aria-live="polite">{target ? `Note ${view.index + 1} of ${view.total}: ${target.name}` : ''}</div>
          {view.phase === 'resting' ? (
            <div className="py-6"><div className={`text-sm ${muted}`}>Rest and breathe</div><div className="text-4xl font-mono font-bold text-primary-500">{(view.restRemainingMs / 1000).toFixed(1)}s</div></div>
          ) : target ? (
            <>
              <div className={`text-xs ${muted}`}>Note {view.index + 1} of {view.total} · Pass {target.pass + 1} of {plan.passes}</div>
              <div><div className={`text-xs ${muted}`}>Target</div><div className="text-6xl font-bold text-primary-500">{target.name}</div><div className={`text-xs font-mono ${muted}`}>{target.frequency.toFixed(1)} Hz</div></div>
              <div className={`text-sm ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>You: {detected && view.detectedFreq ? <strong>{detected.name}{detected.octave} · {view.detectedFreq.toFixed(1)} Hz</strong> : <span className={muted}>listening…</span>}</div>
              <CentsMeter cents={view.cents} toleranceCents={tolerance} isDark={isDark} />
              <div>
                <div className={`h-2 rounded-full overflow-hidden ${isDark ? 'bg-gray-800' : 'bg-gray-200'}`}><div className="h-full bg-green-500 transition-[width] duration-75" style={{ width: `${Math.min(100, (view.heldMs / Math.max(1, view.holdMs)) * 100)}%` }} /></div>
                <div className={`text-xs mt-1 ${muted}`}>Hold on target: {(Math.min(view.heldMs, view.holdMs) / 1000).toFixed(1)} / {(view.holdMs / 1000).toFixed(1)} s</div>
              </div>
            </>
          ) : null}
          <div className="grid grid-cols-3 gap-3 text-center">
            <div><div className={`text-xs ${muted}`}>Hit</div><div className="text-lg font-bold text-green-500">{view.hits}</div></div>
            <div><div className={`text-xs ${muted}`}>Missed</div><div className="text-lg font-bold text-red-500">{view.misses}</div></div>
            <div><div className={`text-xs ${muted}`}>Reference</div><div className="text-lg">{tone.playing ? <Volume2 className="w-5 h-5 mx-auto text-primary-500" aria-label="Reference note playing" /> : '–'}</div></div>
          </div>
          <button onClick={stopNow} className="flex items-center gap-2 mx-auto rounded-full bg-red-500/10 text-red-500 border border-red-500/30 px-6 py-2.5 text-sm font-medium hover:bg-red-500/20"><Square className="w-4 h-4" /> Stop</button>
        </div>
      )}
    </div>
  );
}
