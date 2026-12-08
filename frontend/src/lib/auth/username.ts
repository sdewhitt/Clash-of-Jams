/**
 * The username rules (user story #86), shared by sign-up and the profile editor so both
 * reject the same names with the same words. Each rule has its own message, so the
 * player knows which one they broke.
 *
 * Uniqueness needs a database read, so it is checked separately, where the username is
 * reserved: see signUp() in account.ts and updateUsername() in userProfile.ts.
 */
import { PROFANE_USERNAME_MESSAGE, isProfaneUsername } from '@/lib/auth/profanity'

export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 20

export const USERNAME_MESSAGES = {
  length: `Usernames must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters long.`,
  characters: 'Usernames can only use letters, numbers and underscores: no spaces or symbols.',
  profanity: PROFANE_USERNAME_MESSAGE,
  taken: 'That username is already taken. Please choose another.',
} as const

export const USERNAME_HINT = `${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters: letters, numbers and underscores.`

const ALLOWED_CHARACTERS = /^[a-zA-Z0-9_]*$/

/** The first rule the username breaks, as a message for the player; null when it passes. */
export function usernameProblem(username: string): string | null {
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return USERNAME_MESSAGES.length
  }
  if (!ALLOWED_CHARACTERS.test(username)) return USERNAME_MESSAGES.characters
  if (isProfaneUsername(username)) return USERNAME_MESSAGES.profanity
  return null
}
