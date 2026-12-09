/**
 * User story #90: a messy MIDI recording can be cleaned up, moving each note onto the beat.
 *
 * The "messy" takes here are clean charts played back with seeded random timing errors and a
 * steady lag, then written down at the wrong tempo, which is what a recording exported from a
 * DAW left at its default 120 bpm looks like.
 */
import { describe, expect, it } from 'vitest'

import { cleanUpChart, suggestBpm } from '@/lib/chart/cleanup'
import { emptyChart } from '@/lib/schema/collections'
import type { ExpectedNote, NoteChart } from '@/lib/schema/types'

const PART = 'lead'

/** Deterministic PRNG, so every messy take is the same from run to run. */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function chartOf(notes: ExpectedNote[], bpm = 120): NoteChart {
  const base = emptyChart('piano')
  return {
    ...base,
    tempoMap: [{ atBeat: 0, bpm, timeSigNum: 4, timeSigDen: 4 }],
    parts: base.parts.map((part) => ({ ...part, partId: PART, notes })),
  }
}

/** A melody on a sixteenth-note grid: steps of 1/4 to 1 beat, pitches wandering in C4-C5. */
function cleanMelody(count: number, seed = 1): ExpectedNote[] {
  const rand = mulberry32(seed)
  const steps = [0.25, 0.5, 0.5, 1, 0.75]
  const notes: ExpectedNote[] = []
  let beat = 0
  for (let index = 0; index < count; index++) {
    const step = steps[Math.floor(rand() * steps.length)]
    notes.push({
      index,
      midiPitch: 60 + Math.floor(rand() * 13),
      startBeat: beat,
      durationBeats: step,
      velocity: 70 + Math.floor(rand() * 40),
    })
    beat += step
  }
  return notes
}

/**
 * The melody as played at `bpm`, each onset off by up to `jitterMs` either way and all of it
 * `lagMs` late, then stored in beats of `fileBpm`.
 */
function messyTake(
  notes: ExpectedNote[],
  {
    bpm,
    fileBpm = 120,
    jitterMs = 40,
    lagMs = 0,
    seed = 7,
  }: {
    bpm: number
    fileBpm?: number
    jitterMs?: number
    lagMs?: number
    seed?: number
  },
): NoteChart {
  const rand = mulberry32(seed)
  const msPerBeat = 60_000 / bpm
  const toFileBeats = (ms: number) => (ms * fileBpm) / 60_000
  return chartOf(
    notes.map((note) => {
      const startMs = note.startBeat * msPerBeat + lagMs + (rand() * 2 - 1) * jitterMs
      const lengthMs = note.durationBeats * msPerBeat * (0.8 + rand() * 0.3)
      return {
        ...note,
        startBeat: toFileBeats(startMs),
        durationBeats: toFileBeats(lengthMs),
      }
    }),
    fileBpm,
  )
}

function notesOf(chart: NoteChart) {
  return chart.parts[0].notes
}

/** Share of `expected` notes found in `actual` at the same pitch and onset. */
function accuracy(expected: ExpectedNote[], actual: ExpectedNote[]) {
  const found = new Set(actual.map((note) => `${note.midiPitch}@${note.startBeat}`))
  const hits = expected.filter((note) => found.has(`${note.midiPitch}@${note.startBeat}`))
  return hits.length / expected.length
}

