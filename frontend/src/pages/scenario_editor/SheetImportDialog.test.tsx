/**
 * User story #28: importing sheet music from the editor -- progress, cancelling, a failure
 * with a suggestion and a retry, and a success that opens as an unsaved, highlighted draft.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cancelImportJob,
  followImportJob,
  startSheetImport,
  validateSheetFile,
} from '@/lib/import/sheetImage'
import type { ImportJobView } from '@/lib/import/sheetImage'
import { saveScenarioDraft } from '@/lib/scenarios/store'
import { EditorPanel } from '@/pages/scenario_editor/EditorPanel'
import { SheetImportDialog } from '@/pages/scenario_editor/SheetImportDialog'
import { renderWithAuth, signedIn } from '@/test/render'

vi.mock('@/lib/import/sheetImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/import/sheetImage')>()),
  validateSheetFile: vi.fn(async () => 'png'),
  startSheetImport: vi.fn(),
  followImportJob: vi.fn(),
  cancelImportJob: vi.fn(async () => undefined),
}))

vi.mock('@/lib/scenarios/store', () => ({
  loadScenario: vi.fn(),
  saveScenarioDraft: vi.fn(),
  ScenarioConflictError: class extends Error {},
}))

const NOTES = [
  { index: 0, midiPitch: 60, startBeat: 0, durationBeats: 1, velocity: 80 },
  { index: 1, midiPitch: 62, startBeat: 1, durationBeats: 1, velocity: 80 },
  { index: 2, midiPitch: 64, startBeat: 2, durationBeats: 1, velocity: 80 },
]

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

const SUCCEEDED = job({
  state: 'succeeded',
  progress: 1,
  result: {
    chart: {
      keySignature: 1,
      tempoMap: [{ atBeat: 0, bpm: 120, timeSigNum: 3, timeSigDen: 4 }],
      parts: [{ partId: 'lead', name: 'Lead', instrument: 'piano', notes: NOTES }],
    },
    flaggedNoteIndices: [1],
    warnings: ["Tempo markings aren't read from images yet, so the tempo is set to 120 BPM."],
    pageCount: 1,
  },
})

const PAGE = new File(['png'], 'etude.png', { type: 'image/png' })

beforeEach(() => {
  vi.mocked(startSheetImport).mockReset().mockResolvedValue(job())
  vi.mocked(followImportJob).mockReset()
  vi.mocked(cancelImportJob).mockClear()
  vi.mocked(validateSheetFile).mockClear()
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:etude')
  globalThis.URL.revokeObjectURL = vi.fn()
})

describe('SheetImportDialog', () => {
  it('says what is out of scope', () => {
    render(<SheetImportDialog onImported={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByText(/Handwritten music, several voices or staves/)).toBeInTheDocument()
  })

  it('shows progress while the file is read, and can cancel', async () => {
    const user = userEvent.setup()
    vi.mocked(followImportJob).mockImplementation(async (_id, onUpdate) => {
      onUpdate(job({ state: 'running', progress: 0.4 }))
      return new Promise(() => {})
    })
    render(<SheetImportDialog onImported={vi.fn()} onClose={vi.fn()} />)

    await user.upload(screen.getByLabelText('Sheet music file'), PAGE)

    const bar = await screen.findByRole('progressbar', { name: 'Import progress' })
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '40'))
    expect(screen.getByText(/Reading the music/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancelImportJob).toHaveBeenCalledWith('job-1')
    expect(screen.getByRole('status')).toHaveTextContent('Import cancelled.')
  })

  it('explains a failure with a suggestion, and retries as a new attempt', async () => {
    const user = userEvent.setup()
    vi.mocked(followImportJob)
      .mockResolvedValueOnce(job({ state: 'failed', error: 'That page looks blank.' }))
      .mockResolvedValueOnce(SUCCEEDED)
    const onImported = vi.fn()
    render(<SheetImportDialog onImported={onImported} onClose={vi.fn()} />)

    await user.upload(screen.getByLabelText('Sheet music file'), PAGE)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('That page looks blank.')
    expect(alert).toHaveTextContent(/import MusicXML instead/)

    await user.click(screen.getByRole('button', { name: 'Try Again' }))
    await waitFor(() => expect(onImported).toHaveBeenCalled())
    expect(startSheetImport).toHaveBeenLastCalledWith(PAGE, 'job-1')
  })
})

describe('importing sheet music in the editor', () => {
  it('opens the result as an unsaved draft with unsure notes highlighted beside the original', async () => {
    const user = userEvent.setup()
    vi.mocked(followImportJob).mockResolvedValue(SUCCEEDED)
    renderWithAuth(<EditorPanel scenarioId={null} onSaved={vi.fn()} onStartNew={vi.fn()} />, {
      auth: signedIn(),
    })

    await user.click(screen.getByRole('button', { name: 'File' }))
    await user.click(screen.getByRole('button', { name: 'Import Sheet Music' }))
    await user.upload(screen.getByLabelText('Sheet music file'), PAGE)

    await screen.findByText(/Imported 3 notes from etude.png/)
    expect(screen.getByText(/tempo is set to 120 BPM/)).toBeInTheDocument()

    // Nothing is saved or published by an import.
    expect(saveScenarioDraft).not.toHaveBeenCalled()

    // The note the reader was unsure of is marked, and called out.
    const flagged = document.querySelectorAll('[data-flagged]')
    expect(flagged).toHaveLength(1)
    expect(flagged[0]).toHaveAttribute('title', expect.stringMatching(/check this note/))
    expect(screen.getByText(/1 note is outlined with dashes/)).toBeInTheDocument()

    // The original page sits beside the chart until hidden.
    const original = screen.getByRole('region', { name: 'Original sheet music' })
    expect(within(original).getByRole('img')).toHaveAttribute('src', 'blob:etude')
    await user.click(within(original).getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Original sheet music' })).not.toBeInTheDocument()

    // Key and meter came across with the notes.
    expect(screen.getByRole('button', { name: /Tempo & Key/ })).toHaveTextContent('3/4')
  })
})
