/**
 * User story #87: reporting another player from their public profile.
 */
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CHOOSE_REASON,
  OTHER_NEEDS_DETAILS,
  REPORT_REJECTED,
  ReportUserButton,
} from '@/components/ReportUserButton'
import { canReport } from '@/lib/reports'
import { stubApi } from '@/test/api'
import { renderWithAuth, signedIn } from '@/test/render'

const RECEIPT = {
  id: 'report-1',
  targetUid: 'bob',
  reason: 'harassment',
  state: 'open',
  createdAt: '2026-12-02T00:00:00Z',
}

function renderReport(route?: { status?: number; body: unknown }) {
  const fetchMock = stubApi(route ? { '/reports': route } : {})
  renderWithAuth(<ReportUserButton targetUid="bob" targetName="Bob" />, { auth: signedIn() })
  return fetchMock
}

function sentBodies(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)))
}

async function openForm() {
  await userEvent.click(screen.getByRole('button', { name: 'Report player' }))
  return screen.getByRole('dialog', { name: 'Report Bob' })
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ReportUserButton', () => {
  it('sends the chosen reason and note, then confirms', async () => {
    const fetchMock = renderReport({ status: 201, body: RECEIPT })

    await openForm()
    await userEvent.click(screen.getByLabelText('Harassment or bullying'))
    await userEvent.type(screen.getByLabelText('Details (optional)'), '  Rude in chat  ')
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(sentBodies(fetchMock)).toEqual([
      { targetUid: 'bob', reason: 'harassment', description: 'Rude in chat' },
    ])
    expect(await screen.findByRole('status')).toHaveTextContent(
      "Thanks, your report was sent. An admin will review it. Bob won't be told who reported them.",
    )
  })

  it('marks the player as reported once the dialog is closed', async () => {
    renderReport({ status: 201, body: RECEIPT })

    await openForm()
    await userEvent.click(screen.getByLabelText('Spam'))
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reported' })).toBeDisabled()
  })

  it('asks for a reason before sending anything', async () => {
    const fetchMock = renderReport()

    await openForm()
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(screen.getByRole('alert')).toHaveTextContent(CHOOSE_REASON)
    expect(sentBodies(fetchMock)).toEqual([])
  })

  it('requires details when the reason is Other', async () => {
    const fetchMock = renderReport()

    await openForm()
    await userEvent.click(screen.getByLabelText('Other'))
    await userEvent.type(screen.getByLabelText('Details (required)'), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(screen.getByRole('alert')).toHaveTextContent(OTHER_NEEDS_DETAILS)
    expect(sentBodies(fetchMock)).toEqual([])
  })

  it.each([
    [409, 'You already reported this player. An admin will review it soon.'],
    [400, "You can't report yourself."],
    [404, 'That player could not be found.'],
  ])('shows the reason the server gave for a %i', async (status, detail) => {
    renderReport({ status, body: { detail } })

    await openForm()
    await userEvent.click(screen.getByLabelText('Cheating'))
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByRole('button', { name: 'Send report' })).toBeEnabled()
  })

  it('explains a validation failure in plain words', async () => {
    renderReport({ status: 422, body: { detail: [{ msg: 'String too long' }] } })

    await openForm()
    await userEvent.click(screen.getByLabelText('Spam'))
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(REPORT_REJECTED)
  })

  it('tells the reporter when the server is unreachable', async () => {
    renderReport()
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')))

    await openForm()
    await userEvent.click(screen.getByLabelText('Spam'))
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the server. Please try again.',
    )
  })

  it('tells the reporter when the server fails', async () => {
    renderReport({ status: 500, body: {} })

    await openForm()
    await userEvent.click(screen.getByLabelText('Spam'))
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The server is unavailable. Please try again.',
    )
  })

  it('can be cancelled without sending', async () => {
    const fetchMock = renderReport()

    await openForm()
    await userEvent.click(screen.getByLabelText('Spam'))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(sentBodies(fetchMock)).toEqual([])
    expect(screen.getByRole('button', { name: 'Report player' })).toBeEnabled()
  })
})

describe('canReport', () => {
  it('allows a signed-in player to report someone else', () => {
    expect(canReport('alice', 'bob')).toBe(true)
  })

  it.each([
    ['their own profile', 'alice', 'alice'],
    ['while signed out', undefined, 'bob'],
    ['with no profile loaded', 'alice', undefined],
  ])('hides reporting on %s', (_, viewer, target) => {
    expect(canReport(viewer, target)).toBe(false)
  })
})
