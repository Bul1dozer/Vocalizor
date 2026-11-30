import { useState, useCallback, useRef, useEffect } from 'react';
import { ChevronRight, ChevronLeft, Mic, MicOff, CheckCircle, RotateCcw } from 'lucide-react';
import { useAudioProcessor } from '../../hooks/useAudioProcessor';
import { useStore } from '../../store/useStore';
import { buildAssessment } from '../../audio/classifier';
import { analyzeTake, deriveCalibration, type CalibrationSample, type TakeKind, type TakeStats } from '../../audio/calibration';
import { enqueueAssessment } from '../../lib/offlineSync';
import { compareAssessments, type AssessmentComparison } from '../../audio/assessmentCompare';
import { VOICE_TYPE_RANGES } from '../../types';

const STEPS = [
  { step:1, title:'Lowest Note', description:'Sing the lowest note you can sustain comfortably for 3 seconds.', instruction:'Start low and hold a steady pitch.' },
  { step:2, title:'Highest Note', description:'Sing the highest note you can sustain comfortably for 3 seconds.', instruction:'Start high and hold a steady pitch.' },
  { step:3, title:'Speaking Range', description:'Speak naturally in your comfortable speaking voice for 5 seconds.', instruction:'Read aloud or talk naturally.' },
  { step:4, title:'Singing Comfort Zone', description:'Sing in the range that feels most natural and effortless for 5 seconds.', instruction:'Sing comfortably in your favorite range.' },
  { step:5, title:'Review & Calculate', description:'Review your calibration data and calculate your voice profile.', instruction:'Verify the collected data below.' },
  { step:6, title:'Your Results', description:'Your voice has been classified.', instruction:'View your voice profile below.' },
];

const STEP_TAKE: Record<number, TakeKind> = { 1: 'sustained-low', 2: 'sustained-high', 3: 'speaking', 4: 'comfort' };
const EMPTY_CAL = { lowestFreq:0, highestFreq:0, speakingLow:0, speakingHigh:0, comfortLow:0, comfortHigh:0 };

