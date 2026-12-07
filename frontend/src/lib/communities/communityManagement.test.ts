/**
 * User story #86: creating or joining a community says exactly which rule was broken
 * (rows C1-C6 of docs/validation-matrix.md). Firestore is an in-memory map.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, Record<string, unknown>>()

vi.mock('@/lib/firebase', () => ({ db: {} }))

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>()
  const snapshot = (path: string) => ({
    exists: () => store.has(path),
    data: () => store.get(path),
  })
  return {
    ...actual,
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    collection: (_db: unknown, path: string) => ({ path }),
    getDoc: vi.fn(async (ref: { path: string }) => snapshot(ref.path)),
    setDoc: vi.fn(async () => {}),
    runTransaction: vi.fn(async (_db: unknown, run: (t: unknown) => Promise<unknown>) =>
      run({
        get: async (ref: { path: string }) => snapshot(ref.path),
        set: () => {},
        update: () => {},
        delete: () => {},
      }),
    ),
  }
})

const { COMMUNITY_MESSAGES, createCommunity, joinCommunity } =
  await import('@/lib/communities/communityManagement')

const ALICE = 'alice'

function create(overrides: { icon?: string; name?: string; description?: string } = {}) {
  return createCommunity(
    overrides.icon ?? 'data:image/png;base64,x',
    overrides.name ?? 'Jazz Club',
    overrides.description ?? 'Late-night standards.',
    ALICE,
    'Alice',
    true,
  )
}

beforeEach(() => {
  store.clear()
  store.set(`publicProfile/${ALICE}`, { uid: ALICE })
  store.set(`users/${ALICE}`, { uid: ALICE, isProfilePublic: true })
})

describe('createCommunity messages', () => {
  it('creates a community that breaks no rule', async () => {
    await expect(create()).resolves.toBe('jazz_club')
  })

  it('C1: asks for an icon', async () => {
    await expect(create({ icon: '  ' })).rejects.toThrow(COMMUNITY_MESSAGES.icon)
  })

  it('C2: asks for a name', async () => {
    await expect(create({ name: '   ' })).rejects.toThrow(COMMUNITY_MESSAGES.nameEmpty)
  })

  it.each([
    ['too short', 'ab'],
    ['too long', 'x'.repeat(41)],
  ])('C3: explains a name that is %s', async (_, name) => {
    await expect(create({ name })).rejects.toThrow(COMMUNITY_MESSAGES.nameLength)
  })

  it('C4: asks for a description, and says description, not name', async () => {
    await expect(create({ description: ' ' })).rejects.toThrow(COMMUNITY_MESSAGES.description)
    expect(COMMUNITY_MESSAGES.description).toMatch(/description/)
  })

  it('C5: says when the name is taken', async () => {
    store.set('communities/jazz_club', { id: 'jazz_club' })

    await expect(create()).rejects.toThrow(COMMUNITY_MESSAGES.taken)
  })

  it('C6: asks a private profile to go public first', async () => {
    store.delete(`publicProfile/${ALICE}`)

    await expect(create()).rejects.toThrow(COMMUNITY_MESSAGES.privateProfile.create)
  })

  it('C6: does the same when joining', async () => {
    store.delete(`publicProfile/${ALICE}`)

    await expect(joinCommunity('jazz_club', ALICE, 'Alice')).rejects.toThrow(
      COMMUNITY_MESSAGES.privateProfile.join,
    )
  })
})
