/**
 * Records the short clip the instrument detector listens to (user story #89): it waits for the
 * first sound, then keeps DETECT_SECONDS of audio from there. Silence before the player starts
 * doesn't count toward the clip.
 *
 * push() runs on every microphone block, so it only copies samples into a buffer allocated once.
 */

/** Seconds of sound the detector classifies; the acceptance criterion allows at most 5. */
export const DETECT_SECONDS = 4
/**
 * A block whose loudest sample reaches this (dBFS) starts the clip. The level meter calls a
 * peak below -55 dB "no signal", so anything it would show as playing starts the clip.
 * Background noise can start it too; the classifier itself then says "not sure".
 */
export const START_PEAK_DB = -50

export class ClipRecorder {
  private readonly buffer: Float32Array
  private length = 0
  private started = false
  private readonly startPeak: number
  private loudest = 0

  constructor(sampleRate: number, seconds = DETECT_SECONDS, startDb = START_PEAK_DB) {
    this.buffer = new Float32Array(Math.round(sampleRate * seconds))
    this.startPeak = 10 ** (startDb / 20)
  }

  /** Adds one block of samples; returns true once the clip is full. */
  push(samples: Float32Array): boolean {
    if (this.isFull) return true
    if (!this.started) {
      let peak = 0
      for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
      this.loudest = Math.max(this.loudest, peak)
      if (peak < this.startPeak) return false
      this.started = true
    }
    const count = Math.min(samples.length, this.buffer.length - this.length)
    this.buffer.set(samples.subarray(0, count), this.length)
    this.length += count
    return this.isFull
  }

  /** The loudest peak heard while waiting for the first sound, in dBFS; -Infinity if none. */
  get loudestDb(): number {
    return 20 * Math.log10(this.loudest)
  }

  get hasStarted(): boolean {
    return this.started
  }

  get isFull(): boolean {
    return this.length === this.buffer.length
  }

  /** 0-1: how much of the clip has been recorded. */
  get progress(): number {
    return this.length / this.buffer.length
  }

  /** The audio recorded so far. */
  clip(): Float32Array {
    return this.buffer.subarray(0, this.length)
  }
}

/** Why nothing started the clip, from the loudest level heard, so the player knows what to fix. */
export function nothingHeardMessage(loudestDb: number): string {
  if (!Number.isFinite(loudestDb) || loudestDb < -90) {
    return (
      'I didn’t hear anything: no sound is reaching the browser from this input. Check the ' +
      'input picked above, or try “Check input level”.'
    )
  }
  return (
    `I didn’t hear anything loud enough (loudest was ${Math.round(loudestDb)} dB; playing ` +
    `needs about ${START_PEAK_DB} dB). Play louder, move closer to the microphone, or turn up ` +
    `the input gain.`
  )
}
