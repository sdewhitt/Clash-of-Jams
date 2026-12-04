import { useId, useState, type FormEvent } from 'react'

import { ApiError } from '@/lib/api'
import {
  REPORT_DESCRIPTION_MAX,
  REPORT_REASONS,
  submitReport,
  type ReportReason,
} from '@/lib/reports'

export const CHOOSE_REASON = 'Choose a reason for your report.'
export const OTHER_NEEDS_DETAILS = 'Please describe the problem when you choose Other.'
export const REPORT_REJECTED =
  "Your report couldn't be sent. Check the reason and details, then try again."
export const REPORT_FAILED = "Your report couldn't be sent. Please try again."

const buttonClass =
  'rounded-lg border-2 border-accent-start bg-white px-3 py-1 text-sm font-semibold text-black hover:brightness-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'

type ReportUserButtonProps = {
  targetUid: string
  targetName: string
}

/** Why the API refused a report, in words the reporter can act on. */
function failureMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return REPORT_FAILED
  // A 422 carries FastAPI's validation details rather than a sentence.
  if (error.status === 422) return REPORT_REJECTED
  // 400/404/409 carry the backend's own message; 0 and 5xx carry apiFetch's.
  return error.message || REPORT_FAILED
}

/**
 * User story #87: report another player from their public profile.
 * Render it only when canReport() allows; the API rejects self-reports regardless.
 */
export function ReportUserButton({ targetUid, targetName }: ReportUserButtonProps) {
  const [open, setOpen] = useState(false)
  const [reported, setReported] = useState(false)
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const titleId = useId()
  const detailsId = useId()

  function close() {
    setOpen(false)
    setReason(null)
    setDescription('')
    setError(null)
    setSent(false)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (reason === null) {
      setError(CHOOSE_REASON)
      return
    }
    if (reason === 'other' && !description.trim()) {
      setError(OTHER_NEEDS_DETAILS)
      return
    }

    setBusy(true)
    setError(null)
    try {
      await submitReport(targetUid, reason, description.trim())
      setSent(true)
      setReported(true)
    } catch (err) {
      console.error(err)
      setError(failureMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={reported}
        onClick={() => setOpen(true)}
        className={buttonClass}
      >
        {reported ? 'Reported' : 'Report player'}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onKeyDown={(event) => {
              if (event.key === 'Escape') close()
            }}
            className="flex w-full max-w-md flex-col gap-4 rounded-xl border-4 border-accent-start bg-base-start p-6 text-ink"
          >
            <h2 id={titleId} className="text-xl font-semibold">
              Report {targetName}
            </h2>

            {sent ? (
              <>
                <p role="status" className="text-sm">
                  Thanks, your report was sent. An admin will review it. {targetName} won't be told
                  who reported them.
                </p>
                <button type="button" autoFocus onClick={close} className={buttonClass}>
                  Close
                </button>
              </>
            ) : (
              <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm text-muted">What's the problem?</legend>
                  {REPORT_REASONS.map((option) => (
                    <label key={option.value} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="report-reason"
                        value={option.value}
                        checked={reason === option.value}
                        onChange={() => setReason(option.value)}
                      />
                      {option.label}
                    </label>
                  ))}
                </fieldset>

                <div className="flex flex-col gap-1 text-sm">
                  <label htmlFor={detailsId} className="text-muted">
                    {reason === 'other' ? 'Details (required)' : 'Details (optional)'}
                  </label>
                  <textarea
                    id={detailsId}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={REPORT_DESCRIPTION_MAX}
                    rows={3}
                    className="rounded-lg border-2 border-accent-start bg-white px-2 py-1 text-black"
                  />
                  <span className="self-end text-xs text-muted">
                    {description.length}/{REPORT_DESCRIPTION_MAX}
                  </span>
                </div>

                {error && (
                  <p role="alert" className="text-sm font-semibold text-red-400">
                    {error}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={close} className={buttonClass}>
                    Cancel
                  </button>
                  <button type="submit" disabled={busy} className={buttonClass}>
                    {busy ? 'Sending…' : 'Send report'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  )
}
