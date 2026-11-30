/**
 * Plays a quiet sine reference note. One AudioContext at a time; always closed on stop; the volume is capped.
 * Used for "hear the target note" in training and for the choir reference pitch (local to this device).
 */
type Ctor = typeof AudioContext;
const getCtor = (): Ctor | undefined =>
  (globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }).AudioContext ?? (globalThis as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;

export const REFERENCE_TONE_GAIN = 0.15;

export class ReferenceToneError extends Error {
  readonly userMessage: string;
  constructor(userMessage: string, cause?: unknown) { super(userMessage); this.name = 'ReferenceToneError'; this.userMessage = userMessage; this.cause = cause; }
}

export class ReferenceTone {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  isPlaying() { return this.osc !== null; }

  /** Starts the tone and resolves when it has started (not when it ends). Replaces any tone already playing. */
  async play(frequency: number, durationMs = 1200, onEnd?: () => void): Promise<void> {
    this.stop();
    if (!(frequency > 20 && frequency < 5000)) throw new ReferenceToneError('That note is outside the range that can be played.');
    const Audio = getCtor();
    if (!Audio) throw new ReferenceToneError('This browser cannot play audio.');
    const token = ++this.token;
    let ctx: AudioContext | null = null;
    try {
      ctx = new Audio();
      if (ctx.state === 'suspended') await ctx.resume();
      if (token !== this.token) { void ctx.close().catch(() => undefined); return; } // stopped while starting
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      const now = ctx.currentTime, dur = durationMs / 1000;
      osc.type = 'sine'; osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(REFERENCE_TONE_GAIN, now + 0.03);          // no click on start
      gain.gain.setValueAtTime(REFERENCE_TONE_GAIN, Math.max(now + 0.03, now + dur - 0.08));
      gain.gain.linearRampToValueAtTime(0, now + dur);                              // no click on end
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); this.ctx = ctx; this.osc = osc;
      this.timer = setTimeout(() => { this.stop(); onEnd?.(); }, durationMs);
    } catch (e) {
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
      if (e instanceof ReferenceToneError) throw e;
      throw new ReferenceToneError('The reference note could not be played on this device.', e);
    }
  }

  stop() {
    this.token++;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try { this.osc?.stop(); } catch { /* already stopped */ }
    try { this.osc?.disconnect(); } catch { /* already disconnected */ }
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    this.osc = null; this.ctx = null;
  }
}
