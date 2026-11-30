import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Volume2, Square } from 'lucide-react';
import { useReferenceTone } from '../../hooks/useReferenceTone';
import { midiToFreq } from '../../audio/pitchMath';
import { noteName, getExercise } from '../../audio/exercises';

const NOTES = Array.from({ length: 49 }, (_, i) => 36 + i); // C2..C6
const WARMUPS = ['warmup-five-note', 'scale-major', 'cooldown-descend'];

/** Rehearsal helpers for a choir screen: a reference pitch and warm-up shortcuts. Everything is local to this device. */
export default function ReferencePitchPanel({ isDark }: { isDark: boolean }) {
  const [midi, setMidi] = useState(69); // A4
  const tone = useReferenceTone();
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';
  const field = `rounded-lg px-3 py-2 text-sm border ${isDark ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  return (
    <section aria-label="Rehearsal tools" className={`rounded-2xl p-4 space-y-3 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-lg'}`}>
      <h3 className={`text-sm font-medium flex items-center gap-2 ${isDark ? 'text-white' : 'text-gray-900'}`}><Volume2 className="w-4 h-4" aria-hidden /> Rehearsal tools</h3>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`text-sm ${isDark ? 'text-gray-300' : 'text-gray-700'}`} htmlFor="ref-note">Reference note</label>
        <select id="ref-note" value={midi} onChange={(e) => setMidi(Number(e.target.value))} className={field}>
          {NOTES.map((m) => <option key={m} value={m}>{noteName(m)}</option>)}
        </select>
        {tone.playing
          ? <button onClick={tone.stop} className="flex items-center gap-1 rounded-lg bg-red-500/10 text-red-500 border border-red-500/30 px-3 py-2 text-sm font-medium"><Square className="w-3.5 h-3.5" aria-hidden /> Stop</button>
          : <button onClick={() => void tone.play(midiToFreq(midi), 4000)} className="rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-3 py-2 text-sm font-medium">Play note</button>}
        <button onClick={() => { setMidi(69); void tone.play(midiToFreq(69), 4000); }} className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'border-gray-700 text-gray-300' : 'border-gray-300 text-gray-700'}`}>Tuning note A4 (440 Hz)</button>
      </div>
      {tone.error && <p role="alert" className="text-xs text-amber-500">{tone.error}</p>}
      <p className={`text-xs ${muted}`}>The note plays on <strong>this device only</strong>; phones are not synchronised, so each singer plays their own. Use your director&apos;s starting note.</p>
      <div>
        <div className={`text-xs font-medium mb-1 ${muted}`}>Warm up (transposed to your own range)</div>
        <ul className="flex flex-wrap gap-2">
          {WARMUPS.map((id) => { const ex = getExercise(id); return ex ? <li key={id}><Link to={`/training?exercise=${id}`} className="text-sm text-primary-500 underline">{ex.name}</Link></li> : null; })}
        </ul>
      </div>
    </section>
  );
}
