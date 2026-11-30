import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Dumbbell, Play, Clock } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { enqueuePracticeSession } from '../../lib/offlineSync';
import {
  EXERCISES, CATEGORY_LABELS, CATEGORY_ORDER, ROUTINES, rangeForSinger, planExercise, buildRoutine, noteName,
  type ExercisePlan, type RoutineLength,
} from '../../audio/exercises';
import { summarizeSession } from '../../audio/exerciseScoring';
import type { PracticeSession, VoiceType } from '../../types';
import TrainingSession, { type SessionOutcome } from './TrainingSession';
import SessionSummaryView, { type CompletedExercise } from './SessionSummaryView';

type View = { kind: 'library' } | { kind: 'session'; plans: ExercisePlan[]; index: number } | { kind: 'summary'; plans: ExercisePlan[] };

const mins = (ms: number) => Math.max(1, Math.round(ms / 60000));

export default function VocalTraining() {
  const { theme, currentVoiceType, user, calibrationData, assessments, addPracticeSession } = useStore();
  const isDark = theme === 'dark';
  const voiceType: VoiceType = currentVoiceType || 'Tenor';
  const [params] = useSearchParams();
  const highlight = params.get('exercise');
  const [view, setView] = useState<View>({ kind: 'library' });
  const [completed, setCompleted] = useState<CompletedExercise[]>([]);
  const [playTargets, setPlayTargets] = useState(true);

  const range = useMemo(() => {
    const latest = assessments.find((a) => a.user_id === user?.id);
    return rangeForSinger({
      comfortLowHz: calibrationData?.comfortLow ?? latest?.comfort_zone_low,
      comfortHighHz: calibrationData?.comfortHigh ?? latest?.comfort_zone_high,
      voiceType,
    });
  }, [calibrationData, assessments, user?.id, voiceType]);
  const plans = useMemo(() => EXERCISES.map((e) => planExercise(e, range)), [range]);
  const routines = useMemo(() => (['quick', 'standard', 'full'] as RoutineLength[]).map((l) => ({ length: l, ...buildRoutine(l, range) })), [range]);

  const handleComplete = useCallback((plan: ExercisePlan, outcome: SessionOutcome) => {
    const summary = summarizeSession(outcome.results, plan.notes.length, outcome.durationSec);
    let saved = false; const error = outcome.error;
    if (summary.attempted > 0) {
      const session: PracticeSession = {
        id: crypto.randomUUID(), user_id: user?.id || 'anonymous', exercise_type: plan.exercise.name, voice_type: voiceType,
        duration_seconds: Math.round(outcome.durationSec), notes_hit: summary.notesHit, notes_missed: summary.notesMissed,
        accuracy_percentage: summary.targetAccuracyPct, avg_stability: summary.avgStabilityScore ?? 0, created_at: new Date().toISOString(),
      };
      addPracticeSession(session); saved = true;
      if (user?.id) void enqueuePracticeSession(session).then((r) => { if (!r.ok) setCompleted((c) => c.map((x) => (x.name === plan.exercise.name ? { ...x, error: r.error.message } : x))); });
    }
    setCompleted((c) => [...c, { name: plan.exercise.name, summary, stoppedEarly: outcome.stoppedEarly, saved, error }]);
  }, [user?.id, voiceType, addPracticeSession]);

  const start = (ps: ExercisePlan[]) => { setCompleted([]); setView({ kind: 'session', plans: ps, index: 0 }); };

  const onSessionComplete = (outcome: SessionOutcome) => {
    if (view.kind !== 'session') return;
    handleComplete(view.plans[view.index], outcome);
    const next = view.index + 1;
    // A stopped or failed exercise ends the whole routine; otherwise continue to the next exercise.
    if (outcome.stoppedEarly || next >= view.plans.length) setView({ kind: 'summary', plans: view.plans });
    else setView({ kind: 'session', plans: view.plans, index: next });
  };

  const card = `rounded-xl p-4 transition-colors duration-300 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-sm'}`;
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';
  const rangeText = `${noteName(range.lowMidi)} to ${noteName(range.highMidi)}`;

  return (
    <div className="space-y-6 animate-[fade-in_0.4s_ease-out]">
      <div className="text-center">
        <h1 className={`font-[family-name:var(--font-display)] text-2xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>Vocal Training</h1>
        <p className={`text-sm mt-1 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Sing along to target notes and get live feedback</p>
      </div>

      {view.kind === 'session' && (
        <>
          {view.plans.length > 1 && <p className={`text-center text-xs ${muted}`}>Exercise {view.index + 1} of {view.plans.length}</p>}
          <TrainingSession key={`${view.index}-${view.plans[view.index].exercise.id}`} plan={view.plans[view.index]} playTargets={playTargets} isDark={isDark}
            onComplete={onSessionComplete} onCancel={() => setView({ kind: 'library' })} />
        </>
      )}

      {view.kind === 'summary' && (
        <SessionSummaryView items={completed} isDark={isDark} onAgain={() => start(view.plans)} onBack={() => setView({ kind: 'library' })} />
      )}

      {view.kind === 'library' && (
        <>
          <div className={card}>
            <p className={`text-sm ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
              Exercises are transposed into your comfortable range: <strong>{rangeText}</strong>{' '}
              <span className={muted}>
                {range.source === 'calibration' ? '(from your calibration)' : <>(typical {voiceType} range; <Link to="/calibrate" className="text-primary-500 underline">calibrate for accuracy</Link>)</>}
              </span>
            </p>
            <label className="flex items-center gap-2 mt-3 text-sm">
              <input type="checkbox" checked={playTargets} onChange={(e) => setPlayTargets(e.target.checked)} />
              <span className={isDark ? 'text-gray-300' : 'text-gray-700'}>Play each target note (use headphones so the microphone does not hear the speaker)</span>
            </label>
            <p className={`text-xs mt-2 ${muted}`}>Practice aid only, not a substitute for a voice teacher. Stop if anything feels strained or painful.</p>
          </div>

          <section aria-labelledby="routines-h">
            <h2 id="routines-h" className={`text-sm font-semibold mb-2 ${isDark ? 'text-white' : 'text-gray-900'}`}>Guided sessions</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              {routines.map((r) => (
                <div key={r.length} className={card}>
                  <div className={`font-medium text-sm ${isDark ? 'text-white' : 'text-gray-900'}`}>{ROUTINES[r.length].label}</div>
                  <div className={`text-xs mt-1 flex items-center gap-1 ${muted}`}><Clock className="w-3 h-3" aria-hidden /> about {mins(r.estimatedMs)} min · {r.plans.length} exercises</div>
                  {r.skipped.length > 0 && <div className="text-xs mt-1 text-amber-500">Skipped (wider than your range): {r.skipped.join(', ')}</div>}
                  <button onClick={() => start(r.plans)} disabled={r.plans.length === 0} className="mt-3 flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-40 text-white px-3 py-1.5 text-xs font-medium"><Play className="w-3 h-3" aria-hidden /> Start session</button>
                </div>
              ))}
            </div>
          </section>

          {CATEGORY_ORDER.map((cat) => {
            const inCat = plans.filter((p) => p.exercise.category === cat);
            if (!inCat.length) return null;
            return (
              <section key={cat} aria-label={CATEGORY_LABELS[cat]} className="space-y-2">
                <h2 className={`text-sm font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>{CATEGORY_LABELS[cat]}</h2>
                {inCat.map((p) => (
                  <div key={p.exercise.id} className={`${card} ${highlight === p.exercise.id ? 'ring-2 ring-primary-500' : ''}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <div className="flex items-center gap-2"><Dumbbell className={`w-4 h-4 ${isDark ? 'text-primary-400' : 'text-primary-600'}`} aria-hidden /><h3 className={`font-medium text-sm ${isDark ? 'text-white' : 'text-gray-900'}`}>{p.exercise.name}</h3>
                          <span className={`text-xs ${muted}`} aria-label={`Difficulty ${p.exercise.difficulty} of 3`}>{'●'.repeat(p.exercise.difficulty)}{'○'.repeat(3 - p.exercise.difficulty)}</span>
                          {highlight === p.exercise.id && <span className="text-xs text-primary-500">Suggested for rehearsal</span>}</div>
                        <p className={`text-xs mt-1 ${muted}`}>{p.exercise.description}</p>
                        <p className={`text-xs mt-1 font-mono ${muted}`}>{noteName(p.lowMidi)}–{noteName(p.highMidi)} · about {mins(p.estimatedMs)} min</p>
                        {!p.fitsRange && <p className="text-xs mt-1 text-amber-500">Wider than your comfortable range. Take it gently.</p>}
                      </div>
                      <button onClick={() => start([p])} className="flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-3 py-1.5 text-xs font-medium shrink-0"><Play className="w-3 h-3" aria-hidden /> Start</button>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
