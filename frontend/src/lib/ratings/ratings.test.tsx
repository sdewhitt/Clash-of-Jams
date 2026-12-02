import { act, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Timestamp } from 'firebase/firestore'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, apiFetch } from '@/lib/api'
import type { RecentMatch } from '@/lib/ratings/useCompletedMatches'
import { useRatingHistory } from '@/lib/ratings/useRatingHistory'
import { useSkillRatings } from '@/lib/ratings/useSkillRatings'
import type { Instrument, RatingEvent } from '@/lib/schema/types'
import { Home } from '@/pages/Home'
import { RatingHistory } from '@/pages/RatingHistory'
import { renderWithAuth, signedIn } from '@/test/render'

type Snapshot = { docs: { data: () => unknown }[]; data: () => Record<string, unknown> }

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: vi.fn(),
}))

const { listeners, settings, updateDoc } = vi.hoisted(() => ({
  settings: new Map<string, Record<string, unknown>>(),
  updateDoc: vi.fn(),
  listeners: new Map<
    string,
    {
      next: (snapshot: Snapshot) => void
      error: () => void
      unsubscribe: ReturnType<typeof vi.fn>
    }
  >(),
}))

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  collection: (_db: unknown, path: string) => ({ path }),
  doc: (_db: unknown, ...parts: string[]) => ({ path: parts.join('/') }),
  query: (ref: { path: string }) => ref,
  updateDoc,
  getDoc: async (ref: { path: string }) => ({
    exists: () => settings.has(ref.path),
    data: () => settings.get(ref.path),
  }),
  // Batched writes reach the same fake store as updateDoc, and stop at the first failure.
  writeBatch: () => {
    const writes: [{ path: string }, Record<string, unknown>][] = []
    return {
      update: (ref: { path: string }, data: Record<string, unknown>) => writes.push([ref, data]),
      commit: async () => {
        for (const [ref, data] of writes) await updateDoc(ref, data)
      },
    }
  },
  onSnapshot: (ref: { path: string }, next: (snapshot: Snapshot) => void, error: () => void) => {
    const unsubscribe = vi.fn()
    listeners.set(ref.path, { next, error, unsubscribe })
    if (settings.has(ref.path)) next({ docs: [], data: () => settings.get(ref.path)! })
    return unsubscribe
  },
}))

const now = Timestamp.fromDate(new Date('2026-10-07T20:00:00Z'))
const event: RatingEvent = {
  matchId: 'match-1',
  uid: 'user-1',
  opponentUid: 'opponent',
  instrument: 'piano',
  outcome: 'win',
  reason: 'completed',
  score: 0.9,
  opponentScore: 0.7,
  eloBefore: 400,
  opponentEloBefore: 400,
  eloAfter: 416,
  eloDelta: 16,
  expectedScore: 0.5,
  actualScore: 1,
  kFactor: 32,
  gamesPlayedBefore: 0,
  gamesPlayedAfter: 1,
  isProvisional: true,
  tierAfter: 'bronze',
  modelVersion: 'elo-v1',
  appliedAt: now,
}

const completedMatch: RecentMatch = {
  matchId: event.matchId,
  scenarioTitle: 'Shared riff',
  endedAt: now.toDate().toISOString(),
  isRated: true,
  outcome: event.outcome,
  score: event.score,
  opponentScore: event.opponentScore,
}
const pianoMatchesPath = '/history/matches?limit=20&instrument=piano'
const guitarMatchesPath = '/history/matches?limit=20&instrument=guitar'

function emit(path: string, documents: unknown[] = [], data: Record<string, unknown> = {}) {
  const listener = listeners.get(path)
  if (!listener) throw new Error('No subscription at ' + path)
  act(() =>
    listener.next({ docs: documents.map((item) => ({ data: () => item })), data: () => data }),
  )
}

function emitRating(elo = 400, instrument: Instrument = 'piano') {
  emit('users/user-1/skillRatings', [
    {
      uid: 'user-1',
      instrument,
      elo,
      tier: 'bronze',
      gamesPlayed: elo === 400 ? 0 : 1,
      isProvisional: true,
      updatedAt: now,
    },
  ])
}

function emitPreferences( data: Record<string, unknown> = {} ) {
  emit('userPreferences/user-1', [], data)
}

