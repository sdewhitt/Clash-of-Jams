import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'

import { authErrorMessage, signUp } from '@/lib/auth/account'
import { isProfaneUsername } from '@/lib/auth/profanity'
import { USERNAME_HINT, USERNAME_MESSAGES, usernameProblem } from '@/lib/auth/username'
import { useAuth } from '@/lib/auth/useAuth'

export const EMAIL_REQUIRED = 'Enter your email address.'
export const PASSWORD_TOO_SHORT = 'Passwords must be at least 6 characters.'

/**
 * The first rule the form breaks, as a message (user story #86). The form is noValidate,
 * so the browser's own tooltips never replace these; profanity gets its own dialog.
 */
function formProblem(username: string, email: string, password: string): string | null {
  const problem = usernameProblem(username)
  if (problem && problem !== USERNAME_MESSAGES.profanity) return problem
  if (!email.trim()) return EMAIL_REQUIRED
  if (password.length < 6) return PASSWORD_TOO_SHORT
  return null
}

const FIELD_CLASS =
  'rounded-lg border border-base-middle bg-base-middle px-3 py-2 text-ink placeholder:text-faint'

export function SignUp() {
  const navigate = useNavigate()
  const { user, loading } = useAuth()

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [flaggedUsername, setFlaggedUsername] = useState<string | null>(null)

  if (loading) return null
  if (user) return <Navigate to="/home" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const problem = formProblem(username, email, password)
    if (problem) {
      setError(problem)
      return
    }
    // Caught here so the warning is a dialog; signUp checks again in case this page is bypassed.
    if (isProfaneUsername(username)) {
      setFlaggedUsername(username)
      return
    }
    setBusy(true)
    try {
      await signUp({ email, password, username })
      navigate('/home', { replace: true })
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-8 text-2xl font-semibold tracking-tight">Create your account</h1>

        <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Username</span>
            <input
              type="text"
              name="username"
              required
              aria-describedby="username-hint"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className={FIELD_CLASS}
            />
            <span id="username-hint" className="text-xs text-faint">
              {USERNAME_HINT} This is permanent for now.
            </span>
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Password</span>
            <input
              type="password"
              name="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-accent-middle">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className={`
              mt-2
              mx-2
              rounded-lg 
              rounded-lg 
              bg-linear-to-b
              from-accent-start
              via-accent-middle
              to-accent-end
              font-medium
              text-ink
              hover:brightness-125
              hover:scale-105
              active:scale-95
              disabled:opacity-60
              transition-colors 
              px-4 
              py-2.5
            `}
          >
            {busy ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <div
          className={`
          bg-linear-to-b
          from-accent-start
          via-accent-middle
          to-accent-end
          text-ink
          rounded-lg
          my-4
          mx-2
          px-4
          py-2
        `}
        >
          <p className=" text-sm">
            Already have an account?{' '}
            <Link to="/login" className="underline-offset-4 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>

      {flaggedUsername !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="profane-username-title"
            aria-describedby="profane-username-body"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setFlaggedUsername(null)
            }}
            className="flex w-full max-w-sm flex-col gap-4 rounded-xl border-4 border-accent-start
              bg-base-start p-6"
          >
            <h2 id="profane-username-title" className="text-xl font-semibold text-ink">
              Choose a different username
            </h2>
            <p id="profane-username-body" className="text-sm text-muted">
              <span className="font-medium text-ink">{flaggedUsername}</span> can't be used.
              Usernames are shown publicly, so please choose one without profanity. Your email and
              password are kept.
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => setFlaggedUsername(null)}
              className="rounded-lg bg-linear-to-b from-accent-start via-accent-middle to-accent-end
                px-4 py-2 font-medium text-ink hover:brightness-125"
            >
              Change username
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
