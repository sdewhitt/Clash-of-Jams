/**
 * User story #150: layout geometry for the falling-notes gameplay visualization.
 */
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_FALLING_PX_PER_MS,
  DEFAULT_HIT_LINE_Y,
  DEFAULT_PITCH_MARGIN,
  DEFAULT_STAGE_WIDTH,
  fallingStripOffsetY,
  layoutFallingNotes,
} from '@/lib/play/fallingLayout'
import { buildTimeline } from '@/lib/play/timeline'
import type { ExpectedNote, TempoMapEntry } from '@/lib/schema/types'

function note(
  index: number,
  midiPitch: number,
  startBeat: number,
  durationBeats = 1,
): ExpectedNote {
  return { index, midiPitch, startBeat, durationBeats, velocity: 90 }
}

const BPM_120: TempoMapEntry[] = [{ atBeat: 0, bpm: 120, timeSigNum: 4, timeSigDen: 4 }]

describe('layoutFallingNotes', () => {
  it('gives one note at a known pitch and beat the expected x, y and height at 1x speed', () => {
    // At 120 BPM, 1 beat = 500 ms. Beat 2 -> startMs = 1000, duration 1 beat -> endMs = 1500.
    const timeline = buildTimeline({
      notes: [note(0, 60, 2, 1)],
      tempoMap: BPM_120,
      speedMultiplier: 1,
    })

    const layout = layoutFallingNotes(timeline, {
      pxPerMs: 0.2,
      hitLineY: 300,
      stageWidth: 500,
      pitchMargin: 2,
    })

    // Single pitch 60 with margin 2 -> columns 58, 59, 60, 61, 62 (5 columns of 100px each).
    expect(layout.columnCount).toBe(5)
    expect(layout.boxes).toHaveLength(1)

    const [box] = layout.boxes
    expect(box.column).toBe(2)
    expect(box.x).toBeCloseTo(200)
    expect(box.width).toBeCloseTo(100)
    // Duration = 500 ms * 0.2 px/ms = 100 px.
    expect(box.height).toBeCloseTo(100)
    // bottomY = 300 - 1000 * 0.2 = 100; top y = bottomY - height = 0.
    expect(box.bottomY).toBeCloseTo(100)
    expect(box.y).toBeCloseTo(0)
    // When the audio clock reaches startMs (1000 ms), the note lands right on hitLineY.
    expect(box.bottomY + fallingStripOffsetY(1000, 0.2)).toBeCloseTo(300)
  })

  it('lands identically timed pitches (chords) at the same time on different pitch columns', () => {
    // C major triad (C4, E4, G4) all starting on beat 1, with different durations.
    const timeline = buildTimeline({
      notes: [note(0, 60, 1, 1), note(1, 64, 1, 2), note(2, 67, 1, 0.5)],
      tempoMap: BPM_120,
      speedMultiplier: 1,
    })

    const layout = layoutFallingNotes(timeline)
    expect(layout.boxes).toHaveLength(3)

    const [c4, e4, g4] = layout.boxes
    // Distinct pitch columns in ascending pitch order.
    expect(c4.column).toBeLessThan(e4.column)
    expect(e4.column).toBeLessThan(g4.column)
    expect(c4.x).toBeLessThan(e4.x)
    expect(e4.x).toBeLessThan(g4.x)

    // All three notes land on the hit line at the exact same bottomY (and exact same startMs).
    expect(c4.bottomY).toBeCloseTo(e4.bottomY)
    expect(e4.bottomY).toBeCloseTo(g4.bottomY)
    expect(c4.bottomY + fallingStripOffsetY(c4.startMs, DEFAULT_FALLING_PX_PER_MS)).toBeCloseTo(
      DEFAULT_HIT_LINE_Y,
    )
  })

  it('moves later notes by the scaled timeline after a tempo change, not by raw beats', () => {
    // Beats 0..4 at 120 BPM (500 ms/beat -> 2000 ms total), then 60 BPM (1000 ms/beat) from beat 4.
    const tempoMap: TempoMapEntry[] = [
      { atBeat: 0, bpm: 120, timeSigNum: 4, timeSigDen: 4 },
      { atBeat: 4, bpm: 60, timeSigNum: 4, timeSigDen: 4 },
    ]
    const timeline = buildTimeline({
      notes: [note(0, 60, 0, 1), note(1, 62, 4, 1), note(2, 64, 6, 1)],
      tempoMap,
      speedMultiplier: 1,
    })

    const pxPerMs = 0.2
    const hitLineY = 300
    const layout = layoutFallingNotes(timeline, { pxPerMs, hitLineY })
    const [atBeat0, atBeat4, atBeat6] = layout.boxes

    // Beat 0 -> 0 ms, duration 500 ms -> height 100 px.
    expect(atBeat0.bottomY).toBeCloseTo(hitLineY)
    expect(atBeat0.height).toBeCloseTo(500 * pxPerMs)

    // Beat 4 -> 2000 ms, duration at 60 BPM is 1000 ms -> height 200 px (twice beat 0's height).
    expect(atBeat4.bottomY).toBeCloseTo(hitLineY - 2000 * pxPerMs)
    expect(atBeat4.height).toBeCloseTo(1000 * pxPerMs)

    // Beat 6 -> 2000 + 2 * 1000 = 4000 ms (NOT 6 * 500 = 3000 ms).
    expect(atBeat6.bottomY).toBeCloseTo(hitLineY - 4000 * pxPerMs)
    expect(atBeat6.bottomY).not.toBeCloseTo(hitLineY - 3000 * pxPerMs)
    expect(atBeat6.height).toBeCloseTo(1000 * pxPerMs)
  })

  it('modifies the time span and length of each box according to the speed coefficient', () => {
    const notes = [note(0, 60, 2, 1)]
    const fullSpeed = layoutFallingNotes(
      buildTimeline({ notes, tempoMap: BPM_120, speedMultiplier: 1 }),
    )
    const halfSpeed = layoutFallingNotes(
      buildTimeline({ notes, tempoMap: BPM_120, speedMultiplier: 0.5 }),
    )
    const doubleSpeed = layoutFallingNotes(
      buildTimeline({ notes, tempoMap: BPM_120, speedMultiplier: 2 }),
    )

    // At 0.5x speed, notes take twice as long -> boxes are twice as tall and twice as far above hit line.
    expect(halfSpeed.boxes[0].height).toBeCloseTo(fullSpeed.boxes[0].height * 2)
    expect(DEFAULT_HIT_LINE_Y - halfSpeed.boxes[0].bottomY).toBeCloseTo(
      (DEFAULT_HIT_LINE_Y - fullSpeed.boxes[0].bottomY) * 2,
    )

    // At 2x speed, notes take half as long -> boxes are half as tall and half as far above hit line.
    expect(doubleSpeed.boxes[0].height).toBeCloseTo(fullSpeed.boxes[0].height / 2)
    expect(DEFAULT_HIT_LINE_Y - doubleSpeed.boxes[0].bottomY).toBeCloseTo(
      (DEFAULT_HIT_LINE_Y - fullSpeed.boxes[0].bottomY) / 2,
    )

    // Pitch column x is unchanged by speed.
    expect(halfSpeed.boxes[0].x).toBeCloseTo(fullSpeed.boxes[0].x)
    expect(doubleSpeed.boxes[0].x).toBeCloseTo(fullSpeed.boxes[0].x)
    expect(fullSpeed.stageWidth).toBe(DEFAULT_STAGE_WIDTH)
    expect(fullSpeed.minPitch).toBe(60 - DEFAULT_PITCH_MARGIN)
  })
})
