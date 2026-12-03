/**
 * User story #3: the admin moderation dashboard, with the /admin API stubbed.
 */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ModerationOverview, ModerationRecord, ReportedUser } from '@/lib/admin'
import { ACTION_FAILED, AdminDashboard, LOAD_FAILED } from '@/pages/AdminDashboard'
import { stubApi } from '@/test/api'
import { renderWithAuth, signedIn } from '@/test/render'

const BOB: ReportedUser = {
  uid: 'bob',
  name: 'Bob',
  isBanned: false,
  isSocialRestricted: false,
  reports: [
    {
      id: 'r2',
      reporterUid: 'carol',
      reporterName: 'Carol',
      reason: 'harassment',
      description: 'Rude in match chat',
      state: 'open',
      createdAt: '2026-12-02T10:00:00Z',
    },
    {
      id: 'r1',
      reporterUid: 'dave',
      reporterName: 'Dave',
      reason: 'spam',
      description: '',
      state: 'open',
      createdAt: '2026-12-01T10:00:00Z',
    },
  ],
}

const EMPTY: ModerationOverview = { restricted: [], banned: [], history: [] }

const RECORD: ModerationRecord = {
  id: 'a1',
  action: 'ban',
  moderatorUid: 'user-1',
  moderatorName: 'Player One',
  targetUid: 'bob',
  targetName: 'Bob',
  reportId: null,
  notes: '',
  createdAt: '2026-12-03T10:00:00Z',
}

type Routes = Parameters<typeof stubApi>[0]

function renderDashboard({
  queue = [BOB],
  overview = EMPTY,
  extra = {},
}: { queue?: ReportedUser[]; overview?: ModerationOverview; extra?: Routes } = {}) {
  const routes: Routes = {
    '/admin/reports': { body: queue },
    '/admin/moderation': { body: overview },
    ...extra,
  }
  const fetchMock = stubApi(routes)
  renderWithAuth(<AdminDashboard />, { auth: signedIn({ role: 'admin' }) })
  return { fetchMock, routes }
}

/** [path, body] of every POST, in order. */
function posts(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([input, init]) => [
      new URL(String(input), window.location.href).pathname.replace(/^\/api\/v1/, ''),
      JSON.parse(String(init?.body)),
    ])
}

