import { YinPitchDetector } from './pitchDetector';
import type { PitchReading } from '../types';

export type AudioErrorCode =
  | 'unsupported' | 'permission-denied' | 'no-device' | 'device-in-use' | 'device-lost'
  | 'context-failed' | 'processing-failed' | 'already-running' | 'cancelled' | 'unknown';

const USER_MESSAGES: Record<AudioErrorCode, string> = {
  'unsupported': 'This browser does not support microphone audio processing. Try a recent Chrome, Edge, Firefox or Safari.',
  'permission-denied': 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.',
  'no-device': 'No microphone was found. Connect one and try again.',
  'device-in-use': 'The microphone could not be opened. Another app may be using it. Close it and try again.',
  'device-lost': 'The microphone was disconnected or stopped. Reconnect it and start again.',
  'context-failed': 'Audio could not be started on this device. Reload the page and try again.',
  'processing-failed': 'Pitch analysis stopped because of an unexpected error. Please start again.',
  'already-running': 'The microphone is already active.',
  'cancelled': 'Microphone start was cancelled.',
  'unknown': 'The microphone could not be started. Please try again.',
};

export class AudioError extends Error {
  readonly code: AudioErrorCode;
  readonly userMessage: string;
  constructor(code: AudioErrorCode, cause?: unknown) {
    super(`${code}${cause instanceof Error ? `: ${cause.name}: ${cause.message}` : ''}`);
    this.name = 'AudioError';
    this.code = code;
    this.userMessage = USER_MESSAGES[code];
    this.cause = cause;
  }
}

export function classifyMediaError(e: unknown): AudioError {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return new AudioError('permission-denied', e);
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return new AudioError('no-device', e);
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return new AudioError('device-in-use', e);
  return new AudioError('unknown', e);
}

