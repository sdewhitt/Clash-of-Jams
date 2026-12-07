/**
 * User story #86: each username rule has its own message, so the player knows which
 * one they broke. Rows U1-U4 of docs/validation-matrix.md (U5, taken, is checked where
 * the name is reserved: account.test.ts and userProfile.test.ts).
 */
import { describe, expect, it } from 'vitest'

import { PROFANE_USERNAME_MESSAGE } from '@/lib/auth/profanity'
import { USERNAME_MESSAGES, usernameProblem } from '@/lib/auth/username'

describe('usernameProblem', () => {
  it.each(['abc', 'classic_rock', 'A1_b2_C3', 'x'.repeat(20)])('accepts %s', (name) => {
    expect(usernameProblem(name)).toBeNull()
  })

  it.each([
    ['too short', 'ab'],
    ['empty', ''],
    ['too long', 'x'.repeat(21)],
  ])('U1: rejects a username that is %s', (_, name) => {
    expect(usernameProblem(name)).toBe(USERNAME_MESSAGES.length)
  })

  it.each([
    ['a space', 'Michael Wolf'],
    ['a symbol', 'rock&roll'],
    ['a hyphen', 'jazz-cat'],
    ['an accent', 'café_bob'],
  ])('U2: rejects a username with %s', (_, name) => {
    expect(usernameProblem(name)).toBe(USERNAME_MESSAGES.characters)
  })

  it('U3: rejects profanity, even spelled creatively', () => {
    expect(usernameProblem('sh1t_head')).toBe(PROFANE_USERNAME_MESSAGE)
  })

  it('checks length first, so a long name with symbols is told about the length', () => {
    expect(usernameProblem('!'.repeat(25))).toBe(USERNAME_MESSAGES.length)
  })

  it('gives every rule a different message', () => {
    expect(new Set(Object.values(USERNAME_MESSAGES)).size).toBe(4)
  })
})
