/** Encodes mono samples as a 16-bit PCM WAV file, which every media player can open. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string) =>
    [...text].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)))
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return bytes
}

export interface DecodedWav {
  /** Mono samples from -1 to 1; stereo and multichannel files are averaged. */
  samples: Float32Array
  sampleRate: number
}

const PCM = 1
const FLOAT = 3
const EXTENSIBLE = 0xfffe

/**
 * Decodes a WAV file: 8, 16, 24 or 32-bit integer PCM, or 32-bit float, as written by the
 * run export, Audacity, GarageBand and most audio interfaces. Chunks other than "fmt " and
 * "data" (such as "LIST" metadata) are skipped.
 */
export function decodeWav(bytes: Uint8Array): DecodedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (offset: number) =>
    String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 4, bytes.length)))
  if (bytes.length < 12 || text(0) !== 'RIFF' || text(8) !== 'WAVE') {
    throw new Error('Not a WAV file.')
  }

  let format: { code: number; channels: number; sampleRate: number; bits: number } | null = null
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = text(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      let code = view.getUint16(body, true)
      // WAVE_FORMAT_EXTENSIBLE keeps the real format in the first two bytes of its GUID.
      if (code === EXTENSIBLE && size >= 26) code = view.getUint16(body + 24, true)
      format = {
        code,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      }
    } else if (id === 'data') {
      if (!format) throw new Error('The WAV file has no format chunk before its data.')
      const length = Math.min(size, bytes.length - body)
      return { samples: readSamples(view, body, length, format), sampleRate: format.sampleRate }
    }
    offset = body + size + (size % 2) // Chunks are padded to an even length.
  }
  throw new Error('The WAV file has no audio data.')
}

function readSamples(
  view: DataView,
  start: number,
  length: number,
  format: { code: number; channels: number; bits: number },
): Float32Array {
  const { code, channels, bits } = format
  const width = bits / 8
  const read = sampleReader(view, code, bits)
  if (!read || channels < 1) {
    throw new Error(`Unsupported WAV format (format ${code}, ${bits}-bit). Export 16-bit PCM.`)
  }

  const frameBytes = width * channels
  const frames = Math.floor(length / frameBytes)
  const mono = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += read(start + i * frameBytes + c * width)
    mono[i] = sum / channels
  }
  return mono
}

/** Reads one sample, scaled to -1..1, from a byte offset; null for unsupported formats. */
function sampleReader(view: DataView, code: number, bits: number): ((at: number) => number) | null {
  if (code === FLOAT && bits === 32) return (at) => view.getFloat32(at, true)
  if (code !== PCM) return null
  if (bits === 8) return (at) => (view.getUint8(at) - 128) / 128
  if (bits === 16) return (at) => view.getInt16(at, true) / 0x8000
  if (bits === 24) {
    return (at) =>
      (view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16)) / 0x800000
  }
  if (bits === 32) return (at) => view.getInt32(at, true) / 0x80000000
  return null
}
