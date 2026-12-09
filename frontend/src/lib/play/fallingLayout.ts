/**
 * Pure layout geometry for the Guitar Hero-style falling-notes visualization (Story #150).
 *
 * Pitch runs left-to-right across columns and time runs bottom-to-top on the moving strip so
 * that translating the strip downward by `+currentMs * pxPerMs` causes every note's bottom
 * edge to land on `hitLineY` at its exact `startMs` — honoring tempo changes, chords, rests,
 * and speed multipliers identically to NoteHighway.
 */
import type { Timeline } from '@/lib/play/timeline'
import type { ExpectedNote } from '@/lib/schema/types'

export const DEFAULT_FALLING_PX_PER_MS = 0.18
export const DEFAULT_HIT_LINE_Y = 260
export const DEFAULT_STAGE_WIDTH = 560
export const DEFAULT_STAGE_HEIGHT = 320
export const DEFAULT_PITCH_MARGIN = 2
export const MIN_NOTE_HEIGHT_PX = 4

export interface FallingNoteBox {
  note: ExpectedNote
  startMs: number
  endMs: number
  /** Zero-based pitch column from left to right. */
  column: number
  /** Left edge in pixels within `stageWidth`. */
  x: number
  /** Column width in pixels. */
  width: number
  /** Left edge as a percentage (0-100) of `stageWidth`. */
  xPercent: number
  /** Width as a percentage (0-100) of `stageWidth`. */
  widthPercent: number
  /** Top edge of the note box at scenario time 0, in pixels. */
  y: number
  /** Bottom (landing) edge of the note box at scenario time 0, in pixels. */
  bottomY: number
  /** Height of the note box in pixels, proportional to scaled duration. */
  height: number
}

export interface FallingBarLine {
  ms: number
  y: number
}

export interface FallingLayoutOptions {
  pxPerMs?: number
  hitLineY?: number
  stageWidth?: number
  stageHeight?: number
  pitchMargin?: number
}

export interface FallingLayout {
  boxes: FallingNoteBox[]
  barLines: FallingBarLine[]
  /** Lowest MIDI pitch represented by column 0 (includes lower margin). */
  minPitch: number
  /** Highest MIDI pitch represented by the last column (includes upper margin). */
  maxPitch: number
  columnCount: number
  columnWidth: number
  columnPercent: number
  hitLineY: number
  pxPerMs: number
  stageWidth: number
  stageHeight: number
  endMs: number
}

/**
 * Maps a timeline's notes and measure clicks to screen-space boxes for the falling-notes view.
 */
export function layoutFallingNotes(
  timeline: Timeline,
  options: FallingLayoutOptions = {},
): FallingLayout {
  const pxPerMs = options.pxPerMs ?? DEFAULT_FALLING_PX_PER_MS
  const hitLineY = options.hitLineY ?? DEFAULT_HIT_LINE_Y
  const stageWidth = options.stageWidth ?? DEFAULT_STAGE_WIDTH
  const stageHeight = options.stageHeight ?? DEFAULT_STAGE_HEIGHT
  const pitchMargin = options.pitchMargin ?? DEFAULT_PITCH_MARGIN

  const pitches = timeline.notes.map(({ note }) => note.midiPitch)
  const lowestNote = pitches.length > 0 ? Math.min(...pitches) : 60
  const highestNote = pitches.length > 0 ? Math.max(...pitches) : 72

  const minPitch = lowestNote - pitchMargin
  const maxPitch = highestNote + pitchMargin
  const columnCount = maxPitch - minPitch + 1
  const columnWidth = stageWidth / columnCount
  const columnPercent = 100 / columnCount

  const boxes: FallingNoteBox[] = timeline.notes.map(({ note, startMs, endMs }) => {
    const column = note.midiPitch - minPitch
    const x = column * columnWidth
    const xPercent = column * columnPercent
    const height = Math.max(MIN_NOTE_HEIGHT_PX, (endMs - startMs) * pxPerMs)
    const bottomY = hitLineY - startMs * pxPerMs
    const y = bottomY - height

    return {
      note,
      startMs,
      endMs,
      column,
      x,
      width: columnWidth,
      xPercent,
      widthPercent: columnPercent,
      y,
      bottomY,
      height,
    }
  })

  const barLines: FallingBarLine[] = timeline.clicks
    .filter((click) => click.accent && click.ms >= 0)
    .map((click) => ({
      ms: click.ms,
      y: hitLineY - click.ms * pxPerMs,
    }))

  return {
    boxes,
    barLines,
    minPitch,
    maxPitch,
    columnCount,
    columnWidth,
    columnPercent,
    hitLineY,
    pxPerMs,
    stageWidth,
    stageHeight,
    endMs: timeline.endMs,
  }
}

/** Downward strip translation (px) at scenario time `positionMs`. */
export function fallingStripOffsetY(
  positionMs: number,
  pxPerMs = DEFAULT_FALLING_PX_PER_MS,
): number {
  return positionMs * pxPerMs
}

/** Distinct, readable note colors indexed by pitch class (C..B). */
const PITCH_CLASS_COLORS: readonly string[] = [
  'border-rose-300 bg-rose-500 text-white', // C
  'border-rose-200 bg-rose-700 text-white', // C#
  'border-amber-300 bg-amber-500 text-black', // D
  'border-amber-200 bg-amber-700 text-white', // D#
  'border-emerald-300 bg-emerald-500 text-black', // E
  'border-teal-300 bg-teal-500 text-black', // F
  'border-teal-200 bg-teal-700 text-white', // F#
  'border-sky-300 bg-sky-500 text-black', // G
  'border-sky-200 bg-sky-700 text-white', // G#
  'border-indigo-300 bg-indigo-500 text-white', // A
  'border-violet-200 bg-violet-700 text-white', // A#
  'border-fuchsia-300 bg-fuchsia-500 text-white', // B
]

export function pitchColorClass(midiPitch: number): string {
  const pitchClass = ((Math.round(midiPitch) % 12) + 12) % 12
  return PITCH_CLASS_COLORS[pitchClass]
}