type AudioContextCtor = typeof AudioContext;
const getAudioContextCtor = (): AudioContextCtor | undefined =>
  (globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }).AudioContext ??
  (globalThis as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;

const STABILITY_WINDOW = 10;
/** A pause longer than this ends the previous note: stability must not blend two notes together. */
const STABILITY_GAP_MS = 250;

export interface StartOptions { onError?: (e: AudioError) => void }

/**
 * Owns exactly one microphone stream + AudioContext + animation loop.
 * Lifecycle rules: start() is rejected while active; stop() is idempotent, cancels an in-flight start,
 * and releases every resource (tracks, nodes, context, animation frame, listeners).
 */
export class AudioProcessor {
  private state: 'idle' | 'starting' | 'running' = 'idle';
  private generation = 0;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private detector: YinPitchDetector = new YinPitchDetector();
  private animFrameId: number | null = null;
  private dataArray: Float32Array<ArrayBuffer> = new Float32Array(0);
  private onPitch: ((reading: PitchReading | null) => void) | null = null;
  private onError: ((e: AudioError) => void) | undefined;
  private stabilityBuffer: PitchReading[] = [];
  private trackCleanups: Array<() => void> = [];

  async start(onPitch: (reading: PitchReading | null) => void, options: StartOptions = {}): Promise<void> {
    if (this.state !== 'idle') throw new AudioError('already-running');
    const Ctor = getAudioContextCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) throw new AudioError('unsupported');

    this.state = 'starting';
    const gen = ++this.generation;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    const releaseLocal = () => {
      try { source?.disconnect(); } catch { /* already disconnected */ }
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    };

    try {
      // Ask for the microphone FIRST so a denial never leaves an AudioContext behind.
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: 44100 },
        });
      } catch (e) { throw classifyMediaError(e); }
      if (gen !== this.generation) throw new AudioError('cancelled');

      try {
        ctx = new Ctor();
        if (ctx.state === 'suspended') await ctx.resume();
        source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0;
        source.connect(analyser);
        if (gen !== this.generation) throw new AudioError('cancelled');

        this.audioContext = ctx; this.stream = stream; this.source = source; this.analyser = analyser;
        this.dataArray = new Float32Array(analyser.fftSize);
      } catch (e) {
        throw e instanceof AudioError ? e : new AudioError('context-failed', e);
      }

      this.detector = new YinPitchDetector(ctx.sampleRate);
      this.stabilityBuffer = [];
      this.onPitch = onPitch; this.onError = options.onError;
      this.attachDeviceListeners(stream, ctx);
      this.state = 'running';
      this.animFrameId = requestAnimationFrame(this.analyze);
    } catch (e) {
      // Nothing is stored on `this` until success, but a concurrent stop() may have cleaned already.
      releaseLocal();
      if (stream && this.stream === stream) this.stop();
      if (gen === this.generation) this.state = 'idle';
      throw e instanceof AudioError ? e : new AudioError('unknown', e);
    }
  }

  private attachDeviceListeners(stream: MediaStream, ctx: AudioContext) {
    for (const track of stream.getTracks()) {
      const onEnded = () => this.fail(new AudioError('device-lost'));
      track.addEventListener?.('ended', onEnded);
      this.trackCleanups.push(() => track.removeEventListener?.('ended', onEnded));
    }
    const onState = () => {
      if (this.state !== 'running') return;
      if (ctx.state === 'closed') this.fail(new AudioError('context-failed'));
      else if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        ctx.resume().catch((e) => this.fail(new AudioError('context-failed', e)));
      }
    };
    ctx.addEventListener?.('statechange', onState);
    this.trackCleanups.push(() => ctx.removeEventListener?.('statechange', onState));
  }

  private analyze = () => {
    if (this.state !== 'running' || !this.analyser) return;
    try {
      this.analyser.getFloatTimeDomainData(this.dataArray);
      const reading = this.detector.detect(this.dataArray);
      if (reading) {
        const last = this.stabilityBuffer[this.stabilityBuffer.length - 1];
        if (last && reading.timestamp - last.timestamp > STABILITY_GAP_MS) this.stabilityBuffer = [];
        this.stabilityBuffer.push(reading);
        if (this.stabilityBuffer.length > STABILITY_WINDOW) this.stabilityBuffer.shift();
        reading.stability = this.calculateStability(); // never overwrites `accuracy`
      }
      this.onPitch?.(reading);
    } catch (e) {
      this.fail(new AudioError('processing-failed', e));
      return;
    }
    this.animFrameId = requestAnimationFrame(this.analyze);
  };

  /** 0..100 from pitch variation over recent voiced frames; undefined until there are enough frames to measure. */
  private calculateStability(): number | undefined {
    if (this.stabilityBuffer.length < 3) return undefined;
    const freqs = this.stabilityBuffer.map((r) => r.frequency);
    const mean = freqs.reduce((a, b) => a + b, 0) / freqs.length;
    const variance = freqs.reduce((a, b) => a + (b - mean) ** 2, 0) / freqs.length;
    const cv = Math.sqrt(variance) / mean;
    return Math.max(0, Math.min(100, Math.round((1 - cv * 5) * 100)));
  }

  private fail(error: AudioError) {
    const cb = this.onError;
    this.stop();
    if (import.meta.env.DEV) console.warn('[Vocalizor/audio]', error.code, error.cause ?? '');
    cb?.(error);
  }

  /** Idempotent. Also cancels a start() still waiting for the permission prompt. */
  stop(): void {
    this.generation++;
    this.state = 'idle';
    if (this.animFrameId !== null) { cancelAnimationFrame(this.animFrameId); this.animFrameId = null; }
    this.trackCleanups.forEach((fn) => fn()); this.trackCleanups = [];
    try { this.source?.disconnect(); } catch { /* already disconnected */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    const ctx = this.audioContext;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    this.source = null; this.stream = null; this.audioContext = null; this.analyser = null;
    this.onPitch = null; this.onError = undefined; this.stabilityBuffer = [];
  }

  isActive(): boolean { return this.state === 'running'; }

  getFrequencyData(): Float32Array {
    if (!this.analyser) return new Float32Array(0);
    const data = new Float32Array(this.analyser.frequencyBinCount);
    this.analyser.getFloatFrequencyData(data);
    return data;
  }
}
