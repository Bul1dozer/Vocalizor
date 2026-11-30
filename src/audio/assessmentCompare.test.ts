import { describe, it, expect } from 'vitest';
import { compareAssessments, COMPARISON_CAVEAT } from './assessmentCompare';
import { buildAssessment } from './classifier';
import type { VoiceAssessment } from '../types';

const make = (over: Partial<VoiceAssessment> = {}): VoiceAssessment => ({ ...buildAssessment('u', 130, 500, 200, 350, 160, 250, 200, 340, 70), ...over });

describe('compareAssessments', () => {
  it('reports identical results as about the same, never as progress', () => {
    const c = compareAssessments(make(), make());
    expect(c.lines.filter((l) => /about the same/.test(l)).length).toBeGreaterThanOrEqual(4);
    expect(c.voiceTypeChanged).toBe(false);
    expect(c.lines.join(' ')).not.toMatch(/improv|better|progress|worse/i);
  });
  it('measures range changes in semitones, with direction', () => {
    const c = compareAssessments(make({ highest_freq: 500 }), make({ highest_freq: 500 * 2 ** (3 / 12) }));
    expect(c.lines.find((l) => l.startsWith('Highest note'))).toBe('Highest note: 3 semitones higher than last time');
    const lower = compareAssessments(make({ lowest_freq: 130 }), make({ lowest_freq: 130 * 2 ** (-2 / 12) }));
    expect(lower.lines.find((l) => l.startsWith('Lowest note'))).toBe('Lowest note: 2 semitones lower than last time');
  });
  it('treats less than a semitone as the same and uses the singular for one semitone', () => {
    expect(compareAssessments(make({ lowest_freq: 130 }), make({ lowest_freq: 130 * 2 ** (0.5 / 12) })).lines[0]).toMatch(/about the same/);
    expect(compareAssessments(make({ lowest_freq: 130 }), make({ lowest_freq: 130 * 2 ** (1 / 12) })).lines[0]).toMatch(/1 semitone higher/);
  });
  it('reports a changed suggested voice type', () => {
    const c = compareAssessments(make({ primary_voice_type: 'Baritone' }), make({ primary_voice_type: 'Tenor' }));
    expect(c.voiceTypeChanged).toBe(true);
    expect(c.lines.at(-1)).toBe('Suggested voice type changed from Baritone to Tenor');
  });
  it('compares steadiness only when the difference is meaningful', () => {
    expect(compareAssessments(make({ stability_score: 70 }), make({ stability_score: 73 })).lines.find((l) => l.startsWith('Steadiness'))).toMatch(/about the same/);
    expect(compareAssessments(make({ stability_score: 70 }), make({ stability_score: 55 })).lines.find((l) => l.startsWith('Steadiness'))).toBe('Steadiness: 15 points lower than last time');
  });
  it('does not produce nonsense from missing or zero measurements', () => {
    const c = compareAssessments(make({ lowest_freq: 0 }), make());
    expect(c.lines[0]).toBe('Lowest note: not comparable');
  });
  it('always carries the caveat about microphones and rooms', () => { expect(compareAssessments(make(), make()).caveat).toBe(COMPARISON_CAVEAT); expect(COMPARISON_CAVEAT).toMatch(/microphone, room/); });
});