function loads(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/admin/reports')).length
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AdminDashboard', () => {
  it('lists each reported player with their reports, newest first', async () => {
    renderDashboard()

    const bob = await screen.findByRole('article', { name: 'Bob' })
    expect(within(bob).getByRole('link', { name: 'Bob' })).toHaveAttribute('href', '/profile/bob')
    expect(within(bob).getByText('2 reports')).toBeInTheDocument()
    const reports = within(bob).getAllByRole('listitem')
    expect(reports[0]).toHaveTextContent('Harassment or bullying')
    expect(reports[0]).toHaveTextContent('Rude in match chat')
    expect(reports[0]).toHaveTextContent('Reported by Carol')
    expect(reports[1]).toHaveTextContent('Spam')
    expect(reports[1]).toHaveTextContent('Reported by Dave')
  })

  it('says so when there is nothing to review', async () => {
    renderDashboard({ queue: [] })

    expect(await screen.findByText('No open reports. Nice.')).toBeInTheDocument()
    expect(screen.getByText('Nobody is restricted.')).toBeInTheDocument()
    expect(screen.getByText('Nobody is banned.')).toBeInTheDocument()
    expect(screen.getByText('No actions yet.')).toBeInTheDocument()
  })

  it('bans a player with a note, then reloads the queue', async () => {
    const { fetchMock, routes } = renderDashboard({
      extra: { '/admin/users/bob/ban': { body: RECORD } },
    })
    const bob = await screen.findByRole('article', { name: 'Bob' })

    await userEvent.click(within(bob).getByRole('button', { name: 'Ban' }))
    const dialog = screen.getByRole('dialog', { name: 'Ban Bob?' })
    expect(dialog).toHaveTextContent('signed out everywhere')
    await userEvent.type(within(dialog).getByLabelText(/Note for the history/), '  Slurs  ')
    routes['/admin/reports'] = { body: [] }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ban' }))

    expect(posts(fetchMock)).toEqual([['/admin/users/bob/ban', { notes: 'Slurs' }]])
    expect(await screen.findByText('No open reports. Nice.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(loads(fetchMock)).toBe(2)
  })

  it('restricts a player', async () => {
    const { fetchMock } = renderDashboard({
      extra: { '/admin/users/bob/restrict': { body: { ...RECORD, action: 'restrict_social' } } },
    })
    const bob = await screen.findByRole('article', { name: 'Bob' })

    await userEvent.click(within(bob).getByRole('button', { name: 'Restrict' }))
    const dialog = screen.getByRole('dialog', { name: 'Restrict Bob?' })
    expect(dialog).toHaveTextContent('keep their friends and communities')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restrict' }))

    await waitFor(() =>
      expect(posts(fetchMock)).toEqual([['/admin/users/bob/restrict', { notes: '' }]]),
    )
  })

  it('offers to lift a restriction already in place, and hides Ban for a banned player', async () => {
    renderDashboard({ queue: [{ ...BOB, isSocialRestricted: true, isBanned: true }] })
    const bob = await screen.findByRole('article', { name: 'Bob' })

    expect(within(bob).getByText('Restricted')).toBeInTheDocument()
    expect(within(bob).getByText('Banned')).toBeInTheDocument()
    expect(within(bob).getByRole('button', { name: 'Lift restriction' })).toBeInTheDocument()
    expect(within(bob).queryByRole('button', { name: 'Ban' })).not.toBeInTheDocument()
  })

  it('dismisses one report', async () => {
    const { fetchMock } = renderDashboard({
      extra: { '/admin/reports/r1/dismiss': { body: { ...RECORD, action: 'dismiss' } } },
    })
    await screen.findByRole('article', { name: 'Bob' })

    await userEvent.click(screen.getByRole('button', { name: "Dismiss Dave's report" }))
    const dialog = screen.getByRole('dialog', { name: 'Dismiss this report about Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dismiss report' }))

    await waitFor(() =>
      expect(posts(fetchMock)).toEqual([['/admin/reports/r1/dismiss', { notes: '' }]]),
    )
  })

  it('lifts restrictions and bans from the lists of moderated players', async () => {
    const { fetchMock } = renderDashboard({
      queue: [],
      overview: {
        restricted: [{ uid: 'erin', name: 'Erin' }],
        banned: [{ uid: 'bob', name: 'Bob' }],
        history: [],
      },
      extra: {
        '/admin/users/erin/unrestrict': { body: RECORD },
        '/admin/users/bob/unban': { body: RECORD },
      },
    })

    await userEvent.click(await screen.findByRole('button', { name: 'Lift restriction for Erin' }))
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Lift Erin’s restriction?' })).getByRole('button', {
        name: 'Lift restriction',
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Unban for Bob' }))
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Unban Bob?' })).getByRole('button', {
        name: 'Unban',
      }),
    )

    await waitFor(() =>
      expect(posts(fetchMock)).toEqual([
        ['/admin/users/erin/unrestrict', { notes: '' }],
        ['/admin/users/bob/unban', { notes: '' }],
      ]),
    )
  })

  it('shows recent actions with who took them and why', async () => {
    renderDashboard({
      queue: [],
      overview: {
        ...EMPTY,
        history: [
          { ...RECORD, notes: 'Slurs in chat' },
          { ...RECORD, id: 'a0', action: 'dismiss', targetName: 'Carol' },
        ],
      },
    })

    const history = within(await screen.findByRole('region', { name: 'Recent actions' }))
    const [ban, dismiss] = history.getAllByRole('listitem')
    expect(ban).toHaveTextContent('Banned: Bob, by Player One')
    expect(ban).toHaveTextContent('Slurs in chat')
    expect(dismiss).toHaveTextContent('Report dismissed: Carol, by Player One')
  })

  it.each([
    [409, { detail: 'That player is already banned.' }, 'That player is already banned.'],
    [
      403,
      { detail: 'Admins and moderators can’t be restricted or banned.' },
      'Admins and moderators can’t be restricted or banned.',
    ],
    [422, { detail: [{ msg: 'String too long' }] }, ACTION_FAILED],
    [500, {}, 'The server is unavailable. Please try again.'],
  ])('keeps the dialog open and explains a %i', async (status, body, message) => {
    renderDashboard({ extra: { '/admin/users/bob/ban': { status, body } } })
    const bob = await screen.findByRole('article', { name: 'Bob' })

    await userEvent.click(within(bob).getByRole('button', { name: 'Ban' }))
    const dialog = screen.getByRole('dialog', { name: 'Ban Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ban' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message)
    expect(within(dialog).getByRole('button', { name: 'Ban' })).toBeEnabled()
  })

  it('can be cancelled without sending anything', async () => {
    const { fetchMock } = renderDashboard()
    const bob = await screen.findByRole('article', { name: 'Bob' })

    await userEvent.click(within(bob).getByRole('button', { name: 'Ban' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(posts(fetchMock)).toEqual([])
  })

  it('reports a failed load and retries', async () => {
    const { routes } = renderDashboard({
      extra: { '/admin/reports': { status: 500, body: {} } },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(LOAD_FAILED)
    routes['/admin/reports'] = { body: [BOB] }
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('article', { name: 'Bob' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
