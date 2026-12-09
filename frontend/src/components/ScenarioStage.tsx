/**
 * The frame a scenario is played (or previewed) in: its custom colors and background image.
 *
 * Colors are applied as CSS variables on this element alone, so the utilities inside it pick
 * them up while the rest of the app, and the app-wide [data-theme], stay as they were. Leaving
 * the scenario unmounts the frame, which is all it takes to restore the player's own theme.
 */
import type { CSSProperties, ReactNode } from 'react'

import { paletteFor } from '@/lib/scenarios/graphics'
import type { ScenarioColors } from '@/lib/schema/types'

interface ScenarioStageProps {
  colors: ScenarioColors | null
  /** A data URL, or null for no image. */
  backgroundUrl: string | null
  className?: string
  children: ReactNode
}

export function ScenarioStage({
  colors,
  backgroundUrl,
  className = '',
  children,
}: ScenarioStageProps) {
  const style: CSSProperties & Record<string, string> = colors ? { ...paletteFor(colors) } : {}
  if (colors) style.backgroundColor = colors.background
  if (colors) style.color = colors.text

  return (
    <div
      data-testid="scenario-stage"
      data-themed={colors ? 'true' : 'false'}
      style={style}
      className={`relative isolate ${className}`}
    >
      {backgroundUrl && (
        <div
          aria-hidden="true"
          data-testid="scenario-background"
          className="absolute inset-0 -z-10 bg-cover bg-center"
          style={{ backgroundImage: `url("${backgroundUrl}")` }}
        >
          {/* A wash of the scenario's own background keeps notes readable over busy pictures. */}
          <div className="absolute inset-0 bg-base-start/70" />
        </div>
      )}
      {children}
    </div>
  )
}
