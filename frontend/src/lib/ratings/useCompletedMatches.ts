import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'
import type { Instrument } from '@/lib/schema/types'

export type RecentMatch = {
    matchId: string
    scenarioTitle: string
    endedAt: string
    isRated: boolean
    outcome: 'win' | 'loss' | 'draw' | 'forfeit' | null
    score: number | null
    opponentScore: number | null
}

export function useCompletedMatches(
  uid: string | undefined,
  instrument?: Instrument,
  limit = 20,
) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    matches: RecentMatch[]
    error: string | null
  } | null>(null)

  const params = new URLSearchParams({ limit: String(limit) })
  if (instrument) params.set('instrument', instrument)
  const path = `/history/matches?${params.toString()}`
  const key = uid ? `${uid}:${path}:${attempt}` : null

  useEffect(() => {
    if (!key) return
    let active = true

    void apiFetch<RecentMatch[]>(path)
      .then((matches) => {
        if (active) setResult({ key, matches, error: null })
      })
      .catch(() => {
        if (active) {
          setResult({ key, matches: [], error: 'Could not load recent matches.' })
        }
      })

    return () => {
      active = false
    }
  }, [key, path])

  const current = result?.key === key ? result : null

  return {
    matches: current?.matches ?? [],
    loading: key !== null && current === null,
    error: current?.error ?? null,
    retry: () => setAttempt((value) => value + 1),
  }
}