export default function CalibrationWizard() {
  const { theme, user, addAssessment, setCalibrationData, setCurrentVoiceType } = useStore();
  const isDark = theme === 'dark';
  const audio = useAudioProcessor();
  const [step, setStep] = useState(1);
  const [saveError, setSaveError] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const samplesRef = useRef<CalibrationSample[]>([]);
  const [takes, setTakes] = useState<Partial<Record<TakeKind, TakeStats>>>({});
  const [calibration, setCalibration] = useState(EMPTY_CAL);
  const [result, setResult] = useState<ReturnType<typeof buildAssessment> | null>(null);
  const [saved, setSaved] = useState<'idle' | 'queued'>('idle');
  const [comparison, setComparison] = useState<AssessmentComparison | null>(null);
  const isRecording = audio.isRunning;

  const startRecording = useCallback(() => {
    setIssues([]); samplesRef.current = [];
    void audio.start((r) => { if (r) samplesRef.current.push({ frequency: r.frequency, clarity: r.clarity, timestamp: r.timestamp }); });
  }, [audio]);

  const stopRecording = useCallback(() => {
    audio.stop();
    const kind = STEP_TAKE[step];
    const res = analyzeTake(kind, samplesRef.current);
    if (!res.ok) { setIssues(res.issues); return; }
    const { stats } = res;
    setTakes((t) => ({ ...t, [kind]: stats }));
    if (step === 1) setCalibration((p) => ({ ...p, lowestFreq: stats.p10 }));
    else if (step === 2) setCalibration((p) => ({ ...p, highestFreq: stats.p90 }));
    else if (step === 3) setCalibration((p) => ({ ...p, speakingLow: stats.p10, speakingHigh: stats.p90 }));
    else setCalibration((p) => ({ ...p, comfortLow: stats.p10, comfortHigh: stats.p90 }));
  }, [step, audio]);

  const calculateResult = useCallback((): boolean => {
    const { 'sustained-low': lowest, 'sustained-high': highest, speaking, comfort } = takes;
    if (!lowest || !highest || !speaking || !comfort) { setIssues(['Complete steps 1-4 first.']); return false; }
    const v = deriveCalibration({ lowest, highest, speaking, comfort });
    if (!v.ok) { setIssues(v.errors); return false; }
    setWarnings(v.warnings);
    const d = v.derived;
    const assessment = buildAssessment(user?.id || 'anonymous', d.lowestFreq, d.highestFreq, d.tessituraLowFreq, d.tessituraHighFreq, d.speakingLow, d.speakingHigh, d.comfortLow, d.comfortHigh, d.stabilityScore);
    const previous = useStore.getState().assessments.find((a) => a.user_id === assessment.user_id);   // read BEFORE adding the new one
    setComparison(previous ? compareAssessments(previous, assessment) : null);
    setResult(assessment); addAssessment(assessment); setCurrentVoiceType(assessment.primary_voice_type);
    setCalibrationData({ lowestFreq:d.lowestFreq, highestFreq:d.highestFreq, tessituraLowFreq:d.tessituraLowFreq, tessituraHighFreq:d.tessituraHighFreq, speakingLow:d.speakingLow, speakingHigh:d.speakingHigh, comfortLow:d.comfortLow, comfortHigh:d.comfortHigh, stabilityScore:d.stabilityScore });
    if (user?.id) {
      setSaveError('');
      void enqueueAssessment(assessment).then((r) => { if (r.ok) setSaved('queued'); else setSaveError(r.error.message); });
    }
    return true;
  }, [takes, user, addAssessment, setCalibrationData, setCurrentVoiceType]);

  const nextStep = () => { setIssues([]); if (step === 5 && !calculateResult()) return; setStep((s) => Math.min(s + 1, 6)); };
  const prevStep = () => { setIssues([]); setStep((s) => Math.max(s - 1, 1)); };
  const retake = () => { setStep(1); setCalibration(EMPTY_CAL); setTakes({}); setResult(null); setComparison(null); setIssues([]); setWarnings([]); setSaved('idle'); setSaveError(''); };

  // Leaving a step mid-recording is not allowed; the buttons are disabled while recording.
  useEffect(() => { if (isRecording && step > 4) audio.stop(); }, [isRecording, step, audio]);

  const busy = isRecording || audio.isStarting;
  const cs = STEPS[step - 1];
  const take = STEP_TAKE[step] ? takes[STEP_TAKE[step]] : undefined;
  const canProceed = !busy && (step === 5 ? calibration.lowestFreq > 0 && calibration.highestFreq > 0
    : step < 5 ? (step === 1 ? calibration.lowestFreq > 0 : step === 2 ? calibration.highestFreq > 0 : step === 3 ? calibration.speakingLow > 0 : step === 4 ? calibration.comfortLow > 0 : true) : true);
  const choirSection = result ? VOICE_TYPE_RANGES.find(r => r.type === result.primary_voice_type)?.choirSection : null;

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-[fade-in_0.4s_ease-out]">
      {saveError && <div role="alert" className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">{saveError}</div>}
      <div className="text-center">
        <h1 className={`font-[family-name:var(--font-display)] text-2xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>Voice Calibration</h1>
        <p className={`text-sm mt-1 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Guided wizard to discover your voice profile</p>
      </div>
      <div className="flex items-center gap-2 px-4">
        {STEPS.slice(0,5).map((s, i) => (
          <div key={s.step} className="flex-1 flex items-center gap-2">
            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-colors duration-300 ${step > s.step ? 'bg-green-500 text-white' : step === s.step ? 'bg-primary-600 text-white' : isDark ? 'bg-gray-800 text-gray-500' : 'bg-gray-200 text-gray-400'}`}>
              {step > s.step ? <CheckCircle className="w-4 h-4" /> : s.step}
            </div>
            {i < 4 && <div className={`flex-1 h-0.5 rounded transition-colors duration-300 ${step > s.step ? 'bg-green-500' : isDark ? 'bg-gray-800' : 'bg-gray-200'}`} />}
          </div>
        ))}
      </div>
      <div className={`rounded-2xl p-6 transition-colors duration-300 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-lg'}`}>
        <div className="text-center mb-6">
          <div className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-primary-400' : 'text-primary-600'}`}>Step {cs.step} of 6</div>
          <h2 className={`font-[family-name:var(--font-display)] text-xl font-bold mt-2 ${isDark ? 'text-white' : 'text-gray-900'}`}>{cs.title}</h2>
          <p className={`text-sm mt-2 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>{cs.description}</p>
          <p className={`text-xs mt-1 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{cs.instruction}</p>
        </div>
        {(audio.error || issues.length > 0) && (
          <div role="alert" className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-sm text-red-500 mb-4 space-y-1">
            {audio.error && <div>{audio.error.userMessage}</div>}
            {issues.map((m) => <div key={m}>{m}</div>)}
          </div>
        )}
        {take && step <= 4 && !isRecording && (
          <div className={`rounded-lg px-4 py-2 text-xs mb-4 text-center ${isDark ? 'bg-green-500/10 text-green-400' : 'bg-green-50 text-green-700'}`}>
            Measured {take.validCount} clear readings over {(take.durationMs / 1000).toFixed(1)} s{take.stabilityScore !== null ? ` · steadiness ${take.stabilityScore}%` : ''}. Record again to replace it.
          </div>
        )}
        {step <= 4 && (
          <div className="flex justify-center">
            <button onClick={isRecording ? stopRecording : startRecording} disabled={audio.isStarting} aria-pressed={isRecording} className={`flex items-center gap-2 rounded-full px-8 py-3 font-medium text-sm transition-all duration-200 ${isRecording ? 'bg-red-500/10 text-red-500 border border-red-500/30 hover:bg-red-500/20 animate-pulse' : 'bg-primary-600 text-white hover:bg-primary-700 shadow-lg'}`}>
              {isRecording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              {audio.isStarting ? 'Starting…' : isRecording ? 'Stop Recording' : 'Start Recording'}
            </button>
          </div>
        )}
        {step === 5 && (
          <div className={`rounded-xl p-4 space-y-2 ${isDark ? 'bg-gray-800' : 'bg-gray-50'}`}>
            {[['Lowest Note', calibration.lowestFreq > 0 ? `${calibration.lowestFreq.toFixed(1)} Hz` : 'Not recorded'],
              ['Highest Note', calibration.highestFreq > 0 ? `${calibration.highestFreq.toFixed(1)} Hz` : 'Not recorded'],
              ['Speaking Range', calibration.speakingLow > 0 ? `${calibration.speakingLow.toFixed(0)} - ${calibration.speakingHigh.toFixed(0)} Hz` : 'Not recorded'],
              ['Comfort Zone', calibration.comfortLow > 0 ? `${calibration.comfortLow.toFixed(0)} - ${calibration.comfortHigh.toFixed(0)} Hz` : 'Not recorded'],
            ].map(([l,v]) => (
              <div key={l} className="flex justify-between text-sm">
                <span className={isDark ? 'text-gray-400' : 'text-gray-500'}>{l}</span>
                <span className={`font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>{v}</span>
              </div>
            ))}
          </div>
        )}
        {step === 6 && result && (
          <div className="space-y-4 animate-[slide-up_0.5s_ease-out]">
            <div className="text-center">
              <div className="text-4xl font-[family-name:var(--font-display)] font-bold text-primary-500">{result.primary_voice_type}</div>
              {result.secondary_voice_type && <div className={`text-lg mt-1 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Secondary: {result.secondary_voice_type}</div>}
              <div className="mt-3"><span className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold ${result.confidence_score >= 80 ? 'bg-green-500/10 text-green-500' : result.confidence_score >= 50 ? 'bg-yellow-500/10 text-yellow-500' : 'bg-red-500/10 text-red-500'}`}>Heuristic match score: {result.confidence_score}%</span></div>
              <p className={`text-xs mt-3 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>This is an automated estimate from one recording session, based on simple range rules. It is not a probability, a clinical diagnosis or a replacement for a voice teacher. Retake it any time.</p>
              {warnings.map((w) => <p key={w} className="text-xs mt-2 text-yellow-500">{w}</p>)}
              {comparison && (
                <div className={`mt-4 rounded-lg p-3 text-sm ${isDark ? 'bg-gray-800 text-gray-300' : 'bg-gray-50 text-gray-700'}`} data-testid="comparison">
                  <div className="font-medium mb-1">Compared with your previous assessment</div>
                  <ul className="list-disc pl-5 space-y-0.5">{comparison.lines.map((l) => <li key={l}>{l}</li>)}</ul>
                  <p className={`text-xs mt-2 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{comparison.caveat}</p>
                </div>
              )}
              {saved === 'queued' && <p className={`text-xs mt-2 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>Saved on this device and syncing to your account.</p>}
              <button onClick={retake} className={`mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${isDark ? 'text-gray-300 hover:bg-gray-800' : 'text-gray-600 hover:bg-gray-100'}`}><RotateCcw className="w-3.5 h-3.5" aria-hidden /> Retake calibration</button>
            </div>
            <div className={`rounded-xl p-4 space-y-2 ${isDark ? 'bg-gray-800' : 'bg-gray-50'}`}>
              {[['Range', `${result.lowest_note} - ${result.highest_note}`], ['Tessitura', `${result.tessitura_low} - ${result.tessitura_high}`], ['Choir Section', choirSection || 'Tenor']].map(([l,v]) => (
                <div key={l} className="flex justify-between text-sm">
                  <span className={isDark ? 'text-gray-400' : 'text-gray-500'}>{l}</span>
                  <span className={`font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>{v}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between">
        <button onClick={prevStep} disabled={step === 1 || busy} className={`flex items-center gap-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors duration-200 disabled:opacity-30 ${isDark ? 'text-gray-400 hover:bg-gray-800' : 'text-gray-600 hover:bg-gray-100'}`}>
          <ChevronLeft className="w-4 h-4" /> Back
        </button>
        {step < 6 && (
          <button onClick={nextStep} disabled={!canProceed} className="flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 text-sm font-medium transition-colors duration-200 disabled:opacity-50">
            Next <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}
