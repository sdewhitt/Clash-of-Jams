/**
 * User story #16: a player's own look for a scenario. The panel's choices, how they are stored
 * per player and per scenario, and that resetting brings back the creator's defaults.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ScenarioLookPanel } from '@/components/ScenarioLookPanel'
import { NO_OVERRIDES, resolveGraphics } from '@/lib/scenarios/graphics'
import type { OverrideChoices } from '@/lib/scenarios/graphics'
import {
  loadScenarioOverride,
  overrideChoicesFrom,
  resetScenarioOverride,
  saveScenarioOverride,
} from '@/lib/scenarios/overrides'
import type { ScenarioGraphics } from '@/lib/schema/types'

const firestore = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
}))

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, path: string, id: string) => ({ path: `${path}/${id}` }),
  serverTimestamp: () => 'server-timestamp',
  getDoc: async ({ path }: { path: string }) => ({
    exists: () => firestore.docs.has(path),
    data: () => firestore.docs.get(path),
  }),
  setDoc: async ({ path }: { path: string }, data: Record<string, unknown>) => {
    firestore.docs.set(path, data)
  },
  deleteDoc: async ({ path }: { path: string }) => {
    firestore.docs.delete(path)
  },
}))

const creator: ScenarioGraphics = {
  backgroundId: 'bg1',
  colors: { background: '#101010', accent: '#ff8800', text: '#fafafa' },
  displayMode: 'sheet',
}

function Harness({
  theme = 'dark',
  initial = NO_OVERRIDES,
}: {
  theme?: string
  initial?: OverrideChoices
}) {
  const [choices, setChoices] = useState(initial)
  const resolved = resolveGraphics(creator, choices, theme)
  return (
    <>
      <ScenarioLookPanel
        creator={creator}
        choices={choices}
        resolved={resolved}
        onChange={setChoices}
        onReset={() => setChoices(NO_OVERRIDES)}
      />
      <output data-testid="resolved">{JSON.stringify(resolved)}</output>
    </>
  )
}

function resolved() {
  return JSON.parse(screen.getByTestId('resolved').textContent ?? '{}')
}

describe('ScenarioLookPanel', () => {
  it("overrides the creator's display, background and colors, then resets", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Customize' }))

    expect(resolved().displayMode).toBe('sheet')
    await user.click(screen.getByRole('button', { name: 'Key roll' }))
    expect(resolved().displayMode).toBe('roll')

    await user.click(screen.getByRole('checkbox', { name: /background image/ }))
    expect(resolved().backgroundId).toBe(null)

    await user.click(screen.getByRole('button', { name: 'My app theme' }))
    expect(resolved().colors).toBe(null)
    await user.click(screen.getByRole('button', { name: 'Custom' }))
    expect(screen.getByLabelText('My background color')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset to creator defaults' }))
    expect(resolved()).toEqual({
      backgroundId: 'bg1',
      colors: creator.colors,
      displayMode: 'sheet',
      colorsSuppressed: false,
    })
    expect(screen.getByRole('button', { name: 'Reset to creator defaults' })).toBeDisabled()
  })

  it('keeps an accessibility theme by default and lets the player opt into scenario colors', async () => {
    const user = userEvent.setup()
    render(<Harness theme="protanopia" />)
    await user.click(screen.getByRole('button', { name: 'Customize' }))

    expect(resolved().colors).toBe(null)
    expect(screen.getByText(/accessibility theme is kept/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: "Scenario's" }))
    expect(resolved().colors).toEqual(creator.colors)
  })
})

describe('scenario override storage', () => {
  beforeEach(() => firestore.docs.clear())

  it('stores overrides per user and per scenario, apart from the scenario', async () => {
    const choices: OverrideChoices = {
      showBackground: false,
      ignoreScenarioColors: null,
      colors: { background: '#ffffff', accent: '#0000ff', text: '#000000' },
      displayMode: 'roll',
    }
    await saveScenarioOverride('user-1', 'scenario-1', choices)

    expect([...firestore.docs.keys()]).toEqual(['userSettings/user-1/scenarioOverrides/scenario-1'])
    expect(await loadScenarioOverride('user-1', 'scenario-1')).toEqual(choices)
    expect(await loadScenarioOverride('user-1', 'scenario-2')).toEqual(NO_OVERRIDES)
    expect(await loadScenarioOverride('user-2', 'scenario-1')).toEqual(NO_OVERRIDES)
  })

  it('resetting removes the override so the creator defaults return', async () => {
    await saveScenarioOverride('user-1', 'scenario-1', { ...NO_OVERRIDES, displayMode: 'sheet' })
    await resetScenarioOverride('user-1', 'scenario-1')
    expect(await loadScenarioOverride('user-1', 'scenario-1')).toEqual(NO_OVERRIDES)
  })

  it('reads malformed fields as deferring to the creator', () => {
    expect(
      overrideChoicesFrom({
        showBackground: 'yes' as never,
        colors: { background: 'red' } as never,
        displayMode: 'falling' as never,
      }),
    ).toEqual(NO_OVERRIDES)
  })
})