describe('cleanUpChart', () => {
  it('leaves a chart that is already on the beat alone', () => {
    const notes = cleanMelody(64)
    const chart = chartOf(notes, 100)
    const result = cleanUpChart(chart, PART, { bpm: 100, gridBeats: 0.25 })

    expect(result.moved).toBe(0)
    expect(result.offsetBeats).toBe(0)
    expect(notesOf(result.chart).map(({ startBeat }) => startBeat)).toEqual(
      notes.map(({ startBeat }) => startBeat),
    )
  })

  it('puts the notes of a slightly sloppy take back on the beat', () => {
    const notes = cleanMelody(200)
    const messy = messyTake(notes, { bpm: 96, jitterMs: 40, lagMs: 60 })
    const result = cleanUpChart(messy, PART, { bpm: 96, gridBeats: 0.25 })

    expect(result.moved).toBeGreaterThan(150)
    expect(accuracy(notes, notesOf(result.chart))).toBeGreaterThanOrEqual(0.95)
    expect(result.chart.tempoMap).toEqual([{ atBeat: 0, bpm: 96, timeSigNum: 4, timeSigDen: 4 }])
  })

  it('stays at or above 95% across several random takes', () => {
    for (const seed of [11, 23, 37, 41, 59]) {
      const notes = cleanMelody(100, seed)
      const messy = messyTake(notes, { bpm: 110, jitterMs: 35, lagMs: 25, seed })
      const result = cleanUpChart(messy, PART, { bpm: 110, gridBeats: 0.25 })
      expect(accuracy(notes, notesOf(result.chart))).toBeGreaterThanOrEqual(0.95)
    }
  })

  it('never nudges a note more than half a grid step', () => {
    const messy = messyTake(cleanMelody(150), { bpm: 120, jitterMs: 70 })
    const result = cleanUpChart(messy, PART, { bpm: 120, gridBeats: 0.5 })

    expect(result.maxShiftBeats).toBeLessThanOrEqual(0.25)
    expect(notesOf(result.chart).length).toBeGreaterThan(140)
  })

  it('keeps every note on the grid with at least one step of length', () => {
    const messy = messyTake(cleanMelody(80), { bpm: 90 })
    const result = cleanUpChart(messy, PART, { bpm: 90, gridBeats: 0.25 })

    for (const note of notesOf(result.chart)) {
      expect((note.startBeat / 0.25) % 1).toBeCloseTo(0, 6)
      expect(note.durationBeats).toBeGreaterThanOrEqual(0.25)
    }
  })

  it("reports where each note was played, in the cleaned chart's beats", () => {
    // Written at 120 bpm but played at 60: every file beat is half a played beat.
    const chart = chartOf(
      [
        { index: 0, midiPitch: 60, startBeat: 0, durationBeats: 1, velocity: 80 },
        { index: 1, midiPitch: 62, startBeat: 2.1, durationBeats: 2, velocity: 80 },
      ],
      120,
    )
    const result = cleanUpChart(chart, PART, { bpm: 60, gridBeats: 0.25 })

    expect(result.offsetBeats).toBe(0)
    expect(result.before.map(({ startBeat, durationBeats }) => [startBeat, durationBeats])).toEqual(
      [
        [0, 0.5],
        [1.05, 1],
      ],
    )
    expect(notesOf(result.chart)[1].startBeat).toBe(1)
  })

  it('merges two notes of one pitch that land on the same spot', () => {
    const chart = chartOf([
      { index: 0, midiPitch: 60, startBeat: 1, durationBeats: 0.5, velocity: 60 },
      { index: 1, midiPitch: 60, startBeat: 1.05, durationBeats: 0.5, velocity: 90 },
      { index: 2, midiPitch: 64, startBeat: 1, durationBeats: 0.5, velocity: 80 },
    ])
    const result = cleanUpChart(chart, PART, { bpm: 120, gridBeats: 0.25 })

    expect(notesOf(result.chart)).toHaveLength(2)
    expect(notesOf(result.chart).find((note) => note.midiPitch === 60)?.velocity).toBe(90)
    expect(result.warnings.some((warning) => warning.includes('merged'))).toBe(true)
  })

  it('is deterministic', () => {
    const messy = messyTake(cleanMelody(120), { bpm: 100, lagMs: 30 })
    const first = cleanUpChart(messy, PART, { bpm: 100, gridBeats: 0.25 })
    const second = cleanUpChart(messy, PART, { bpm: 100, gridBeats: 0.25 })
    expect(second).toEqual(first)
  })

  it('does not change the chart it is given', () => {
    const messy = messyTake(cleanMelody(20), { bpm: 100 })
    const before = structuredClone(messy)
    cleanUpChart(messy, PART, { bpm: 100, gridBeats: 0.25 })
    expect(messy).toEqual(before)
  })

  it('warns when tempo changes are flattened into one tempo', () => {
    const chart: NoteChart = {
      ...chartOf(cleanMelody(8)),
      tempoMap: [
        { atBeat: 0, bpm: 120, timeSigNum: 4, timeSigDen: 4 },
        { atBeat: 2, bpm: 90, timeSigNum: 4, timeSigDen: 4 },
      ],
    }
    const result = cleanUpChart(chart, PART, { bpm: 120, gridBeats: 0.25 })
    expect(result.chart.tempoMap).toHaveLength(1)
    expect(result.warnings.some((warning) => warning.includes('tempo changes'))).toBe(true)
  })

  it('cleans up 1000 notes in well under 5 seconds', () => {
    const messy = messyTake(cleanMelody(1000), { bpm: 120, fileBpm: 120 })
    const started = performance.now()
    cleanUpChart(messy, PART, { bpm: 120, gridBeats: 0.25 })
    expect(performance.now() - started).toBeLessThan(5000)
  })

  it('rejects a tempo or grid that is not positive', () => {
    const chart = chartOf(cleanMelody(4))
    expect(() => cleanUpChart(chart, PART, { bpm: 0, gridBeats: 0.25 })).toThrow(RangeError)
    expect(() => cleanUpChart(chart, PART, { bpm: 120, gridBeats: 0 })).toThrow(RangeError)
  })
})

describe('suggestBpm', () => {
  it('finds the tempo of a steady take written at the wrong tempo', () => {
    const quarters = Array.from({ length: 32 }, (_, index) => ({
      index,
      midiPitch: 60 + (index % 5),
      startBeat: index,
      durationBeats: 1,
      velocity: 80,
    }))
    const messy = messyTake(quarters, { bpm: 92, jitterMs: 15 })
    expect(suggestBpm(messy, PART)).toBeGreaterThanOrEqual(90)
    expect(suggestBpm(messy, PART)).toBeLessThanOrEqual(94)
  })

  it('has no guess for a chart with almost no notes', () => {
    expect(suggestBpm(chartOf(cleanMelody(2)), PART)).toBeNull()
  })
})
