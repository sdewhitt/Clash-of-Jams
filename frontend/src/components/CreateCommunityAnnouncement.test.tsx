/**
 * User story #86: posting an announcement explains every rejection (rows N1-N3 of
 * docs/validation-matrix.md), including a failed request (row G1 in a real component).
 */
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FirebaseError } from 'firebase/app'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RESTRICTED_NOTICE } from '@/lib/admin'
import { OFFLINE } from '@/lib/errors'
import { renderWithAuth, signedIn } from '@/test/render'

vi.mock('@/lib/communities/communityNotifications', () => ({
  createCommunityAnnouncement: vi.fn(async () => {}),
}))

const { createCommunityAnnouncement } = await import('@/lib/communities/communityNotifications')
const { CreateCommunityAnnouncement } = await import('@/components/CreateCommunityAnnouncement')

const onClose = vi.fn()

function renderForm(auth = signedIn()) {
  renderWithAuth(
    <CreateCommunityAnnouncement communityId="jazz_club" announcerUid="user-1" onClose={onClose} />,
    { auth },
  )
}

async function post(title: string, body: string) {
  if (title)
    await userEvent.type(screen.getByPlaceholderText("Enter announcement's title..."), title)
  if (body)
    await userEvent.type(screen.getByPlaceholderText('Enter announcement information...'), body)
  await userEvent.click(screen.getByRole('button', { name: 'Create Announcement' }))
}

beforeEach(() => {
  vi.mocked(createCommunityAnnouncement).mockReset().mockResolvedValue()
  onClose.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('CreateCommunityAnnouncement messages', () => {
  it('posts an announcement that breaks no rule', async () => {
    renderForm()
    await post('Jam night', 'Friday at 8')

    expect(createCommunityAnnouncement).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalled()
  })

  it('N1: asks for a title', async () => {
    renderForm()
    await post('', 'Friday at 8')

    expect(screen.getByRole('alert')).toHaveTextContent('Announcement title cannot be empty.')
    expect(createCommunityAnnouncement).not.toHaveBeenCalled()
  })

  it('N2: asks for a body', async () => {
    renderForm()
    await post('Jam night', '   ')

    expect(screen.getByRole('alert')).toHaveTextContent('Announcement body cannot be empty.')
    expect(createCommunityAnnouncement).not.toHaveBeenCalled()
  })

  it('N3: tells a restricted player why they cannot post', async () => {
    renderForm(signedIn({ isSocialRestricted: true }))
    await post('Jam night', 'Friday at 8')

    expect(screen.getByRole('alert')).toHaveTextContent(RESTRICTED_NOTICE)
    expect(createCommunityAnnouncement).not.toHaveBeenCalled()
  })

  it('G1: says the player is offline instead of showing Firebase’s text', async () => {
    vi.mocked(createCommunityAnnouncement).mockRejectedValue(
      new FirebaseError('unavailable', 'Failed to get document because the client is offline.'),
    )
    renderForm()
    await post('Jam night', 'Friday at 8')

    expect(await screen.findByRole('alert')).toHaveTextContent(OFFLINE)
    expect(onClose).not.toHaveBeenCalled()
  })
})
