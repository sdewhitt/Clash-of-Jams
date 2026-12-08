import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { Community } from '@/lib/schema/types'
import CommunitySearchResult from './CommunitySearchResult'

const { status } = vi.hoisted(() => ({ status: vi.fn() }))
vi.mock('@/lib/communities/communityRequests', () => ({ useRequestStatus: status }))
vi.mock('@/lib/communities/communityManagement', () => ({}))
vi.mock('@/lib/auth/useAuth', () => ({ useAuth: () => ({ profile: null }) }))

it.each([true, false])('updates search actions after a ban or unban (public=%s)', isPublic => {
  const community = { id: 'jazz', name: 'Jazz', isPublic } as Community
  const card = () => <MemoryRouter><CommunitySearchResult community={community} activeUid="me" activeDisplayName="Me" member={false} /></MemoryRouter>
  const action = isPublic ? 'Join Community' : 'Request to Join'

  status.mockReturnValue({ loading: true })
  const view = render(card())
  expect(screen.queryByRole('button', { name: action })).toBeNull()

  status.mockReturnValue({ communityStatus: 'blocked', requestType: 'community_ban' })
  view.rerender(card())
  expect(screen.getByRole('status')).toHaveTextContent(/^Banned$/)
  expect(screen.queryByRole('button')).toBeNull()

  status.mockReturnValue({ communityStatus: null })
  view.rerender(card())
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('button', { name: action })).toBeEnabled()
})
