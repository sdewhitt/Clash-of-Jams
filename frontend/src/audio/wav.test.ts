/**
 * User story #53: guitar takes are saved as WAV files and read back for testing, whichever
 * app recorded them.
 */
import { describe, expect, it } from 'vitest'

import { decodeWav, encodeWav } from './wav'

/** Builds a WAV file by hand, so the decoder is tested against more than our own encoder. */
function wav(args: {
  format: number
  channels: number
  bits: number
  frames: number[][]
  extraChunk?: boolean
  extensible?: boolean
}): Uint8Array {
  const width = args.bits / 8
  const data: number[] = []
  for (const frame of args.frames) {
    for (const value of frame) {
      const bytes = new Uint8Array(width)
      const view = new DataView(bytes.buffer)
      if (args.format === 3) view.setFloat32(0, value, true)
      else if (args.bits === 8) view.setUint8(0, Math.round(value * 128 + 128))
      else if (args.bits === 16) view.setInt16(0, Math.round(value * 0x7fff), true)
      else if (args.bits === 24) {
        const int = Math.round(value * 0x7fffff)
        view.setUint8(0, int & 0xff)
        view.setUint8(1, (int >> 8) & 0xff)
        view.setInt8(2, int >> 16)
      } else view.setInt32(0, Math.round(value * 0x7fffffff), true)
      data.push(...bytes)
    }
  }

  const chunks: number[] = []
  const ascii = (text: string) => [...text].map((ch) => ch.charCodeAt(0))
  const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]
  const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff]
  const fmt = [
    ...u16(args.extensible ? 0xfffe : args.format),
    ...u16(args.channels),
    ...u32(48000),
    ...u32(48000 * width * args.channels),
    ...u16(width * args.channels),
    ...u16(args.bits),
  ]
  if (args.extensible) fmt.push(...u16(22), ...u16(args.bits), ...u32(0), ...u16(args.format))
  while (args.extensible && fmt.length < 40) fmt.push(0)
  chunks.push(...ascii('fmt '), ...u32(fmt.length), ...fmt)
  if (args.extraChunk) chunks.push(...ascii('LIST'), ...u32(3), 1, 2, 3, 0) // Odd size: padded.
  chunks.push(...ascii('data'), ...u32(data.length), ...data)
  return Uint8Array.from([...ascii('RIFF'), ...u32(4 + chunks.length), ...ascii('WAVE'), ...chunks])
}

const STEREO = [
  [0.5, -0.5],
  [0.25, 0.75],
  [-1, -0.5],
]
const MONO_OF_STEREO = [0, 0.5, -0.75]

describe('decodeWav', () => {
  it('reads back what encodeWav writes', () => {
    const samples = Float32Array.from([0, 0.5, -0.5, 0.999, -1])
    const decoded = decodeWav(encodeWav(samples, 44100))

    expect(decoded.sampleRate).toBe(44100)
    expect([...decoded.samples].map((s) => +s.toFixed(3))).toEqual([0, 0.5, -0.5, 0.999, -1])
  })

  it.each([
    ['8-bit', 1, 8, 0.01],
    ['16-bit', 1, 16, 1e-4],
    ['24-bit', 1, 24, 1e-6],
    ['32-bit', 1, 32, 1e-6],
    ['32-bit float', 3, 32, 1e-6],
  ])('averages %s stereo down to mono', (_, format, bits, tolerance) => {
    const decoded = decodeWav(wav({ format, channels: 2, bits, frames: STEREO }))

    expect(decoded.sampleRate).toBe(48000)
    expect(decoded.samples).toHaveLength(3)
    decoded.samples.forEach((sample, i) =>
      expect(Math.abs(sample - MONO_OF_STEREO[i])).toBeLessThan(tolerance),
    )
  })

  it('skips metadata chunks, including their padding byte', () => {
    const decoded = decodeWav(
      wav({ format: 1, channels: 1, bits: 16, frames: [[0.5], [-0.5]], extraChunk: true }),
    )

    expect([...decoded.samples].map((s) => +s.toFixed(3))).toEqual([0.5, -0.5])
  })

  it('reads the extensible format interfaces often write', () => {
    const decoded = decodeWav(
      wav({ format: 1, channels: 2, bits: 24, frames: STEREO, extensible: true }),
    )

    expect([...decoded.samples].map((s) => +s.toFixed(3))).toEqual(MONO_OF_STEREO)
  })

  it('explains a file it cannot read', () => {
    expect(() => decodeWav(new TextEncoder().encode('ID3 an mp3 file'))).toThrow('Not a WAV file.')
    expect(() => decodeWav(wav({ format: 2, channels: 1, bits: 4, frames: [] }))).toThrow(
      /Export 16-bit PCM/,
    )
  })
})
