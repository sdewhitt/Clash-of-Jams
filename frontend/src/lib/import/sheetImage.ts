/**
 * Sheet music image import (user story #28): send a PDF, PNG or JPG to the backend's reader,
 * follow the job until it finishes, and turn its result into something the editor can open.
 *
 * The file goes to POST /imports/sheet-image and is never stored, so a retry uploads it again
 * and names the job it retries. The parsed chart comes back as an unsaved draft; notes the
 * reader was unsure of are identified by pitch and onset, which keeps them findable while the
 * author edits around them.
 */
import { ApiError, apiFetch } from '@/lib/api'
import type { ImportJob, NoteChart } from '@/lib/schema/types'

export const SHEET_ACCEPT = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'

/** Mirrors MAX_UPLOAD_BYTES and MAX_PAGES in backend/app/services/omr/loading.py. */
export const SHEET_MAX_BYTES = 10 * 1024 * 1024
export const SHEET_MAX_PAGES = 10

export const SHEET_SCOPE_NOTE =
  'Works best on clean, printed music with one staff. Handwritten music, several voices or ' +
  'staves, and tablature are not supported yet.'

export const SHEET_SUGGESTION =
  'Try a clearer, straight-on scan of printed music, or import MusicXML instead.'

const EXTENSIONS: Record<string, 'pdf' | 'png' | 'jpeg'> = {
  pdf: 'pdf',
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
}

export class SheetImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SheetImportError'
  }
}

/** The kind a file's first bytes name. */
export function sniffSheetType(head: Uint8Array): 'pdf' | 'png' | 'jpeg' | null {
  const starts = (bytes: number[]) => bytes.every((byte, i) => head[i] === byte)
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf' // %PDF-
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (starts([0xff, 0xd8, 0xff])) return 'jpeg'
  return null
}

/** Checks a picked file before it is sent; the server checks again, and counts PDF pages. */
export async function validateSheetFile(file: File): Promise<'pdf' | 'png' | 'jpeg'> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  const kind = EXTENSIONS[extension]
  if (!kind) {
    throw new SheetImportError('Upload sheet music as a PDF, PNG or JPG.')
  }
  if (file.size > SHEET_MAX_BYTES) {
    throw new SheetImportError(
      `That file is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Sheet music uploads can be up ` +
        `to ${SHEET_MAX_BYTES / (1024 * 1024)} MB.`,
    )
  }
  if (sniffSheetType(new Uint8Array(await file.slice(0, 8).arrayBuffer())) !== kind) {
    throw new SheetImportError(`That file isn't a valid ${extension.toUpperCase()}.`)
  }
  return kind
}

/** The job as the API returns it: timestamps are ISO strings, not Firestore Timestamps. */
export type ImportJobView = Omit<ImportJob, 'createdAt' | 'completedAt'> & {
  createdAt: string
  completedAt: string | null
}

export async function startSheetImport(file: File, retryOf?: string | null) {
  const body = new FormData()
  body.append('file', file, file.name)
  if (retryOf) body.append('retryOf', retryOf)
  return apiFetch<ImportJobView>('/imports/sheet-image', { method: 'POST', body })
}

export function getImportJob(jobId: string) {
  return apiFetch<ImportJobView>(`/imports/${jobId}`)
}

export function cancelImportJob(jobId: string) {
  return apiFetch<ImportJobView>(`/imports/${jobId}/cancel`, { method: 'POST' })
}

export function isFinished(job: Pick<ImportJobView, 'state'>) {
  return job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled'
}

/**
 * Polls a job until it finishes, reporting each state on the way. Stops early, without
 * throwing, when `signal` aborts.
 */
export async function followImportJob(
  jobId: string,
  onUpdate: (job: ImportJobView) => void,
  { signal, intervalMs = 700 }: { signal?: AbortSignal; intervalMs?: number } = {},
): Promise<ImportJobView | null> {
  for (;;) {
    if (signal?.aborted) return null
    const job = await getImportJob(jobId)
    if (signal?.aborted) return null
    onUpdate(job)
    if (isFinished(job)) return job
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

/** What the editor needs from a succeeded job. */
export interface SheetImport {
  chart: NoteChart
  /** pitch@beat keys of notes to check; see flaggedKey. */
  flagged: Set<string>
  warnings: string[]
  pageCount: number
}

/** How a note to check is remembered: by what it is, not where it sits in the list. */
export const flaggedKey = (note: { midiPitch: number; startBeat: number }) =>
  `${note.midiPitch}@${note.startBeat}`

export function sheetImportFrom(job: ImportJobView): SheetImport {
  const result = job.result
  if (job.state !== 'succeeded' || !result) {
    throw new SheetImportError(job.error ?? 'That import did not finish.')
  }
  const notes = result.chart.parts[0]?.notes ?? []
  return {
    chart: result.chart,
    flagged: new Set(
      result.flaggedNoteIndices
        .map((index) => notes[index])
        .filter((note) => note !== undefined)
        .map(flaggedKey),
    ),
    warnings: result.warnings,
    pageCount: result.pageCount,
  }
}

/** The indices in `notes` of the ones still flagged. */
export function flaggedIndices(
  notes: { midiPitch: number; startBeat: number }[],
  flagged: ReadonlySet<string>,
): Set<number> {
  const indices = new Set<number>()
  if (flagged.size === 0) return indices
  notes.forEach((note, index) => {
    if (flagged.has(flaggedKey(note))) indices.add(index)
  })
  return indices
}

/** A failure message ending in a suggestion of what to try, unless it already has one. */
export function withSuggestion(message: string) {
  return message.includes('MusicXML') ? message : `${message} ${SHEET_SUGGESTION}`
}

/** A message for a failed upload or job, with the suggestion the story asks for. */
export function describeSheetError(error: unknown): string {
  if (error instanceof SheetImportError) return error.message
  if (error instanceof ApiError) {
    return error.status === 0 ? error.message : withSuggestion(error.message)
  }
  return withSuggestion('Something went wrong reading that file.')
}
