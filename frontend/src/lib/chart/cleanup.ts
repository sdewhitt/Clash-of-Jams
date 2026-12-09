/**
 * "Clean up" for a messy MIDI recording (user story #90): finds where the beat falls and moves
 * each note onto the nearest grid line, so a take played slightly ahead or behind reads as the
 * rhythm that was meant.
 *
 * It is deliberately simple. The tempo is one the author confirms (suggestBpm offers a guess),
 * because fitting a grid freely tends to land on double or half the real tempo. With the tempo
 * fixed, the beat's phase is found by trying offsets across one grid step and keeping the one
 * the onsets sit closest to. Every note then snaps to that grid, so no note moves more than half
 * a step beyond the shared offset. Timing is worked out in wall-clock milliseconds, so a file
 * written at the wrong tempo (a DAW's default 120, say) still comes out right.
 *
 * Pure and synchronous: no React, Firestore or network, and the same chart and options always
 * give the same result.
 */
import { EDITOR_LIMITS, isNoteInRange, normalizeNotes } from '@/lib/chart/edits'
import type { ChartLimits } from '@/lib/chart/edits'
import { beatToMs, tempoAt } from '@/lib/chart/notes'
import type { ExpectedNote, NoteChart } from '@/lib/schema/types'

export interface CleanupOptions {
  /** Quarter notes per minute the recording was played at. */
  bpm: number
  /** Grid spacing in beats, e.g. 0.25 for sixteenth notes. */
  gridBeats: number
}

export interface CleanupResult {
  chart: NoteChart
  /** Notes nudged onto the grid, not counting the shift every note shares. */
  moved: number
  /** The largest such nudge, in beats; at most half a grid step. */
  maxShiftBeats: number
  /** The shift every note shares, in beats, so the beat lands on 0. */
  offsetBeats: number
  /**
   * The part's notes where they were played, in the cleaned chart's beats (new tempo, shared
   * shift taken off), so they can be drawn behind the result to show each note's nudge.
   */
  before: ExpectedNote[]
  warnings: string[]
}

export const GRID_CHOICES = [
  { value: 0.5, label: '1/2 beat' },
  { value: 0.25, label: '1/4 beat' },
  { value: 1 / 3, label: '1/3 beat (triplets)' },
  { value: 0.125, label: '1/8 beat' },
] as const

export const DEFAULT_GRID_BEATS = 0.25
export const MIN_CLEANUP_BPM = 30
export const MAX_CLEANUP_BPM = 300

/** Offsets tried across one grid step when looking for the beat. */
const PHASE_STEPS = 48
/** A note this close to its grid line, in beats, counts as already there. */
const ON_GRID_EPSILON = 1e-3
/** Kept to this many decimals, matching recorded notes (see record.ts). */
const BEAT_PRECISION = 1000
/** Onsets closer than this are one chord when guessing the tempo. */
const CHORD_MS = 50
/** Gaps outside this range are ornaments or rests, not a pulse. */
const MIN_GAP_MS = 100
const MAX_GAP_MS = 2000
/** The suggestion is folded into one octave of tempo, so it never offers both 70 and 140. */
const SUGGEST_MIN_BPM = 70
const SUGGEST_MAX_BPM = 140

/**
 * A guess at the tempo the part was played at: the median gap between onsets, taken as a beat
 * and folded into 70-139 bpm. Null when there are too few notes to tell.
 */
export function suggestBpm(chart: NoteChart, partId: string): number | null {
  const onsets = partNotes(chart, partId)
    .map((note) => beatToMs(chart, note.startBeat))
    .sort((a, b) => a - b)

  const clusters: number[] = []
  for (const ms of onsets) {
    if (clusters.length === 0 || ms - clusters[clusters.length - 1] >= CHORD_MS) clusters.push(ms)
  }
  const gaps = clusters
    .slice(1)
    .map((ms, at) => ms - clusters[at])
    .filter((gap) => gap >= MIN_GAP_MS && gap <= MAX_GAP_MS)
    .sort((a, b) => a - b)
  if (gaps.length < 2) return null

  let bpm = 60_000 / gaps[Math.floor(gaps.length / 2)]
  while (bpm < SUGGEST_MIN_BPM) bpm *= 2
  while (bpm >= SUGGEST_MAX_BPM) bpm /= 2
  return Math.round(bpm)
}

