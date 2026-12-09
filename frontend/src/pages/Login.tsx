import { useState, useEffect } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { authErrorMessage, sendResetEmail, signIn, signInWithGoogle } from '@/lib/auth/account'
import { useTheme, type Theme } from '@/context/ThemeContext'
import { useAuth } from '@/lib/auth/useAuth'
import { getUserSettings } from '@/lib/profile/userSettings'

export const SIGN_IN_FIELDS_REQUIRED = 'Enter your email and password.'

export function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, loading } = useAuth()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const { setTheme } = useTheme()

  // Where RequireAuth bounced the user from, if anywhere.
  const navigation = location.state as { from?: string; purgeAt?: string } | null
  const from = navigation?.from ?? '/home'
  const deletionNotice = navigation?.purgeAt
    ? `Account scheduled for deletion. Sign in to restore it before ${new Date(navigation.purgeAt).toLocaleString()}.`
    : null

  useEffect(() => {
    if (loading || !user) {
      return
    }

    let cancelled = false

    async function initializeUser() {
      try {
        if (!user) {
          return
        }
        const settings = await getUserSettings(user.uid)
        if (cancelled) {
          return
        }

        const theme: Theme = (settings?.theme as Theme) ?? 'default'
        setTheme(theme)

        navigate(from, { replace: true })
      } catch (error) {
        console.error('Failed to load user settings:', error)

        if (!cancelled) {
          setTheme('default')
          navigate(from, { replace: true })
        }
      }
    }

    initializeUser()

    return () => {
      cancelled = true
    }
  }, [user, loading, from, navigate, setTheme])

  if (loading) {
    return (
      <main className="h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 rounded-full border-4 border-accent-start border-t-transparent animate-spin" />
          <p className="text-xl font-semibold text-ink"> Loading profile... </p>
        </div>
      </main>
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    if (!email.trim() || !password) {
      setError(SIGN_IN_FIELDS_REQUIRED)
      return
    }
    setBusy(true)
    try {
      await signIn(email, password)
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function handleGoogle() {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      await signInWithGoogle()
      navigate(from, { replace: true })
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function handleReset() {
    setError(null)
    setNotice(null)
    if (!email) {
      setError('Enter your email address first.')
      return
    }
    try {
      await sendResetEmail(email)
      setNotice('Password reset email sent.')
    } catch (caught) {
      setError(authErrorMessage(caught))
    }
  }

  if (user) {
    return (
      <main className="h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 rounded-full border-4 border-accent-start border-t-transparent animate-spin" />
          <p className="text-xl font-semibold text-ink"> Loading profile... </p>
        </div>
      </main>
    )
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-8 text-2xl font-semibold tracking-tight">Clash of Jams</h1>

        <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Email</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="rounded-lg border border-base-middle bg-base-middle px-3 py-2 text-ink placeholder:text-faint"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Password</span>
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="rounded-lg border border-base-middle bg-base-middle px-3 py-2 text-ink placeholder:text-faint"
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-accent-middle">
              {error}
            </p>
          )}
          {deletionNotice && <p role="status">{deletionNotice}</p>}
          {notice && (
            <p role="status" className="text-sm text-muted">
              {notice}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className={`
              mt-2
              mx-2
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
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="mt-3 w-full rounded-lg border border-base-middle bg-base-end px-4 py-2.5 font-medium text-ink transition-colors hover:bg-accent-base-middle disabled:opacity-60"
        >
          Continue with Google
        </button>

        <div className="mt-6 mx-2 flex items-center justify-between text-sm">
          <Link
            to="/signup"
            className={`
              text-ink 
              bg-linear-to-b
              from-accent-start
              via-accent-middle
              to-accent-end
              hover:brightness-125
              hover:scale-105
              hover:underline
              active:scale-95
              rounded-lg
              px-4
              py-4
            `}
          >
            Create an account
          </Link>
          <button
            onClick={handleReset}
            className={`
              text-ink 
              bg-linear-to-b
              from-accent-start
              via-accent-middle
              to-accent-end
              hover:brightness-125
              hover:scale-105
              hover:underline
              active:scale-95
              rounded-lg
              px-4
              py-4
            `}
          >
            Forgot password?
          </button>
        </div>
      </div>
    </div>
  )
}
