import type { VoiceAssessment } from '../types';

export interface AssessmentComparison {
  voiceTypeChanged: boolean; previousType: string; currentType: string;
  /** one plain-language line per measurement */
  lines: string[];
  /** always shown: a different result is not necessarily a different voice */
  caveat: string;
}

export const COMPARISON_CAVEAT = 'Results can differ because of a different microphone, room, warm-up or recording technique, not only your voice. Compare several sessions before drawing conclusions.';
/** changes smaller than this are described as "about the same" */
export const SAME_WITHIN_SEMITONES = 1;

const semitones = (from: number, to: number) => 12 * Math.log2(to / from);

function describe(label: string, from: number, to: number): string {
  if (!(from > 0) || !(to > 0)) return `${label}: not comparable`;
  const d = semitones(from, to);
  if (Math.abs(d) < SAME_WITHIN_SEMITONES) return `${label}: about the same`;
  const n = Math.round(Math.abs(d) * 10) / 10;
  return `${label}: ${n} semitone${n === 1 ? '' : 's'} ${d > 0 ? 'higher' : 'lower'} than last time`;
}

/** Compares a new assessment with the previous one. Describes differences; never claims improvement. */
export function compareAssessments(previous: VoiceAssessment, current: VoiceAssessment): AssessmentComparison {
  const lines = [
    describe('Lowest note', previous.lowest_freq, current.lowest_freq),
    describe('Highest note', previous.highest_freq, current.highest_freq),
    describe('Comfortable range, bottom', previous.comfort_zone_low, current.comfort_zone_low),
    describe('Comfortable range, top', previous.comfort_zone_high, current.comfort_zone_high),
  ];
  const ds = current.stability_score - previous.stability_score;
  lines.push(Math.abs(ds) < 5 ? 'Steadiness: about the same' : `Steadiness: ${Math.abs(Math.round(ds))} points ${ds > 0 ? 'higher' : 'lower'} than last time`);
  const changed = previous.primary_voice_type !== current.primary_voice_type;
  lines.push(changed ? `Suggested voice type changed from ${previous.primary_voice_type} to ${current.primary_voice_type}` : `Suggested voice type is unchanged (${current.primary_voice_type})`);
  return { voiceTypeChanged: changed, previousType: previous.primary_voice_type, currentType: current.primary_voice_type, lines, caveat: COMPARISON_CAVEAT };
}