export function cleanUpChart(
  chart: NoteChart,
  partId: string,
  { bpm, gridBeats }: CleanupOptions,
  limits: ChartLimits = EDITOR_LIMITS,
): CleanupResult {
  if (!(bpm > 0) || !(gridBeats > 0)) throw new RangeError('Tempo and grid must be positive.')

  const opening = tempoAt(chart, 0)
  const warnings: string[] = []
  if (chart.tempoMap.length > 1) {
    warnings.push(`The tempo changes in this chart are replaced by one tempo of ${bpm} bpm.`)
  }

  // Each note's onset and release in beats of the new tempo, keeping their wall-clock timing.
  const toBeats = (beat: number) => (beatToMs(chart, beat) * bpm) / 60_000
  const notes = partNotes(chart, partId)
  const raw = notes.map((note) => ({
    note,
    start: toBeats(note.startBeat),
    end: toBeats(note.startBeat + note.durationBeats),
  }))

  const offset = bestPhase(
    raw.map(({ start }) => start),
    gridBeats,
  )
  const snap = (beat: number) => Math.round((beat - offset) / gridBeats) * gridBeats

  let moved = 0
  let maxShift = 0
  const snapped: ExpectedNote[] = raw.map(({ note, start, end }) => {
    const startBeat = Math.max(0, snap(start))
    const endBeat = Math.max(startBeat + gridBeats, snap(end))
    const shift = Math.abs(start - offset - startBeat)
    if (shift > ON_GRID_EPSILON) moved++
    maxShift = Math.max(maxShift, shift)
    return {
      ...note,
      startBeat: roundBeat(startBeat),
      durationBeats: roundBeat(endBeat - startBeat),
    }
  })

  const tidy = trimOverlaps(dedupe(snapped))
  const merged = snapped.length - tidy.length
  if (merged > 0) {
    warnings.push(
      `${merged} ${merged === 1 ? 'note landed' : 'notes landed'} on a note of the same pitch ` +
        `and ${merged === 1 ? 'was' : 'were'} merged.`,
    )
  }
  const inRange = tidy.filter((note) => isNoteInRange(note, limits))
  const dropped = tidy.length - inRange.length
  if (dropped > 0) {
    warnings.push(
      `${dropped} ${dropped === 1 ? 'note' : 'notes'} fell outside the editor's range ` +
        `and ${dropped === 1 ? 'was' : 'were'} dropped.`,
    )
  }

  return {
    chart: {
      ...chart,
      tempoMap: [{ ...opening, atBeat: 0, bpm }],
      parts: chart.parts.map((part) =>
        part.partId === partId ? { ...part, notes: normalizeNotes(inRange) } : part,
      ),
    },
    moved,
    maxShiftBeats: roundBeat(maxShift),
    offsetBeats: roundBeat(offset),
    before: raw.map(({ note, start, end }) => ({
      ...note,
      startBeat: roundBeat(start - offset),
      durationBeats: roundBeat(end - start),
    })),
    warnings,
  }
}

/**
 * The offset, within one grid step, that puts the onsets closest to grid lines in total.
 * Offset 0 is tried first and only replaced by a strictly better one, so a chart already on
 * the grid stays where it is.
 */
function bestPhase(starts: readonly number[], gridBeats: number) {
  let best = 0
  let bestCost = Infinity
  for (let step = 0; step < PHASE_STEPS; step++) {
    const phase = (step / PHASE_STEPS) * gridBeats
    let cost = 0
    for (const start of starts) {
      const from = start - phase
      cost += Math.abs(from - Math.round(from / gridBeats) * gridBeats)
    }
    if (cost < bestCost - 1e-9) {
      best = phase
      bestCost = cost
    }
  }
  return best
}

/** Two notes of one pitch snapped to one onset become one: the louder, then the longer. */
function dedupe(notes: readonly ExpectedNote[]) {
  const kept = new Map<string, ExpectedNote>()
  for (const note of notes) {
    const key = `${note.midiPitch}@${note.startBeat}`
    const other = kept.get(key)
    if (
      !other ||
      note.velocity > other.velocity ||
      (note.velocity === other.velocity && note.durationBeats > other.durationBeats)
    ) {
      kept.set(key, note)
    }
  }
  return [...kept.values()]
}

/** A note is cut short where the next note of the same pitch starts, so they don't overlap. */
function trimOverlaps(notes: readonly ExpectedNote[]) {
  const sorted = [...notes].sort((a, b) => a.midiPitch - b.midiPitch || a.startBeat - b.startBeat)
  return sorted.map((note, at) => {
    const next = sorted[at + 1]
    if (next && next.midiPitch === note.midiPitch) {
      const room = roundBeat(next.startBeat - note.startBeat)
      if (note.durationBeats > room) return { ...note, durationBeats: room }
    }
    return note
  })
}

function partNotes(chart: NoteChart, partId: string) {
  return chart.parts.find((part) => part.partId === partId)?.notes ?? []
}

function roundBeat(beat: number) {
  return Math.round(beat * BEAT_PRECISION) / BEAT_PRECISION
}
