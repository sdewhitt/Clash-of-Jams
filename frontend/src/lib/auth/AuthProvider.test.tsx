/**
 * User story #67: the session the rest of the app reads through useAuth.
 *
 * onAuthStateChanged is captured so each test can play Firebase's part and
 * announce a sign-in or sign-out.
 */
import { act, render, screen } from '@testing-library/react'
import type { User } from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let announce: (user: User | null) => void = () => {}
let storedProfile: Record<string, unknown> = { displayName: 'Ada', role: 'user' }
const signOut = vi.fn(async () => {})

vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/auth')>()),
  onAuthStateChanged: vi.fn((_auth: unknown, callback: (user: User | null) => void) => {
    announce = callback
    return () => {}
  }),
  signOut: () => signOut(),
}))

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  onSnapshot: vi.fn(
    (
      ref: { path: string },
      next: (snapshot: { exists: () => boolean; data: () => unknown }) => void,
    ) => {
      const profile = ref.path.startsWith('users/')
      next({ exists: () => profile, data: () => (profile ? storedProfile : undefined) })
      return () => {}
    },
  ),
}))

const { AuthProvider } = await import('@/lib/auth/AuthProvider')
const { useAuth } = await import('@/lib/auth/useAuth')

function SessionProbe() {
  const { user, profile, loading } = useAuth()
  if (loading) return <p>loading</p>
  return <p>{user ? `signed in as ${user.uid} (${profile?.displayName})` : 'signed out'}</p>
}

beforeEach(() => {
  announce = () => {}
  storedProfile = { displayName: 'Ada', role: 'user' }
  signOut.mockClear()
})

describe('AuthProvider', () => {
  it('reports loading until Firebase settles the session', () => {
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    expect(screen.getByText('loading')).toBeInTheDocument()
  })

  it('publishes the signed-in user and their profile', () => {
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    act(() => announce({ uid: 'ada-uid' } as User))

    expect(screen.getByText('signed in as ada-uid (Ada)')).toBeInTheDocument()
  })

  it('clears the session and profile on sign-out', () => {
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    act(() => announce({ uid: 'ada-uid' } as User))
    act(() => announce(null))

    expect(screen.getByText('signed out')).toBeInTheDocument()
  })

  it('picks the session back up after a page reload, with no new sign-in', () => {
    const first = render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )
    act(() => announce({ uid: 'ada-uid' } as User))
    first.unmount()

    // A reload remounts the tree; Firebase then replays the persisted user.
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )
    expect(screen.getByText('loading')).toBeInTheDocument()
    act(() => announce({ uid: 'ada-uid' } as User))

    expect(screen.getByText('signed in as ada-uid (Ada)')).toBeInTheDocument()
  })

  it('signs out a banned player and never hands their profile to the app', () => {
    storedProfile = { displayName: 'Ada', role: 'user', isBanned: true }
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    act(() => announce({ uid: 'ada-uid' } as User))

    expect(signOut).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/signed in as/)).not.toBeInTheDocument()
  })

  it('shows why a banned player was signed out, even after the session ends', () => {
    storedProfile = { displayName: 'Ada', role: 'user', isBanned: true }
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    act(() => announce({ uid: 'ada-uid' } as User))
    act(() => announce(null))

    expect(screen.getByRole('heading', { name: 'This account has been banned' })).toBeInTheDocument()
    expect(screen.getByText(/not played live/)).toBeInTheDocument()
    expect(screen.getByText('You can close this tab now.')).toBeInTheDocument()
    expect(screen.queryByText('signed out')).not.toBeInTheDocument()
  })

  it('leaves a restricted player signed in', () => {
    storedProfile = { displayName: 'Ada', role: 'user', isSocialRestricted: true }
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    )

    act(() => announce({ uid: 'ada-uid' } as User))

    expect(signOut).not.toHaveBeenCalled()
    expect(screen.getByText('signed in as ada-uid (Ada)')).toBeInTheDocument()
  })

  it('throws when useAuth is used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<SessionProbe />)).toThrow('useAuth must be used inside <AuthProvider>')
  })
})
