/**
 * The editor's sheet music image import (user story #28): pick a PDF, PNG or JPG, watch it
 * being read, cancel if it takes too long, and retry or choose another file when it fails.
 *
 * A finished import is handed back to the editor, which opens it as an unsaved draft.
 */
import { useEffect, useRef, useState } from 'react'

import {
  SHEET_ACCEPT,
  SHEET_SCOPE_NOTE,
  cancelImportJob,
  describeSheetError,
  followImportJob,
  sheetImportFrom,
  startSheetImport,
  validateSheetFile,
  withSuggestion,
} from '@/lib/import/sheetImage'
import type { ImportJobView, SheetImport } from '@/lib/import/sheetImage'

const BUTTON_CLASS =
  'rounded-lg border-2 border-base-middle px-4 py-2 text-sm font-bold text-ink ' +
  'transition-colors hover:border-accent-start hover:bg-accent-base-middle ' +
  'disabled:cursor-not-allowed disabled:text-faint'

type Phase =
  | { kind: 'pick'; notice?: string }
  | { kind: 'working'; file: File; job: ImportJobView | null }
  | { kind: 'failed'; file: File; message: string; jobId: string | null }

const STATE_LABELS: Record<string, string> = {
  queued: 'Waiting to start...',
  running: 'Reading the music...',
}

interface SheetImportDialogProps {
  onImported: (file: File, imported: SheetImport) => void
  onClose: () => void
}

export function SheetImportDialog({ onImported, onClose }: SheetImportDialogProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' })
  const fileInput = useRef<HTMLInputElement>(null)
  const following = useRef<AbortController | null>(null)

  useEffect(() => () => following.current?.abort(), [])

  async function run(file: File, retryOf: string | null = null) {
    following.current?.abort()
    const controller = new AbortController()
    following.current = controller
    setPhase({ kind: 'working', file, job: null })
    let jobId: string | null = null
    try {
      await validateSheetFile(file)
      const started = await startSheetImport(file, retryOf)
      jobId = started.id
      if (controller.signal.aborted) return
      setPhase({ kind: 'working', file, job: started })
      const finished = await followImportJob(
        started.id,
        (job) => {
          if (!controller.signal.aborted) setPhase({ kind: 'working', file, job })
        },
        { signal: controller.signal },
      )
      if (!finished || controller.signal.aborted) return
      if (finished.state === 'cancelled') {
        setPhase({ kind: 'pick', notice: 'Import cancelled.' })
        return
      }
      if (finished.state === 'failed') {
        setPhase({
          kind: 'failed',
          file,
          jobId: finished.id,
          message: finished.error ? withSuggestion(finished.error) : describeSheetError(null),
        })
        return
      }
      onImported(file, sheetImportFrom(finished))
    } catch (error: unknown) {
      if (controller.signal.aborted) return
      setPhase({ kind: 'failed', file, jobId, message: describeSheetError(error) })
    }
  }

  async function cancel() {
    if (phase.kind !== 'working') return
    following.current?.abort()
    const jobId = phase.job?.id
    setPhase({ kind: 'pick', notice: 'Import cancelled.' })
    if (jobId) await cancelImportJob(jobId).catch(console.error)
  }

  const progress = phase.kind === 'working' ? Math.round((phase.job?.progress ?? 0) * 100) : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 py-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-import-title"
        onKeyDown={(event) => event.key === 'Escape' && phase.kind !== 'working' && onClose()}
        className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl
          border-4 border-accent-start bg-base-start p-6"
      >
        <h2 id="sheet-import-title" className="text-xl font-bold text-ink">
          Import sheet music
        </h2>
        <p className="text-sm text-muted">
          Upload a PDF, PNG or JPG (up to 10 MB and 10 pages). The notes open in the editor as a
          draft for you to check before saving.
        </p>
        <p className="text-sm text-faint">{SHEET_SCOPE_NOTE}</p>

        {phase.kind === 'pick' && (
          <>
            {phase.notice && (
              <p role="status" className="text-sm text-muted">
                {phase.notice}
              </p>
            )}
            <button
              type="button"
              autoFocus
              onClick={() => fileInput.current?.click()}
              className={`${BUTTON_CLASS} self-start`}
            >
              Choose File
            </button>
          </>
        )}

        {phase.kind === 'working' && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-ink">
              {phase.file.name}:{' '}
              {phase.job ? (STATE_LABELS[phase.job.state] ?? 'Finishing...') : 'Uploading...'}
            </p>
            <div
              role="progressbar"
              aria-label="Import progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-3 w-full overflow-hidden rounded-full border-2 border-accent-start
                bg-base-end"
            >
              <div
                className="h-full bg-accent-start transition-all"
                style={{ width: `${Math.max(progress, phase.job ? 8 : 3)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => void cancel()}
              className={`${BUTTON_CLASS} self-start`}
            >
              Cancel
            </button>
          </div>
        )}

        {phase.kind === 'failed' && (
          <div className="flex flex-col gap-3">
            <p role="alert" className="text-sm font-bold text-accent-end">
              {phase.message}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void run(phase.file, phase.jobId)}
                className={BUTTON_CLASS}
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className={BUTTON_CLASS}
              >
                Choose Another File
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept={SHEET_ACCEPT}
          aria-label="Sheet music file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void run(file)
          }}
        />

        <button
          type="button"
          onClick={onClose}
          disabled={phase.kind === 'working'}
          title={phase.kind === 'working' ? 'Cancel the import first.' : undefined}
          className={`${BUTTON_CLASS} self-end`}
        >
          Close
        </button>
      </div>
    </div>
  )
}
