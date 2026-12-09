/**
 * The editor's Graphics drawer (user stories #31 and #16): the creator's background image,
 * colors and the display players see first, with a live preview of the result.
 *
 * It edits the draft like every other drawer, so graphics are saved, versioned and recovered
 * along with the notes. Nothing is uploaded until the scenario is saved.
 */
import { useRef, useState } from 'react'

import { ScenarioStage } from '@/components/ScenarioStage'
import {
  BACKGROUND_ACCEPT,
  COLOR_PRESETS,
  DEFAULT_CUSTOM_COLORS,
  DISPLAY_MODE_LABELS,
  contrastWarnings,
  prepareBackground,
} from '@/lib/scenarios/graphics'
import type { DisplayMode, ScenarioColors } from '@/lib/schema/types'
import { withBackground } from '@/pages/scenario_editor/draft'
import type { DraftBackground, ScenarioDraft } from '@/pages/scenario_editor/draft'

const BUTTON_CLASS =
  'rounded-lg border-2 border-base-middle px-4 py-2 text-sm font-bold text-ink ' +
  'transition-colors hover:border-accent-start hover:bg-accent-base-middle ' +
  'disabled:cursor-not-allowed disabled:text-faint disabled:hover:border-base-middle ' +
  'disabled:hover:bg-transparent'

const LABEL_CLASS = 'mb-1 block text-sm font-bold text-muted'

const COLOR_FIELDS: { key: keyof ScenarioColors; label: string }[] = [
  { key: 'background', label: 'Background' },
  { key: 'accent', label: 'Notes & accent' },
  { key: 'text', label: 'Text' },
]

interface GraphicsPanelProps {
  draft: ScenarioDraft
  onChange: (draft: ScenarioDraft) => void
  /** Swappable in tests, where there is no canvas to compress with. */
  compress?: (file: File) => Promise<Omit<DraftBackground, 'id'>>
}

export function GraphicsPanel({ draft, onChange, compress }: GraphicsPanelProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { graphics } = draft
  const colors = graphics.colors
  const warnings = colors ? contrastWarnings(colors) : []

  async function handleFile(file: File) {
    setBusy(true)
    setError(null)
    try {
      onChange(withBackground(draft, await prepareBackground(file, compress)))
    } catch (caught: unknown) {
      // The draft is untouched, so the scenario keeps whatever background it had.
      setError(caught instanceof Error ? caught.message : 'That image could not be used.')
    } finally {
      setBusy(false)
    }
  }

  function setColors(next: ScenarioColors | null) {
    onChange({ ...draft, graphics: { ...graphics, colors: next } })
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex flex-col gap-5">
        <section aria-labelledby="graphics-background-heading">
          <h3 id="graphics-background-heading" className={LABEL_CLASS}>
            Background image
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={busy}
              className={BUTTON_CLASS}
            >
              {busy ? 'Processing...' : graphics.backgroundId ? 'Replace Image' : 'Upload Image'}
            </button>
            {graphics.backgroundId && (
              <button
                type="button"
                onClick={() => onChange(withBackground(draft, null))}
                disabled={busy}
                className={BUTTON_CLASS}
              >
                Remove Image
              </button>
            )}
            <span className="text-xs text-faint">PNG, JPG or WebP, up to 10 MB.</span>
          </div>
          {graphics.backgroundId && !draft.background && (
            <p className="mt-1 text-xs text-faint">The saved image could not be loaded.</p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm font-bold text-accent-end">
              {error}
            </p>
          )}
          <input
            ref={fileInput}
            type="file"
            accept={BACKGROUND_ACCEPT}
            aria-label="Background image file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void handleFile(file)
            }}
          />
        </section>

        <section aria-labelledby="graphics-colors-heading">
          <h3 id="graphics-colors-heading" className={LABEL_CLASS}>
            Colors
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={colors === null}
              onClick={() => setColors(null)}
              className={`${BUTTON_CLASS} ${colors === null ? 'border-accent-start bg-accent-base-middle' : ''}`}
            >
              Player&apos;s theme
            </button>
            {COLOR_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                aria-label={`${preset.name} preset`}
                onClick={() => setColors({ ...preset.colors })}
                className={`${BUTTON_CLASS} flex items-center gap-2`}
              >
                <Swatches colors={preset.colors} />
                {preset.name}
              </button>
            ))}
            {colors === null && (
              <button
                type="button"
                onClick={() => setColors({ ...DEFAULT_CUSTOM_COLORS })}
                className={BUTTON_CLASS}
              >
                Custom
              </button>
            )}
          </div>

          {colors && (
            <div className="mt-3 flex flex-wrap gap-4">
              {COLOR_FIELDS.map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="color"
                    aria-label={`${label} color`}
                    value={colors[key]}
                    onChange={(event) => setColors({ ...colors, [key]: event.target.value })}
                    className="h-9 w-12 cursor-pointer rounded border-2 border-base-middle
                      bg-transparent"
                  />
                  {label}
                </label>
              ))}
            </div>
          )}

          {warnings.length > 0 && (
            <ul role="status" className="mt-2 list-disc pl-5 text-sm text-accent-end">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-faint">
            Players using a colorblind or high-contrast theme keep their own colors unless they
            choose yours.
          </p>
        </section>

        <section aria-labelledby="graphics-display-heading">
          <h3 id="graphics-display-heading" className={LABEL_CLASS}>
            Players see first
          </h3>
          <div role="group" aria-label="Default display" className="flex gap-2">
            {(Object.keys(DISPLAY_MODE_LABELS) as DisplayMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={graphics.displayMode === mode}
                onClick={() => onChange({ ...draft, graphics: { ...graphics, displayMode: mode } })}
                className={`${BUTTON_CLASS} ${graphics.displayMode === mode ? 'border-accent-start bg-accent-base-middle' : ''}`}
              >
                {DISPLAY_MODE_LABELS[mode]}
              </button>
            ))}
          </div>
        </section>
      </div>

      <GraphicsPreview
        colors={colors}
        backgroundUrl={draft.background?.dataUrl ?? null}
        displayMode={graphics.displayMode}
        title={draft.title}
      />
    </div>
  )
}

