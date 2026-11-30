import { CheckCircle } from 'lucide-react';
import type { SessionSummary } from '../../audio/exerciseScoring';

export interface CompletedExercise { name: string; summary: SessionSummary; stoppedEarly: boolean; saved: boolean; error?: string }

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${Math.round(s % 60).toString().padStart(2, '0')}`;

export default function SessionSummaryView({ items, isDark, onAgain, onBack }: { items: CompletedExercise[]; isDark: boolean; onAgain: () => void; onBack: () => void }) {
  const card = `rounded-2xl p-5 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-sm'}`;
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';
  const attempted = items.reduce((s, i) => s + i.summary.attempted, 0);
  const hit = items.reduce((s, i) => s + i.summary.notesHit, 0);
  const duration = items.reduce((s, i) => s + i.summary.durationSec, 0);
  return (
    <div className="space-y-4" data-testid="session-summary">
      <div className={`${card} text-center`}>
        <CheckCircle className="w-8 h-8 mx-auto text-green-500 mb-2" aria-hidden />
        <h2 className={`font-[family-name:var(--font-display)] text-xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>Session summary</h2>
        <div className="grid grid-cols-3 gap-3 mt-4">
          <div><div className={`text-xs ${muted}`}>Time</div><div className="text-lg font-bold">{fmtTime(duration)}</div></div>
          <div><div className={`text-xs ${muted}`}>Exercises</div><div className="text-lg font-bold">{items.length}</div></div>
          <div><div className={`text-xs ${muted}`}>Target accuracy</div><div className="text-lg font-bold">{attempted ? `${Math.round((hit / attempted) * 100)}%` : '--'}</div></div>
        </div>
        <p className={`text-xs mt-3 ${muted}`}>Accuracy is the share of notes where you held the target pitch. It measures this exercise only, not your overall singing ability.</p>
      </div>
      {items.map((it, i) => (
        <div key={i} className={card}>
          <div className="flex items-center justify-between"><h3 className={`font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>{it.name}</h3>{it.stoppedEarly && <span className="text-xs text-amber-500">stopped early</span>}</div>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3 text-sm">
            <div><dt className={`text-xs ${muted}`}>Notes hit</dt><dd className="font-bold">{it.summary.notesHit} / {it.summary.attempted}</dd></div>
            <div><dt className={`text-xs ${muted}`}>Target accuracy</dt><dd className="font-bold">{it.summary.attempted ? `${it.summary.targetAccuracyPct}%` : '--'}</dd></div>
            <div><dt className={`text-xs ${muted}`}>Avg deviation</dt><dd className="font-bold">{it.summary.avgDeviationCents !== null ? `${it.summary.avgDeviationCents}¢` : '--'}</dd></div>
            <div><dt className={`text-xs ${muted}`}>Steadiness</dt><dd className="font-bold">{it.summary.avgStabilityScore !== null ? `${it.summary.avgStabilityScore}%` : '--'}</dd></div>
          </dl>
          {it.summary.weakNotes.length > 0 && <p className={`text-xs mt-3 ${muted}`}>Needs practice: {it.summary.weakNotes.map((w) => `${w.name}${w.meanSignedCents === null ? '' : w.meanSignedCents > 0 ? ' (sharp)' : ' (flat)'}`).join(', ')}</p>}
          <ul className={`mt-3 text-sm list-disc pl-5 space-y-1 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>{it.summary.suggestions.map((s) => <li key={s}>{s}</li>)}</ul>
          {it.error && <p role="alert" className="text-xs mt-2 text-amber-500">{it.error}</p>}
          <p className={`text-xs mt-2 ${muted}`}>{it.saved ? 'Saved to your practice history.' : 'Not saved (no notes were attempted).'}</p>
        </div>
      ))}
      <div className="flex gap-3 justify-center">
        <button onClick={onAgain} className="rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-5 py-2.5 text-sm font-medium">Practise again</button>
        <button onClick={onBack} className={`rounded-lg border px-5 py-2.5 text-sm font-medium ${isDark ? 'border-gray-700 text-gray-300' : 'border-gray-300 text-gray-700'}`}>Back to exercises</button>
      </div>
    </div>
  );
}
