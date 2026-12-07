/**
 * What to tell the player when an action fails (user story #86).
 *
 * Our own errors are written for players, so their message is shown as-is. Firebase's
 * are not ("Missing or insufficient permissions.", "Failed to get document because the
 * client is offline."), so those become a general message that says what happened and
 * what to do. Anything unexpected falls back to the caller's message for the action.
 */
import { FirebaseError } from 'firebase/app'

import { ApiError } from '@/lib/api'

export const OFFLINE = 'You appear to be offline. Check your connection and try again.'
export const NOT_ALLOWED =
  "You don't have permission to do that. Try signing out and back in if this seems wrong."
export const SERVER_TROUBLE = 'Something went wrong on our end. Please try again in a moment.'

const OFFLINE_CODES = new Set(['unavailable', 'auth/network-request-failed'])
const SERVER_CODES = new Set([
  'deadline-exceeded',
  'resource-exhausted',
  'internal',
  'unknown',
  'aborted',
  'data-loss',
])

/** The JavaScript runtime's own errors (TypeError: x is undefined) are bugs, not news. */
function isRuntimeError(error: Error): boolean {
  return [TypeError, ReferenceError, SyntaxError, RangeError].some((kind) => error instanceof kind)
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** A message the player can act on, for an error caught while doing `fallback`'s action. */
export function friendlyError(error: unknown, fallback: string): string {
  if (error instanceof FirebaseError) {
    const code = error.code.replace(/^firestore\//, '')
    if (isOffline() || OFFLINE_CODES.has(code)) return OFFLINE
    if (code === 'permission-denied') return NOT_ALLOWED
    if (SERVER_CODES.has(code)) return SERVER_TROUBLE
    return fallback
  }
  if (error instanceof ApiError) return error.message || fallback
  if (isOffline()) return OFFLINE
  // Errors we throw ourselves carry a sentence meant for the player.
  if (error instanceof Error && !isRuntimeError(error) && error.message) {
    return error.message
  }
  return fallback
}