beforeEach(() => {
  listeners.clear()
  settings.clear()
  vi.mocked(apiFetch).mockReset().mockResolvedValue([])

  updateDoc
    .mockReset()
    .mockImplementation(
      async (
        ref: { path: string },
        data: Record<string, unknown>
      ) => {
        const updatedData = {
          ...settings.get(ref.path),
          ...data,
        }

        settings.set(ref.path, updatedData)

        listeners.get(ref.path)?.next({
          docs: [],
          data: () => updatedData,
        })
      }
    )
})

describe('live rating subscriptions', () => {
  it('uses the preferred instrument and updates ratings without a reload', () => {
    const { result } = renderHook(() => useSkillRatings('user-1'))
  
    expect(result.current.loading).toBe(true)
  
    emitRating(400, 'guitar')
    emitPreferences({ preferredInstrument: 'guitar' })
  
    expect(result.current.preferredInstrument).toBe('guitar')
    expect(result.current.ratings[0].elo).toBe(400)
  
    emitRating(416, 'guitar')
  
    expect(result.current.ratings[0].elo).toBe(416)
  })

  it('cleans up subscriptions and hides the previous account immediately', () => {
    const { result, rerender } = renderHook(({ uid }) => useSkillRatings(uid), {
      initialProps: { uid: 'user-1' },
    })
    emitRating()
    const previous = listeners.get('users/user-1/skillRatings')!
    rerender({ uid: 'user-2' })
    expect(previous.unsubscribe).toHaveBeenCalledOnce()
    expect(result.current.ratings).toEqual([])
    expect(result.current.loading).toBe(true)
  })

  it('reports a failed subscription without fabricating a starting rating', () => {
    const { result } = renderHook(() => useSkillRatings('user-1'))
    act(() => listeners.get('users/user-1/skillRatings')!.error())
    expect(result.current.ratings).toEqual([])
    expect(result.current.error).toBe('Could not load your ratings.')
  })

  it('makes no database calls when signed out', () => {
    renderHook(() => useSkillRatings(undefined))
    expect(listeners.size).toBe(0)
  })

  it('hides stale history when switching instruments', () => {
    const { result, rerender } = renderHook(
      ({ instrument }: { instrument: Instrument }) => useRatingHistory('user-1', instrument),
      { initialProps: { instrument: 'piano' as Instrument } },
    )
    emit('users/user-1/skillRatings/piano/history', [event])
    expect(result.current.events).toHaveLength(1)
    const previous = listeners.get('users/user-1/skillRatings/piano/history')!
    rerender({ instrument: 'guitar' })
    expect(result.current.events).toEqual([])
    expect(previous.unsubscribe).toHaveBeenCalledOnce()
  })

  it('ignores callbacks from a cancelled history subscription', () => {
    const { result, rerender } = renderHook(
      ({ instrument }: { instrument: Instrument }) => useRatingHistory('user-1', instrument),
      { initialProps: { instrument: 'piano' as Instrument } },
    )
    const previous = listeners.get('users/user-1/skillRatings/piano/history')!
    rerender({ instrument: 'guitar' })
    emit('users/user-1/skillRatings/guitar/history')
    act(() => previous.next({ docs: [{ data: () => event }], data: () => ({}) }))
    expect(result.current.loading).toBe(false)
    expect(result.current.events).toEqual([])
  })
})

