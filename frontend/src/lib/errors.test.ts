/**
 * User story #86: a failed request (offline, refused, or a server error) always shows a
 * readable message, never Firebase's raw text. Rows G1-G5 of docs/validation-matrix.md.
 */
import { FirebaseError } from 'firebase/app'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api'
import { NOT_ALLOWED, OFFLINE, SERVER_TROUBLE, friendlyError } from '@/lib/errors'

const FALLBACK = 'Unable to join community.'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('friendlyError', () => {
  it.each([
    ['unavailable', 'Failed to get document because the client is offline.'],
    ['auth/network-request-failed', 'Firebase: Error (auth/network-request-failed).'],
  ])('G1: explains a %s failure as being offline', (code, raw) => {
    expect(friendlyError(new FirebaseError(code, raw), FALLBACK)).toBe(OFFLINE)
  })

  it('G1: says offline whenever the browser is offline', () => {
    vi.stubGlobal('navigator', { onLine: false })

    expect(friendlyError(new FirebaseError('permission-denied', 'x'), FALLBACK)).toBe(OFFLINE)
    expect(friendlyError(new TypeError('Failed to fetch'), FALLBACK)).toBe(OFFLINE)
  })

  it('G2: explains a refused write without the raw rules text', () => {
    const error = new FirebaseError('permission-denied', 'Missing or insufficient permissions.')

    expect(friendlyError(error, FALLBACK)).toBe(NOT_ALLOWED)
  })

  it.each(['deadline-exceeded', 'resource-exhausted', 'internal', 'unknown', 'aborted'])(
    'G3: explains %s as trouble on our end',
    (code) => {
      expect(friendlyError(new FirebaseError(code, 'raw'), FALLBACK)).toBe(SERVER_TROUBLE)
    },
  )

  it('G3: uses the action’s own message for any other Firebase error', () => {
    expect(friendlyError(new FirebaseError('not-found', 'No document'), FALLBACK)).toBe(FALLBACK)
  })

  it('G4: shows the API’s own sentence', () => {
    expect(friendlyError(new ApiError(409, 'You already reported this player.'), FALLBACK)).toBe(
      'You already reported this player.',
    )
    expect(friendlyError(new ApiError(0, ''), FALLBACK)).toBe(FALLBACK)
  })

  it('G5: shows the sentence from an error we threw ourselves', () => {
    expect(friendlyError(new Error('This user is already a member.'), FALLBACK)).toBe(
      'This user is already a member.',
    )
  })

  it('G5: hides programming errors behind the action’s message', () => {
    expect(friendlyError(new TypeError('Cannot read properties of undefined'), FALLBACK)).toBe(
      FALLBACK,
    )
    expect(friendlyError('a string', FALLBACK)).toBe(FALLBACK)
    expect(friendlyError(new Error(''), FALLBACK)).toBe(FALLBACK)
  })
})
