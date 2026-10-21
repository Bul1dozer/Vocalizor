import { NOTE_NAMES, type PitchReading } from '../types';
import { centsBetween } from './pitchMath';

const A4_FREQ = 440.0;
const NOTES_PER_OCTAVE = 12;
const C0_FREQ = A4_FREQ * Math.pow(2, -4.75);

export function frequencyToNote(freq: number): { note: string; octave: number; accuracy: number } {
  if (freq <= 0) return { note: '--', octave: 0, accuracy: 0 };
  const noteNum = NOTES_PER_OCTAVE * Math.log2(freq / C0_FREQ);
  const roundedNote = Math.round(noteNum);
  const octave = Math.floor(roundedNote / NOTES_PER_OCTAVE);
  const noteIndex = ((roundedNote % NOTES_PER_OCTAVE) + NOTES_PER_OCTAVE) % NOTES_PER_OCTAVE;
  const noteName = NOTE_NAMES[noteIndex] || '--';
  const accuracy = Math.round((1 - Math.abs(noteNum - roundedNote)) * 100);
  return { note: noteName, octave, accuracy };
}

export function noteToFrequency(note: string, octave: number): number {
  const noteIndex = NOTE_NAMES.indexOf(note as typeof NOTE_NAMES[number]);
  if (noteIndex === -1) return 0;
  return C0_FREQ * Math.pow(2, (octave * NOTES_PER_OCTAVE + noteIndex) / NOTES_PER_OCTAVE);
}

export class YinPitchDetector {
  private sampleRate: number;
  private bufferSize: number;
  private threshold: number;
  private probabilityThreshold: number;

  constructor(sampleRate = 44100, bufferSize = 2048, threshold = 0.15, probabilityThreshold = 0.1) {
    this.sampleRate = sampleRate;
    this.bufferSize = bufferSize;
    this.threshold = threshold;
    this.probabilityThreshold = probabilityThreshold;
  }

  detect(float32Array: Float32Array<ArrayBuffer>): PitchReading | null {
    const bufferSize = this.bufferSize;
    if (float32Array.length < bufferSize) return null;
    const halfBuffer = Math.floor(bufferSize / 2);
    const yinBuffer = new Float32Array(halfBuffer);
    for (let i = 0; i < halfBuffer; i++) yinBuffer[i] = 0;

    for (let tau = 0; tau < halfBuffer; tau++) {
      for (let i = 0; i < halfBuffer; i++) {
        const delta = float32Array[i] - float32Array[i + tau];
        yinBuffer[tau] += delta * delta;
      }
    }

    yinBuffer[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau < halfBuffer; tau++) {
      runningSum += yinBuffer[tau];
      yinBuffer[tau] = yinBuffer[tau] * tau / runningSum;
    }

    let tau = 2;
    while (tau < halfBuffer) {
      if (yinBuffer[tau] < this.threshold) {
        while (tau + 1 < halfBuffer && yinBuffer[tau + 1] < yinBuffer[tau]) tau++;
        break;
      }
      tau++;
    }
    if (tau >= halfBuffer) return null;

    let betterTau: number;
    const x0 = tau < 1 ? tau : tau - 1;
    const x2 = tau + 1 < halfBuffer ? tau + 1 : tau;
    if (x0 === tau) betterTau = yinBuffer[tau] <= yinBuffer[x2] ? tau : x2;
    else if (x2 === tau) betterTau = yinBuffer[tau] <= yinBuffer[x0] ? tau : x0;
    else {
      const s0 = yinBuffer[x0], s1 = yinBuffer[tau], s2 = yinBuffer[x2];
      const denom = 2 * (2 * s1 - s2 - s0);
      betterTau = denom === 0 ? tau : tau + (s2 - s0) / denom;
    }

    const probability = 1 - yinBuffer[tau];
    if (probability < this.probabilityThreshold) return null;
    const frequency = this.sampleRate / betterTau;
    if (frequency < 50 || frequency > 1500) return null;

    const { note, octave, accuracy } = frequencyToNote(frequency);
    const cents = centsBetween(frequency, noteToFrequency(note, octave));
    return { frequency: Math.round(frequency * 100) / 100, note, octave, accuracy, cents, clarity: probability, timestamp: Date.now() };
  }
}
