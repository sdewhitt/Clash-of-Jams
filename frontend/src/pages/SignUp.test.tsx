/**
 * User story #73: the sign-up page warns about a profane username instead of submitting.
 * User story #86: every other rule shows its own message too (rows S1-S7 of
 * docs/validation-matrix.md).
 */
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { renderWithAuth } from '@/test/render'

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  signUp: vi.fn(async () => ({})),
}))

const { AuthError, signUp } = await import('@/lib/auth/account')
const { USERNAME_MESSAGES } = await import('@/lib/auth/username')
const { EMAIL_REQUIRED, PASSWORD_TOO_SHORT, SignUp } = await import('@/pages/SignUp')

function fillForm(username: string, email = 'new@example.com', password = 'hunter22') {
  fireEvent.change(screen.getByRole('textbox', { name: /^Username/ }), {
    target: { value: username },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
    target: { value: email },
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
}

beforeEach(() => {
  vi.mocked(signUp).mockClear()
})

describe('SignUp', () => {
  it('shows a warning and does not create the account for a profane username', () => {
    renderWithAuth(<SignUp />)
    fillForm('sh1t_head')

    expect(screen.getByRole('alertdialog')).toHaveTextContent(/sh1t_head can't be used/)
    expect(signUp).not.toHaveBeenCalled()
  })

  it('keeps the other fields after the warning is closed', () => {
    renderWithAuth(<SignUp />)
    fillForm('sh1t_head')
    fireEvent.click(screen.getByRole('button', { name: 'Change username' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('new@example.com')
    expect(screen.getByLabelText('Password')).toHaveValue('hunter22')
    expect(screen.getByRole('textbox', { name: /^Username/ })).toHaveValue('sh1t_head')
  })

  it('warns again on every later attempt with a profane username', () => {
    renderWithAuth(<SignUp />)
    fillForm('sh1t_head')
    fireEvent.click(screen.getByRole('button', { name: 'Change username' }))

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/sh1t_head can't be used/)
    fireEvent.click(screen.getByRole('button', { name: 'Change username' }))

    fillForm('big_ass_guy')
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/big_ass_guy can't be used/)
    expect(signUp).not.toHaveBeenCalled()
  })

  it('submits a clean username', () => {
    renderWithAuth(<SignUp />)
    fillForm('classic_rock')

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(signUp).toHaveBeenCalledWith({
      email: 'new@example.com',
      password: 'hunter22',
      username: 'classic_rock',
    })
  })
})

describe('SignUp validation messages (story #86)', () => {
  it.each([
    ['S1', 'too short', 'ab', USERNAME_MESSAGES.length],
    ['S1', 'too long', 'a'.repeat(21), USERNAME_MESSAGES.length],
    ['S2', 'with a space', 'Michael Wolf', USERNAME_MESSAGES.characters],
    ['S2', 'with symbols', 'rock&roll!', USERNAME_MESSAGES.characters],
  ])('%s: explains a username %s without submitting', (_, __, username, message) => {
    renderWithAuth(<SignUp />)
    fillForm(username)

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(signUp).not.toHaveBeenCalled()
  })

  it('lets our messages show instead of the browser blocking the form', () => {
    renderWithAuth(<SignUp />)

    const form = screen.getByRole('button', { name: 'Create account' }).closest('form')
    expect(form).toHaveAttribute('novalidate')
  })

  it('S4: says when the username is already taken', async () => {
    vi.mocked(signUp).mockRejectedValueOnce(new AuthError(USERNAME_MESSAGES.taken))
    renderWithAuth(<SignUp />)
    fillForm('taken_name')

    expect(await screen.findByRole('alert')).toHaveTextContent(USERNAME_MESSAGES.taken)
  })

  it('S5: asks for an email address', () => {
    renderWithAuth(<SignUp />)
    fillForm('classic_rock', '   ')

    expect(screen.getByRole('alert')).toHaveTextContent(EMAIL_REQUIRED)
    expect(signUp).not.toHaveBeenCalled()
  })

  it('S6: explains the password length', () => {
    renderWithAuth(<SignUp />)
    fillForm('classic_rock', 'new@example.com', '12345')

    expect(screen.getByRole('alert')).toHaveTextContent(PASSWORD_TOO_SHORT)
    expect(signUp).not.toHaveBeenCalled()
  })

  it.each([
    ['auth/invalid-email', 'That email address is not valid.'],
    ['auth/email-already-in-use', 'An account already exists for that email.'],
    ['auth/network-request-failed', 'Could not reach Firebase. Check your connection.'],
  ])('S7: explains Firebase refusing the account: %s', async (code, message) => {
    vi.mocked(signUp).mockRejectedValueOnce(Object.assign(new Error(code), { code }))
    renderWithAuth(<SignUp />)
    fillForm('classic_rock')

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })
})
