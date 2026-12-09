/**
 * Guitar Hero-style falling-notes visualization (Story #150): pitch runs left-to-right across
 * columns and notes fall downward toward a horizontal hit line, driven by the audio clock via
 * requestAnimationFrame outside React.
 *
 * Passing `verdicts` switches the component into a scrollable post-run review showing how
 * each note was scored.
 */
import { useEffect, useMemo, useRef } from 'react'

import { pitchName } from '@/lib/chart/notes'
import {
  fallingStripOffsetY,
  layoutFallingNotes,
  pitchColorClass,
} from '@/lib/play/fallingLayout'
import type { Timeline } from '@/lib/play/timeline'
import { VERDICT_LABEL } from '@/lib/play/verdicts'
import type { HitVerdict } from '@/lib/schema/types'

const VERDICT_CLASS: Record<HitVerdict, string> = {
  hit: 'border-contrast-middle bg-contrast-middle text-inverse-ink',
  early: 'border-contrast-middle bg-contrast-start text-ink',
  late: 'border-contrast-middle bg-contrast-start text-ink',
  wrong_pitch: 'border-accent-middle bg-accent-base-start text-ink',
  missed: 'border-dashed border-faint text-faint',
  extra: 'border-faint text-faint',
}

export interface FallingNotesProps {
  timeline: Timeline
  /** Scenario time now, in ms, or null when nothing is playing. Ignored in review. */
  getPositionMs?: () => number | null
  /** The pitch being played now, as fractional MIDI, or null. */
  getLivePitch?: () => number | null
  /** Verdicts by expected-note index; passing them switches to review. */
  verdicts?: Map<number, HitVerdict>
}

export function FallingNotes({
  timeline,
  getPositionMs,
  getLivePitch,
  verdicts,
}: FallingNotesProps) {
  const strip = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const review = verdicts !== undefined

  const layout = useMemo(() => layoutFallingNotes(timeline), [timeline])

  // Distinct pitches that actually appear in the chart, for lane labels along the hit line.
  const activeColumns = useMemo(() => {
    const seen = new Map<number, number>()
    for (const box of layout.boxes) {
      if (!seen.has(box.note.midiPitch)) {
        seen.set(box.note.midiPitch, box.column)
      }
    }
    return [...seen.entries()].sort((a, b) => a[0] - b[0])
  }, [layout.boxes])

  useEffect(() => {
    if (review) return
    let frame = 0
    const draw = () => {
      const ms = getPositionMs?.() ?? null
      if (strip.current) {
        const offset = fallingStripOffsetY(ms ?? 0, layout.pxPerMs)
        strip.current.style.transform = `translateY(${offset}px)`
      }
      if (marker.current) {
        const pitch = ms === null ? null : (getLivePitch?.() ?? null)
        marker.current.hidden = pitch === null
        if (pitch !== null) {
          const leftPercent = (pitch - layout.minPitch + 0.5) * layout.columnPercent
          marker.current.style.left = `${leftPercent}%`
        }
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [review, getPositionMs, getLivePitch, layout.pxPerMs, layout.minPitch, layout.columnPercent])

  if (review) {
    const paddingTop = 16
    const totalHeight = Math.max(
      layout.stageHeight,
      layout.endMs * layout.pxPerMs + paddingTop * 2 + 24,
    )
    return (
      <div
        data-testid="falling-notes"
        className="relative h-80 w-full overflow-y-auto rounded-xl border-3 border-accent-start bg-base-middle"
      >
        <div className="relative w-full" style={{ height: totalHeight }}>
          {layout.barLines.map((line) => (
            <div
              key={line.ms}
              className="absolute inset-x-0 border-t border-faint opacity-40"
              style={{ top: paddingTop + line.ms * layout.pxPerMs }}
            />
          ))}
          {layout.boxes.map((box) => {
            const verdict = verdicts.get(box.note.index)
            const tone = verdict ? VERDICT_CLASS[verdict] : pitchColorClass(box.note.midiPitch)
            return (
              <div
                key={box.note.index}
                title={
                  verdict
                    ? `${pitchName(box.note.midiPitch)}: ${VERDICT_LABEL[verdict]}`
                    : pitchName(box.note.midiPitch)
                }
                className={`absolute flex items-center justify-center overflow-hidden rounded border text-[10px] font-semibold leading-none ${tone}`}
                style={{
                  left: `${box.xPercent}%`,
                  width: `${box.widthPercent}%`,
                  top: paddingTop + box.startMs * layout.pxPerMs,
                  height: box.height,
                }}
              >
                {pitchName(box.note.midiPitch)}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="falling-notes"
      className="relative w-full overflow-hidden rounded-xl border-3 border-accent-start bg-base-middle"
      style={{ height: layout.stageHeight }}
    >
      {/* Subtle vertical lane guides for active pitches */}
      {activeColumns.map(([midiPitch, column]) => (
        <div
          key={`lane-${midiPitch}`}
          className="pointer-events-none absolute inset-y-0 border-x border-faint/20"
          style={{
            left: `${column * layout.columnPercent}%`,
            width: `${layout.columnPercent}%`,
          }}
        />
      ))}

      {/* Moving strip of falling bar lines and notes */}
      <div ref={strip} className="absolute inset-0 will-change-transform">
        {layout.barLines.map((line) => (
          <div
            key={line.ms}
            className="absolute inset-x-0 border-t border-faint opacity-40"
            style={{ top: line.y }}
          />
        ))}
        {layout.boxes.map((box) => (
          <div
            key={box.note.index}
            className={`absolute flex items-end justify-center overflow-hidden rounded border pb-0.5 text-[10px] font-semibold leading-none ${pitchColorClass(box.note.midiPitch)}`}
            style={{
              left: `${box.xPercent}%`,
              width: `${box.widthPercent}%`,
              top: box.y,
              height: box.height,
            }}
          >
            {pitchName(box.note.midiPitch)}
          </div>
        ))}
      </div>

      {/* Horizontal hit line */}
      <div
        data-testid="falling-hit-line"
        className="pointer-events-none absolute inset-x-0 border-t-2 border-contrast-middle"
        style={{ top: layout.hitLineY }}
      />

      {/* Lane pitch labels beneath the hit line */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center bg-base-middle/80"
        style={{ top: layout.hitLineY + 2 }}
      >
        {activeColumns.map(([midiPitch, column]) => (
          <span
            key={`label-${midiPitch}`}
            className="absolute text-center text-[10px] font-bold text-muted"
            style={{
              left: `${column * layout.columnPercent}%`,
              width: `${layout.columnPercent}%`,
            }}
          >
            {pitchName(midiPitch)}
          </span>
        ))}
      </div>

      {/* Live pitch indicator on the hit line */}
      <div
        ref={marker}
        hidden
        className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-contrast-middle outline-2 outline-ink"
        style={{ top: layout.hitLineY }}
      />
    </div>
  )
}
