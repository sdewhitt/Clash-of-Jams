/**
 * User story #3: admins review reported players, then dismiss the reports, restrict the
 * player from social features, or ban them. Mounted behind RequireAdmin; the backend
 * checks the role again on every request.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { BackButton } from '@/components/BackButton'
import {
  ACTION_LABELS,
  MODERATION_NOTES_MAX,
  dismissReport,
  fetchModeration,
  fetchReportedUsers,
  moderateUser,
  type ModeratedUser,
  type ModerationOverview,
  type ReportedUser,
  type UserModeration,
} from '@/lib/admin'
import { ApiError } from '@/lib/api'
import { REPORT_REASONS } from '@/lib/reports'

export const LOAD_FAILED = "The moderation queue couldn't be loaded. Please try again."
export const ACTION_FAILED = "That didn't work. Please try again."

const buttonClass =
  'rounded-lg border-2 border-accent-start bg-white px-3 py-1 text-sm font-semibold text-black hover:brightness-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
const dangerClass =
  'rounded-lg border-2 border-red-500 bg-red-500 px-3 py-1 text-sm font-semibold text-white hover:brightness-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
const cardClass = 'rounded-xl border-4 border-accent-start bg-base-start p-4 text-ink'

/** What the confirmation dialog is about to do. */
type Pending =
  | { kind: 'dismiss'; reportId: string; name: string }
  | { kind: 'user'; uid: string; action: UserModeration; name: string }

const USER_ACTION_TEXT: Record<
  UserModeration,
  { button: string; title: (name: string) => string; effect: string }
> = {
  restrict: {
    button: 'Restrict',
    title: (name) => `Restrict ${name}?`,
    effect:
      'They can still sign in, play and keep their friends and communities, but they can’t create or join communities, post announcements, publish scenarios or write reviews. Their open reports are closed.',
  },
  unrestrict: {
    button: 'Lift restriction',
    title: (name) => `Lift ${name}’s restriction?`,
    effect: 'They get their social features back.',
  },
  ban: {
    button: 'Ban',
    title: (name) => `Ban ${name}?`,
    effect:
      'They are signed out everywhere and can’t sign in again until an admin unbans them. Their open reports are closed.',
  },
  unban: {
    button: 'Unban',
    title: (name) => `Unban ${name}?`,
    effect: 'They can sign in again.',
  },
}