describe('Elo UI', () => {
  it('shows live Elo beside the username without navigating away', () => {
    renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating()
    expect(screen.getByText('Piano-400')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /View piano Elo/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    emitRating(416)
    expect(screen.getByText('Piano-416')).toBeInTheDocument()
    expect(screen.queryByText('Piano-400')).not.toBeInTheDocument()
  })

  it('opens Elo details, saves the instrument and restores it after remount', async () => {
    const mounted = renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating()
    await userEvent.click(screen.getByRole('button', { name: /View piano Elo/ }))
    expect(screen.getByRole('region', { name: 'Elo details' })).toHaveTextContent(
      'Beating a stronger opponent',
    )
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'guitar')
    await waitFor(() =>
      expect(updateDoc).toHaveBeenCalledWith(
        { path: 'userPreferences/user-1' },
        expect.objectContaining({ preferredInstrument: 'guitar' }),
      ),
    )
    emitRating(450, 'guitar')
    expect(screen.getByRole('button', { name: /View guitar Elo/ })).toHaveTextContent('Guitar-450')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Elo details' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /View guitar Elo/ })).toHaveFocus()
    mounted.unmount()
    renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating(450, 'guitar')
    await userEvent.click(screen.getByRole('button', { name: /View guitar Elo/ }))
    expect(screen.getByLabelText('Instrument')).toHaveValue('guitar')
  })

  it('keeps a hidden instrument off the public profile when it changes', async () => {
    settings.set('userSettings/user-1', { publicInstrument: false })
    settings.set('publicProfile/user-1', { preferredInstrument: '' })
    renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating()
    await userEvent.click(screen.getByRole('button', { name: /View piano Elo/ }))
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'guitar')
    await waitFor(() =>
      expect(updateDoc).toHaveBeenCalledWith(
        { path: 'publicProfile/user-1' },
        { preferredInstrument: '' },
      ),
    )
  })

  it('updates a public instrument on the public profile when it changes', async () => {
    settings.set('userSettings/user-1', { publicInstrument: true })
    settings.set('publicProfile/user-1', { preferredInstrument: 'piano' })
    renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating()
    await userEvent.click(screen.getByRole('button', { name: /View piano Elo/ }))
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'guitar')
    await waitFor(() =>
      expect(updateDoc).toHaveBeenCalledWith(
        { path: 'publicProfile/user-1' },
        { preferredInstrument: 'guitar' },
      ),
    )
  })

  it('shows a failed preference save and retains the previous instrument', async () => {
    updateDoc.mockRejectedValueOnce(new Error('permission-denied'))
    renderWithAuth(<Home />, { auth: signedIn(), route: '/home' })
    emitRating()
    await userEvent.click(screen.getByRole('button', { name: /View piano Elo/ }))
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'guitar')
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your instrument')
    expect(screen.getByLabelText('Instrument')).toHaveValue('piano')
  })

  it('shows empty history when there are no completed matches', async () => {
    renderWithAuth(<RatingHistory />, { auth: signedIn() })
    expect(screen.getByText('Loading history…')).toBeInTheDocument()
    emitRating()
    expect(listeners.has('users/user-1/skillRatings/piano/history')).toBe(false)
    expect(await screen.findByText(/No previous matches/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('renders a committed rating breakdown for a completed match', async () => {
    vi.mocked(apiFetch).mockResolvedValue([completedMatch])
    renderWithAuth(<RatingHistory />, { auth: signedIn() })
    emitRating(416)
    emit('users/user-1/skillRatings/piano/history', [event])
    expect(await screen.findByRole('heading', { name: 'Win' })).toBeInTheDocument()
    expect(screen.getByLabelText('Rating change')).toHaveTextContent('400 → 416 (+16)')
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText('70%')).toBeInTheDocument()
    expect(screen.queryByText(/No previous matches/)).not.toBeInTheDocument()
  })

  it('switches instruments without showing the previous result', async () => {
    vi.mocked(apiFetch).mockImplementation(async (path) =>
      path === pianoMatchesPath ? [completedMatch] : [],
    )
    renderWithAuth(<RatingHistory />, { auth: signedIn() })
    emitRating(416)
    emit('users/user-1/skillRatings/piano/history', [event])
    expect(await screen.findByLabelText('Rating change')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'guitar')
    expect(screen.queryByRole('heading', { name: 'Win' })).not.toBeInTheDocument()
    expect(await screen.findByText(/No previous matches/)).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(guitarMatchesPath)
  })

  it('renders rating subscription and completed match request errors', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(403, 'Forbidden'))
    renderWithAuth(<RatingHistory />, { auth: signedIn() })
    act(() => listeners.get('users/user-1/skillRatings')!.error())
    expect(await screen.findByText('Could not load recent matches.')).toBeInTheDocument()
    expect(screen.getByText('Could not load your ratings.')).toBeInTheDocument()
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    expect(screen.queryByText(/No previous matches/)).not.toBeInTheDocument()
  })

  it('retries a failed completed match request and renders results without a reload', async () => {
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(new ApiError(503, 'Unavailable'))
      .mockResolvedValueOnce([completedMatch])
    renderWithAuth(<RatingHistory />, { auth: signedIn() })
    emitRating(416)
    emit('users/user-1/skillRatings/piano/history', [event])
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load recent matches.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Rating change')).toHaveTextContent('400 → 416 (+16)')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(apiFetch).toHaveBeenNthCalledWith(2, pianoMatchesPath)
  })
})
