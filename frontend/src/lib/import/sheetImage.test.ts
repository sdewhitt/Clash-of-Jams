/**
 * User story #28: the client side of sheet music image import -- checking a file before it is
 * sent, following the job, and keeping track of the notes the reader was unsure of.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, apiFetch } from '@/lib/api'
import {
  SHEET_MAX_BYTES,
  describeSheetError,
  flaggedIndices,
  followImportJob,
  sheetImportFrom,
  sniffSheetType,
  startSheetImport,
  validateSheetFile,
} from '@/lib/import/sheetImage'
import type { ImportJobView } from '@/lib/import/sheetImage'
import { emptyChart } from '@/lib/schema/collections'

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: vi.fn(),
}))

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]

function file(name: string, head: number[], size = head.length) {
  const bytes = new Uint8Array(Math.max(size, head.length))
  bytes.set(head)
  return new File([bytes], name)
}

function job(overrides: Partial<ImportJobView> = {}): ImportJobView {
  return {
    id: 'job-1',
    ownerUid: 'user-1',
    source: 'sheet_image',
    sourceAssetId: '',
    state: 'queued',
    scenarioId: null,
    error: null,
    createdAt: '2026-12-01T00:00:00Z',
    completedAt: null,
    attempt: 1,
    retryOf: null,
    progress: 0,
    result: null,
    ...overrides,
  }
}

beforeEach(() => vi.mocked(apiFetch).mockReset())

describe('validateSheetFile', () => {
  it.each([
    ['score.pdf', PDF, 'pdf'],
    ['score.png', PNG, 'png'],
    ['score.jpg', JPEG, 'jpeg'],
    ['score.JPEG', JPEG, 'jpeg'],
  ])('accepts %s', async (name, head, kind) => {
    await expect(validateSheetFile(file(name, head))).resolves.toBe(kind)
  })

  it('rejects other types with a visible message', async () => {
    await expect(validateSheetFile(file('score.gif', [0x47, 0x49, 0x46]))).rejects.toThrow(
      /PDF, PNG or JPG/,
    )
    await expect(validateSheetFile(file('score.musicxml', [0x3c]))).rejects.toThrow(/PDF, PNG/)
  })

  it('rejects a renamed file by its contents', async () => {
    await expect(validateSheetFile(new File(['hello'], 'score.pdf'))).rejects.toThrow(
      /isn't a valid PDF/,
    )
  })

  it('rejects a file over 10 MB before sending it', async () => {
    await expect(validateSheetFile(file('big.png', PNG, SHEET_MAX_BYTES + 1))).rejects.toThrow(
      /up to 10 MB/,
    )
  })

  it('sniffs each type', () => {
    expect(sniffSheetType(new Uint8Array(PDF))).toBe('pdf')
    expect(sniffSheetType(new Uint8Array(PNG))).toBe('png')
    expect(sniffSheetType(new Uint8Array(JPEG))).toBe('jpeg')
    expect(sniffSheetType(new Uint8Array([1, 2, 3]))).toBe(null)
  })
})

describe('the import job', () => {
  it('uploads the file, naming the job a retry repeats', async () => {
    vi.mocked(apiFetch).mockResolvedValue(job())
    await startSheetImport(file('score.png', PNG), 'job-0')

    const [path, init] = vi.mocked(apiFetch).mock.calls[0]
    expect(path).toBe('/imports/sheet-image')
    const body = init?.body as FormData
    expect((body.get('file') as File).name).toBe('score.png')
    expect(body.get('retryOf')).toBe('job-0')
  })

  it('follows a job through queued and running to its end', async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce(job({ state: 'queued' }))
      .mockResolvedValueOnce(job({ state: 'running', progress: 0.5 }))
      .mockResolvedValueOnce(job({ state: 'succeeded', progress: 1 }))
    const states: string[] = []

    const finished = await followImportJob('job-1', (seen) => states.push(seen.state), {
      intervalMs: 0,
    })

    expect(states).toEqual(['queued', 'running', 'succeeded'])
    expect(finished?.state).toBe('succeeded')
  })

  it('stops following when cancelled', async () => {
    const controller = new AbortController()
    vi.mocked(apiFetch).mockImplementation(async () => {
      controller.abort()
      return job({ state: 'running' })
    })

    expect(await followImportJob('job-1', () => {}, { signal: controller.signal })).toBe(null)
  })
})

describe('results', () => {
  const chart = {
    ...emptyChart('piano'),
    parts: [
      {
        partId: 'lead',
        name: 'Lead',
        instrument: 'piano' as const,
        notes: [
          { index: 0, midiPitch: 60, startBeat: 0, durationBeats: 1, velocity: 80 },
          { index: 1, midiPitch: 62, startBeat: 1, durationBeats: 1, velocity: 80 },
          { index: 2, midiPitch: 64, startBeat: 2, durationBeats: 1, velocity: 80 },
        ],
      },
    ],
  }
  const succeeded = job({
    state: 'succeeded',
    result: { chart, flaggedNoteIndices: [1], warnings: ['Tempo set to 120 BPM.'], pageCount: 1 },
  })

  it('turns a finished job into a draft chart with its notes to check', () => {
    const imported = sheetImportFrom(succeeded)
    expect(imported.chart).toBe(chart)
    expect([...imported.flagged]).toEqual(['62@1'])
    expect(imported.warnings).toEqual(['Tempo set to 120 BPM.'])
  })

  it('keeps flags on the same notes after others are inserted before them', () => {
    const { flagged } = sheetImportFrom(succeeded)
    const edited = [{ midiPitch: 55, startBeat: 0 }, ...chart.parts[0].notes]
    expect([...flaggedIndices(edited, flagged)]).toEqual([2])
  })

  it('drops a flag once that note is changed', () => {
    const { flagged } = sheetImportFrom(succeeded)
    const moved = chart.parts[0].notes.map((note) =>
      note.index === 1 ? { ...note, midiPitch: 63 } : note,
    )
    expect(flaggedIndices(moved, flagged).size).toBe(0)
  })

  it('refuses an unfinished job', () => {
    expect(() => sheetImportFrom(job({ state: 'failed', error: 'Blank page.' }))).toThrow(
      'Blank page.',
    )
  })
})

describe('describeSheetError', () => {
  it('adds a suggestion to server messages that lack one', () => {
    expect(describeSheetError(new ApiError(415, 'That file type isn’t supported.'))).toMatch(
      /MusicXML/,
    )
  })

  it('leaves a message that already suggests MusicXML alone', () => {
    const message = 'No staves. Try a clearer scan, or import MusicXML instead.'
    expect(describeSheetError(new ApiError(400, message))).toBe(message)
  })

  it('passes a connection problem through unchanged', () => {
    const offline = new ApiError(0, 'Could not reach the server. Please try again.')
    expect(describeSheetError(offline)).toBe(offline.message)
  })
})