function reasonLabel(reason: string): string {
  return REPORT_REASONS.find((option) => option.value === reason)?.label ?? reason
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function failureMessage(error: unknown): string {
  // 400/403/404/409 carry the backend's own sentence; a 422 carries validation details.
  if (error instanceof ApiError && error.status !== 422 && error.message) return error.message
  return ACTION_FAILED
}

export function AdminDashboard() {
  const navigate = useNavigate()
  const [queue, setQueue] = useState<ReportedUser[] | null>(null)
  const [overview, setOverview] = useState<ModerationOverview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)

  const load = useCallback(async () => {
    try {
      const [reported, moderation] = await Promise.all([fetchReportedUsers(), fetchModeration()])
      setQueue(reported)
      setOverview(moderation)
      setLoadError(null)
    } catch (error) {
      console.error(error)
      setLoadError(LOAD_FAILED)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function askUser(target: { uid: string; name: string }, action: UserModeration) {
    setPending({ kind: 'user', uid: target.uid, action, name: target.name })
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden">
      <header className="flex items-center border-b-4 border-accent-start bg-linear-to-r from-accent-base-start from-10% via-accent-base-middle via-70% to-accent-base-end to-90% px-4 py-6 sm:px-12">
        <BackButton onClick={() => navigate(-1)} />
        <h1 className="ml-4 text-4xl font-bold text-ink">Moderation</h1>
      </header>

      <div className="flex-1 space-y-8 overflow-y-auto px-6 py-6">
        {loadError && (
          <div role="alert" className="flex items-center gap-4">
            <p>{loadError}</p>
            <button type="button" className={buttonClass} onClick={() => void load()}>
              Retry
            </button>
          </div>
        )}

        <section aria-labelledby="reported-heading" className="space-y-4">
          <h2 id="reported-heading" className="text-2xl font-semibold">
            Reported players
          </h2>
          {queue === null && !loadError && <p>Loading…</p>}
          {queue?.length === 0 && <p>No open reports. Nice.</p>}
          {queue?.map((player) => (
            <article key={player.uid} aria-label={player.name} className={cardClass}>
              <div className="flex flex-wrap items-center gap-3">
                <Link to={`/profile/${player.uid}`} className="text-xl font-semibold underline">
                  {player.name}
                </Link>
                <span className="text-sm text-muted">
                  {player.reports.length === 1 ? '1 report' : `${player.reports.length} reports`}
                </span>
                {player.isSocialRestricted && (
                  <span className="text-sm font-semibold">Restricted</span>
                )}
                {player.isBanned && (
                  <span className="text-sm font-semibold text-red-400">Banned</span>
                )}
                <div className="ml-auto flex gap-2">
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() =>
                      askUser(player, player.isSocialRestricted ? 'unrestrict' : 'restrict')
                    }
                  >
                    {player.isSocialRestricted ? 'Lift restriction' : 'Restrict'}
                  </button>
                  {!player.isBanned && (
                    <button
                      type="button"
                      className={dangerClass}
                      onClick={() => askUser(player, 'ban')}
                    >
                      Ban
                    </button>
                  )}
                </div>
              </div>

              <ul className="mt-3 space-y-2">
                {player.reports.map((report) => (
                  <li
                    key={report.id}
                    className="flex flex-wrap items-start gap-3 rounded-lg bg-black/10 p-3"
                  >
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-semibold">{reasonLabel(report.reason)}</p>
                      {report.description && (
                        <p className="whitespace-pre-wrap">{report.description}</p>
                      )}
                      <p className="text-muted">
                        Reported by {report.reporterName} · {formatDate(report.createdAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={buttonClass}
                      aria-label={`Dismiss ${report.reporterName}'s report`}
                      onClick={() =>
                        setPending({ kind: 'dismiss', reportId: report.id, name: player.name })
                      }
                    >
                      Dismiss
                    </button>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </section>

        {overview && (
          <>
            <ModeratedList
              title="Restricted players"
              empty="Nobody is restricted."
              users={overview.restricted}
              action="unrestrict"
              onAction={askUser}
            />
            <ModeratedList
              title="Banned players"
              empty="Nobody is banned."
              users={overview.banned}
              action="unban"
              onAction={askUser}
            />

            <section aria-labelledby="history-heading" className="space-y-4">
              <h2 id="history-heading" className="text-2xl font-semibold">
                Recent actions
              </h2>
              {overview.history.length === 0 ? (
                <p>No actions yet.</p>
              ) : (
                <ul className="space-y-2">
                  {overview.history.map((record) => (
                    <li key={record.id} className={`${cardClass} text-sm`}>
                      <p>
                        <span className="font-semibold">{ACTION_LABELS[record.action]}</span>:{' '}
                        {record.targetName}, by {record.moderatorName} ·{' '}
                        {formatDate(record.createdAt)}
                      </p>
                      {record.notes && <p className="text-muted">{record.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {pending && (
        <ConfirmDialog
          pending={pending}
          onClose={() => setPending(null)}
          onDone={() => {
            setPending(null)
            void load()
          }}
        />
      )}
    </main>
  )
}

function ModeratedList({
  title,
  empty,
  users,
  action,
  onAction,
}: {
  title: string
  empty: string
  users: ModeratedUser[]
  action: UserModeration
  onAction: (user: ModeratedUser, action: UserModeration) => void
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-2xl font-semibold">
        {title}
      </h2>
      {users.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <ul className="space-y-2">
          {users.map((user) => (
            <li key={user.uid} className={`${cardClass} flex items-center gap-3`}>
              <Link to={`/profile/${user.uid}`} className="font-semibold underline">
                {user.name}
              </Link>
              <button
                type="button"
                className={`${buttonClass} ml-auto`}
                aria-label={`${USER_ACTION_TEXT[action].button} for ${user.name}`}
                onClick={() => onAction(user, action)}
              >
                {USER_ACTION_TEXT[action].button}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ConfirmDialog({
  pending,
  onClose,
  onDone,
}: {
  pending: Pending
  onClose: () => void
  onDone: () => void
}) {
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()
  const notesId = useId()

  const text =
    pending.kind === 'dismiss'
      ? {
          button: 'Dismiss report',
          title: `Dismiss this report about ${pending.name}?`,
          effect: 'The report is closed and nothing happens to the player.',
        }
      : {
          button: USER_ACTION_TEXT[pending.action].button,
          title: USER_ACTION_TEXT[pending.action].title(pending.name),
          effect: USER_ACTION_TEXT[pending.action].effect,
        }
  const destructive = pending.kind === 'user' && pending.action === 'ban'

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (pending.kind === 'dismiss') await dismissReport(pending.reportId, notes.trim())
      else await moderateUser(pending.uid, pending.action, notes.trim())
      onDone()
    } catch (err) {
      console.error(err)
      setError(failureMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
        }}
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border-4 border-accent-start bg-base-start p-6 text-ink"
      >
        <h2 id={titleId} className="text-xl font-semibold">
          {text.title}
        </h2>
        <p className="text-sm">{text.effect}</p>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={notesId} className="text-muted">
              Note for the history (optional)
            </label>
            <textarea
              id={notesId}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={MODERATION_NOTES_MAX}
              rows={3}
              className="rounded-lg border-2 border-accent-start bg-white px-2 py-1 text-black"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm font-semibold text-red-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={buttonClass}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={destructive ? dangerClass : buttonClass}
            >
              {busy ? 'Working…' : text.button}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
