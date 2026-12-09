/**
 * Loads, edits and saves one player's overrides for a scenario, and resolves them against the
 * creator's graphics and the app theme into what the practice view shows.
 */
import { useEffect, useRef, useState } from 'react'

import { NO_OVERRIDES, resolveGraphics } from '@/lib/scenarios/graphics'
import type { OverrideChoices, ResolvedGraphics } from '@/lib/scenarios/graphics'
import {
  loadScenarioOverride,
  resetScenarioOverride,
  saveScenarioOverride,
} from '@/lib/scenarios/overrides'
import type { ScenarioGraphics } from '@/lib/schema/types'

/** Color pickers fire on every drag step; saving waits for them to settle. */
const SAVE_DELAY_MS = 600

/** The app theme in force, as ThemeProvider sets it on the root element. */
function currentAppTheme() {
  return typeof document === 'undefined' ? null : (document.documentElement.dataset.theme ?? null)
}

export function useScenarioLook(
  uid: string | null,
  scenarioId: string | null,
  creator: ScenarioGraphics,
) {
  const [choices, setChoices] = useState<OverrideChoices>(NO_OVERRIDES)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!uid || !scenarioId) return
    let cancelled = false
    loadScenarioOverride(uid, scenarioId)
      .then((loaded) => {
        if (!cancelled) setChoices(loaded)
      })
      // Overrides are a nicety: without them the scenario plays as its creator set it.
      .catch(console.error)
    return () => {
      cancelled = true
    }
  }, [uid, scenarioId])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  function change(next: OverrideChoices) {
    setChoices(next)
    setError(null)
    if (!uid || !scenarioId) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      saveScenarioOverride(uid, scenarioId, next).catch((caught: unknown) => {
        console.error(caught)
        setError('Your look could not be saved. It applies until you leave this page.')
      })
    }, SAVE_DELAY_MS)
  }

  function reset() {
    if (timer.current) clearTimeout(timer.current)
    setChoices(NO_OVERRIDES)
    setError(null)
    if (!uid || !scenarioId) return
    resetScenarioOverride(uid, scenarioId).catch((caught: unknown) => {
      console.error(caught)
      setError('Your look could not be reset. Try again.')
    })
  }

  const resolved: ResolvedGraphics = resolveGraphics(creator, choices, currentAppTheme())
  return { choices, resolved, error, change, reset }
}
