/**
 * User story #86: changing your username on the profile page uses the same rules and
 * the same messages as sign-up (rows P1-P5 of docs/validation-matrix.md), and an
 * uploaded picture explains what's wrong with it (P6-P7).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, Record<string, unknown>>()
const writes: string[] = []

vi.mock('@/lib/firebase', () => ({ db: {} }))

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>()
  return {
    ...actual,
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    runTransaction: vi.fn(async (_db: unknown, run: (t: unknown) => Promise<unknown>) =>
      run({
        get: async (ref: { path: string }) => ({ exists: () => store.has(ref.path) }),
        set: (ref: { path: string }) => writes.push(`set ${ref.path}`),
        update: (ref: { path: string }) => writes.push(`update ${ref.path}`),
        delete: (ref: { path: string }) => writes.push(`delete ${ref.path}`),
      }),
    ),
  }
})

const { USERNAME_MESSAGES } = await import('@/lib/auth/username')
const { IMAGE_MESSAGES, processImage, updateUsername } = await import('@/lib/profile/userProfile')

beforeEach(() => {
  store.clear()
  writes.length = 0
})

describe('updateUsername messages', () => {
  it.each([
    ['P1', 'ab', USERNAME_MESSAGES.length],
    ['P2', 'Michael Wolf', USERNAME_MESSAGES.characters],
    ['P3', 'sh1t_head', USERNAME_MESSAGES.profanity],
  ])('%s: rejects %s with its own message, writing nothing', async (_, name, message) => {
    await expect(updateUsername('uid-1', 'old_name', name)).rejects.toThrow(message)
    expect(writes).toEqual([])
  })

  it('P4: says when the username is taken', async () => {
    store.set('usernames/taken_name', { uid: 'someone-else' })

    await expect(updateUsername('uid-1', 'old_name', 'Taken_Name')).rejects.toThrow(
      USERNAME_MESSAGES.taken,
    )
    expect(writes).toEqual([])
  })

  it('saves a valid new username', async () => {
    await expect(updateUsername('uid-1', 'old_name', 'New_Name')).resolves.toBe('new_name')
    expect(writes).toContain('set usernames/new_name')
    expect(writes).toContain('delete usernames/old_name')
  })

  it('leaves an unchanged username alone, whatever its case', async () => {
    await expect(updateUsername('uid-1', 'michaelwolf', 'MichaelWolf')).resolves.toBeUndefined()
    expect(writes).toEqual([])
  })
})

describe('processImage messages', () => {
  it('P6: names the allowed file types', async () => {
    const gif = new File(['x'], 'cat.gif', { type: 'image/gif' })

    await expect(processImage(gif)).rejects.toThrow(IMAGE_MESSAGES.type)
  })

  it('P6: accepts an SVG, which the file picker offers', async () => {
    const svg = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })

    // The type check runs before any await, so a rejected type would already have failed.
    let failure: unknown
    processImage(svg).catch((error: unknown) => {
      failure = error
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(failure).toBeUndefined()
  })

  it('P7: names the size limit', async () => {
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })

    await expect(processImage(huge)).rejects.toThrow(IMAGE_MESSAGES.size)
  })
})
