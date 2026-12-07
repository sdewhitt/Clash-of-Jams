/**
 * User story #67: signing in with Google from the login page.
 * User story #86: every way sign-in can fail shows a message (rows L1-L6 of
 * docs/validation-matrix.md).
 */
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { sendResetEmail, signIn, signInWithGoogle } from '@/lib/auth/account'
import { Login, SIGN_IN_FIELDS_REQUIRED } from '@/pages/Login'
import { renderAtRoute, signedIn, SIGNED_OUT } from '@/test/render'

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  signInWithGoogle: vi.fn(),
  signIn: vi.fn(),
  sendResetEmail: vi.fn(),
}))

// Login reads the saved theme before moving a signed-in user on.
vi.mock('@/lib/profile/userSettings', () => ({
  getUserSettings: vi.fn().mockResolvedValue({ theme: 'default' }),
}))

beforeEach(() => {
  vi.mocked(signInWithGoogle).mockReset()
  vi.mocked(signIn).mockReset()
  vi.mocked(sendResetEmail).mockReset()
})

const firebaseError = (code: string) => Object.assign(new Error(code), { code })

async function signInWith(email: string, password: string) {
  renderAtRoute(<Login />, { path: '/login', auth: SIGNED_OUT })
  if (email) await userEvent.type(screen.getByLabelText('Email'), email)
  if (password) await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Login with Google', () => {
  it('signs in and continues to the home page', async () => {
    vi.mocked(signInWithGoogle).mockResolvedValue({ uid: 'ada' } as User)
    renderAtRoute(<Login />, { path: '/login', auth: SIGNED_OUT })

    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))

    // Navigation follows the sign-in promise, so wait for it.
    expect(await screen.findByTestId('location')).toHaveTextContent('/home')
    expect(signInWithGoogle).toHaveBeenCalledOnce()
  })

  it('stays on the page with a readable error when sign-in fails', async () => {
    vi.mocked(signInWithGoogle).mockRejectedValue(
      Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }),
    )
    renderAtRoute(<Login />, { path: '/login', auth: SIGNED_OUT })

    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))

    expect(
      await screen.findByText('The sign-in window was closed before finishing.'),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('location')).not.toBeInTheDocument()
  })

  it('sends an already signed-in user straight on', async () => {
    renderAtRoute(<Login />, { path: '/login', auth: signedIn() })

    expect(await screen.findByTestId('location')).toHaveTextContent('/home')
  })
})

describe('Login messages (story #86)', () => {
  it.each([
    ['no email', '', 'hunter22'],
    ['no password', 'ada@example.com', ''],
  ])('L1: asks for both fields when there is %s', async (_, email, password) => {
    await signInWith(email, password)

    expect(screen.getByRole('alert')).toHaveTextContent(SIGN_IN_FIELDS_REQUIRED)
    expect(signIn).not.toHaveBeenCalled()
  })

  it.each([
    ['L2', 'auth/invalid-credential', 'Incorrect email or password.'],
    ['L2', 'auth/invalid-email', 'That email address is not valid.'],
    ['L5', 'auth/user-disabled', 'This account has been banned'],
    ['L6', 'auth/too-many-requests', 'Too many attempts. Try again in a few minutes.'],
    ['L6', 'auth/network-request-failed', 'Could not reach Firebase. Check your connection.'],
  ])('%s: explains %s', async (_, code, message) => {
    vi.mocked(signIn).mockRejectedValue(firebaseError(code))

    await signInWith('ada@example.com', 'hunter22')

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('L3: asks for an email before sending a reset link', async () => {
    renderAtRoute(<Login />, { path: '/login', auth: SIGNED_OUT })

    await userEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email address first.')
    expect(sendResetEmail).not.toHaveBeenCalled()
  })

  it('L4: confirms the reset email was sent', async () => {
    vi.mocked(sendResetEmail).mockResolvedValue()
    renderAtRoute(<Login />, { path: '/login', auth: SIGNED_OUT })

    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Password reset email sent.')
  })
})
