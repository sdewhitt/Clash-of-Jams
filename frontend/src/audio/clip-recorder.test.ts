import { describe, expect, it } from 'vitest'

import { ClipRecorder, nothingHeardMessage } from './clip-recorder'

const block = (value: number, length = 128) => new Float32Array(length).fill(value)

describe('ClipRecorder', () => {
  it('ignores silence before the first sound', () => {
    const recorder = new ClipRecorder(1000, 1)
    expect(recorder.loudestDb).toBe(-Infinity)
    expect(recorder.push(block(0))).toBe(false)
    expect(recorder.push(block(0.001))).toBe(false)
    expect(recorder.loudestDb).toBeCloseTo(-60)
    expect(recorder.hasStarted).toBe(false)
    expect(recorder.clip()).toHaveLength(0)

    recorder.push(block(0.5))
    expect(recorder.hasStarted).toBe(true)
    expect(recorder.clip()[0]).toBeCloseTo(0.5)
  })

  it('keeps exactly the clip length once sound starts, quiet parts included', () => {
    const recorder = new ClipRecorder(1000, 1)
    recorder.push(block(0.5))
    for (let i = 0; i < 6; i++) recorder.push(block(0))
    expect(recorder.isFull).toBe(false)
    expect(recorder.progress).toBeCloseTo(896 / 1000)
    expect(recorder.push(block(0.5))).toBe(true)
    expect(recorder.clip()).toHaveLength(1000)
    expect(recorder.push(block(0.5))).toBe(true)
    expect(recorder.clip()).toHaveLength(1000)
  })

  it('starts on a quiet but real signal (peak just above -50 dBFS)', () => {
    const recorder = new ClipRecorder(1000, 1)
    const quiet = new Float32Array(128)
    quiet[64] = 10 ** (-49 / 20) // one peak; the block's RMS is far lower
    recorder.push(quiet)
    expect(recorder.hasStarted).toBe(true)
  })
})

describe('nothingHeardMessage', () => {
  it('says no sound reached the browser when the input is dead silent', () => {
    expect(nothingHeardMessage(-Infinity)).toMatch(/no sound is reaching the browser/)
    expect(nothingHeardMessage(-120)).toMatch(/no sound is reaching the browser/)
  })

  it('reports the level when sound was too quiet', () => {
    expect(nothingHeardMessage(-57.4)).toMatch(/loudest was -57 dB; playing needs about -50 dB/)
  })
})