function Swatches({ colors }: { colors: ScenarioColors }) {
  return (
    <span aria-hidden="true" className="flex overflow-hidden rounded border border-base-middle">
      {[colors.background, colors.accent, colors.text].map((color, index) => (
        <span key={index} className="h-4 w-3" style={{ backgroundColor: color }} />
      ))}
    </span>
  )
}

/** A miniature of the practice view, redrawn on every change. */
export function GraphicsPreview({
  colors,
  backgroundUrl,
  displayMode,
  title,
}: {
  colors: ScenarioColors | null
  backgroundUrl: string | null
  displayMode: DisplayMode
  title: string
}) {
  return (
    <figure aria-label="Graphics preview" className="flex flex-col gap-2">
      <ScenarioStage
        colors={colors}
        backgroundUrl={backgroundUrl}
        className="overflow-hidden rounded-xl border-2 border-base-middle bg-base-start p-4"
      >
        <p className="truncate text-lg font-bold text-ink">{title.trim() || 'Untitled Scenario'}</p>
        <p className="mb-3 text-xs text-muted">{DISPLAY_MODE_LABELS[displayMode]}</p>
        {displayMode === 'roll' ? (
          <div className="relative h-24 rounded-lg border-2 border-accent-start bg-base-end/60">
            {[0, 1, 2, 3, 4].map((at) => (
              <span
                key={at}
                className="absolute h-3 rounded bg-accent-start"
                style={{ left: `${8 + at * 18}%`, top: `${15 + ((at * 37) % 60)}%`, width: '14%' }}
              />
            ))}
            <span className="absolute inset-y-0 left-1/3 w-0.5 bg-ink" />
          </div>
        ) : (
          <div className="relative h-24 rounded-lg border-2 border-accent-start bg-base-end/60 px-2">
            {[0, 1, 2, 3, 4].map((line) => (
              <span
                key={line}
                className="absolute inset-x-2 h-px bg-ink"
                style={{ top: `${25 + line * 12}%` }}
              />
            ))}
            {[0, 1, 2, 3].map((at) => (
              <span
                key={at}
                className="absolute h-3 w-4 -rotate-12 rounded-full bg-accent-start"
                style={{ left: `${15 + at * 20}%`, top: `${30 + ((at * 23) % 40)}%` }}
              />
            ))}
          </div>
        )}
        <p className="mt-3 text-sm text-ink">
          Live score <span className="font-bold">87</span>
        </p>
      </ScenarioStage>
      <figcaption className="text-xs text-faint">Preview of what players see.</figcaption>
    </figure>
  )
}
