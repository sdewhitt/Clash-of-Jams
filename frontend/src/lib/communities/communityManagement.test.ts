/**
 * User story #86: creating or joining a community says exactly which rule was broken
 * (rows C1-C6 of docs/validation-matrix.md). The rules the form can check are checked
 * here, each with its own message; the rest come back from the /communities API.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  COMMUNITY_MESSAGES,
  createCommunity,
  joinCommunity,
} from '@/lib/communities/communityManagement'
import { stubApi } from '@/test/api'

vi.mock('@/lib/firebase', () => ({ db: {}, auth: { currentUser: null } }))

function create(overrides: { icon?: string; name?: string; description?: string } = {}) {
  return createCommunity(
    overrides.icon ?? 'data:image/png;base64,x',
    overrides.name ?? 'Jazz Club',
    overrides.description ?? 'Late-night standards.',
    true,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createCommunity messages', () => {
  it('creates a community that breaks no rule', async () => {
    stubApi({ '/communities': { status: 201, body: 'jazz_club' } })

    await expect(create()).resolves.toBe('jazz_club')
  })

  it.each([
    ['C1', 'asks for an icon', { icon: '  ' }, COMMUNITY_MESSAGES.icon],
    ['C2', 'asks for a name', { name: '   ' }, COMMUNITY_MESSAGES.nameEmpty],
    ['C3', 'explains a short name', { name: 'ab' }, COMMUNITY_MESSAGES.nameLength],
    ['C3', 'explains a long name', { name: 'x'.repeat(41) }, COMMUNITY_MESSAGES.nameLength],
    ['C4', 'asks for a description', { description: ' ' }, COMMUNITY_MESSAGES.description],
  ])('%s: %s without calling the API', async (_, __, overrides, message) => {
    const fetchMock = stubApi({})

    await expect(create(overrides)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('C4: says description, not name, for a missing description', () => {
    expect(COMMUNITY_MESSAGES.description).toMatch(/description/)
  })

  it('C5: passes on the API’s message when the name is taken', async () => {
    stubApi({
      '/communities': {
        status: 409,
        body: { detail: 'A community with that name already exists' },
      },
    })

    await expect(create()).rejects.toThrow('A community with that name already exists')
  })
})

describe('joinCommunity messages', () => {
  it('C6: passes on the API’s message for a private profile', async () => {
    stubApi({
      '/communities/jazz_club/join': {
        status: 403,
        body: { detail: 'A public profile is required to join' },
      },
    })

    await expect(joinCommunity('jazz_club')).rejects.toThrow('A public profile is required to join')
  })
})
