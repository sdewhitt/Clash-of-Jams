/**
 * A player's own look for the scenario they are about to play (user story #16): hide the
 * background, swap the colors, pick the display. Choices are saved per player and per scenario,
 * and "Reset to creator defaults" clears them. Nothing here changes what anyone else sees.
 */
import { useState } from 'react'

import {
  DEFAULT_CUSTOM_COLORS,
  DISPLAY_MODE_LABELS,
  contrastWarnings,
  hasOverrides,
} from '@/lib/scenarios/graphics'
import type { OverrideChoices, ResolvedGraphics } from '@/lib/scenarios/graphics'
import type { DisplayMode, ScenarioColors, ScenarioGraphics } from '@/lib/schema/types'

const BUTTON_CLASS =
  'rounded-lg border-2 border-accent-start px-3 py-1.5 text-sm font-bold text-ink ' +
  'transition-colors hover:bg-accent-base-middle disabled:cursor-not-allowed disabled:opacity-50'
const PRESSED_CLASS = 'bg-accent-base-middle'

const COLOR_FIELDS: { key: keyof ScenarioColors; label: string }[] = [
  { key: 'background', label: 'Background' },
  { key: 'accent', label: 'Notes' },
  { key: 'text', label: 'Text' },
]

type ColorSource = 'scenario' | 'theme' | 'mine'

interface ScenarioLookPanelProps {
  creator: ScenarioGraphics
  choices: OverrideChoices
  resolved: ResolvedGraphics
  onChange: (choices: OverrideChoices) => void
  onReset: () => void
  /** Shown under the panel when a save fails. */
  error?: string | null
}

export function ScenarioLookPanel({
  creator,
  choices,
  resolved,
  onChange,
  onReset,
  error,
}: ScenarioLookPanelProps) {
  const [open, setOpen] = useState(false)
  const source: ColorSource = choices.colors
    ? 'mine'
    : resolved.colors === null
      ? 'theme'
      : 'scenario'
  const warnings = choices.colors ? contrastWarnings(choices.colors) : []

  function chooseSource(next: ColorSource) {
    if (next === 'mine') {
      onChange({
        ...choices,
        colors: choices.colors ?? creator.colors ?? { ...DEFAULT_CUSTOM_COLORS },
      })
    } else {
      onChange({ ...choices, colors: null, ignoreScenarioColors: next === 'theme' })
    }
  }

  return (
    <section
      aria-labelledby="scenario-look-heading"
      className="w-full max-w-xl rounded-xl border-2 border-accent-start bg-base-start/80 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id="scenario-look-heading" className="text-sm font-bold text-ink">
          Look
          {hasOverrides(choices) && (
            <span className="ml-2 font-normal text-muted">(customized)</span>
          )}
        </h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="scenario-look-options"
          onClick={() => setOpen((value) => !value)}
          className="text-sm font-semibold text-ink underline"
        >
          {open ? 'Hide options' : 'Customize'}
        </button>
      </div>

      {open && (
        <div id="scenario-look-options" className="mt-3 flex flex-col gap-3 text-sm text-ink">
          <div role="group" aria-label="Display" className="flex flex-wrap items-center gap-2">
            <span className="w-24 font-semibold text-muted">Display</span>
            {(Object.keys(DISPLAY_MODE_LABELS) as DisplayMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={resolved.displayMode === mode}
                onClick={() => onChange({ ...choices, displayMode: mode })}
                className={`${BUTTON_CLASS} ${resolved.displayMode === mode ? PRESSED_CLASS : ''}`}
              >
                {DISPLAY_MODE_LABELS[mode]}
              </button>
            ))}
          </div>

          {creator.backgroundId && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={choices.showBackground !== false}
                onChange={(event) =>
                  onChange({ ...choices, showBackground: event.target.checked ? null : false })
                }
                className="accent-accent-start"
              />
              Show the scenario&apos;s background image
            </label>
          )}

          <div role="group" aria-label="Colors" className="flex flex-wrap items-center gap-2">
            <span className="w-24 font-semibold text-muted">Colors</span>
            {creator.colors && (
              <button
                type="button"
                aria-pressed={source === 'scenario'}
                onClick={() => chooseSource('scenario')}
                className={`${BUTTON_CLASS} ${source === 'scenario' ? PRESSED_CLASS : ''}`}
              >
                Scenario&apos;s
              </button>
            )}
            <button
              type="button"
              aria-pressed={source === 'theme'}
              onClick={() => chooseSource('theme')}
              className={`${BUTTON_CLASS} ${source === 'theme' ? PRESSED_CLASS : ''}`}
            >
              My app theme
            </button>
            <button
              type="button"
              aria-pressed={source === 'mine'}
              onClick={() => chooseSource('mine')}
              className={`${BUTTON_CLASS} ${source === 'mine' ? PRESSED_CLASS : ''}`}
            >
              Custom
            </button>
          </div>

          {resolved.colorsSuppressed &&
            source === 'theme' &&
            choices.ignoreScenarioColors === null && (
              <p className="text-xs text-muted">
                Your accessibility theme is kept, so this scenario&apos;s colors are off. Choose
                &quot;Scenario&apos;s&quot; to use them anyway.
              </p>
            )}

          {choices.colors && (
            <div className="flex flex-wrap gap-4">
              {COLOR_FIELDS.map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`My ${label.toLowerCase()} color`}
                    value={choices.colors![key]}
                    onChange={(event) =>
                      onChange({
                        ...choices,
                        colors: { ...choices.colors!, [key]: event.target.value },
                      })
                    }
                    className="h-8 w-10 cursor-pointer rounded border-2 border-base-middle
                      bg-transparent"
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
          {warnings.length > 0 && (
            <ul role="status" className="list-disc pl-5 text-xs text-accent-end">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          <div>
            <button
              type="button"
              onClick={onReset}
              disabled={!hasOverrides(choices)}
              className={BUTTON_CLASS}
            >
              Reset to creator defaults
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-accent-end">
          {error}
        </p>
      )}
    </section>
  )
}
