import { describe, expect, it } from 'vitest'

import {
  guessFromScores,
  LABEL_GROUPS,
  MIN_CONFIDENCE,
  MODEL_CLASSES,
  type FrameScores,
} from './instrument-id'

/** One second of YAMNet output with the given labels; real output also scores "Music" highly. */
function frame(scores: Record<string, number>): FrameScores {
  return Object.entries({ Music: 0.8, ...scores }).map(([categoryName, score]) => ({
    categoryName,
    score,
  }))
}

describe('guessFromScores', () => {
  it('names a clear instrument and says what it heard', () => {
    const guess = guessFromScores([
      frame({ Guitar: 0.05, Piano: 0.005 }),
      frame({ Guitar: 0.03, 'Electric guitar': 0.01 }),
    ])
    expect(guess.outcome).toBe('detected')
    expect(guess.instrument).toBe('guitar')
    expect(guess.reason).toMatch(
      /^Sounds like guitar \(\d+% sure\): I heard “Guitar”\. Next closest: /,
    )
  })

  it('gives the same answer for the same scores', () => {
    const frames = [frame({ Piano: 0.04, Singing: 0.02 }), frame({ Piano: 0.06 })]
    expect(guessFromScores(frames)).toEqual(guessFromScores(structuredClone(frames)))
  })

  it('averages over the clip, so one loud second does not decide it', () => {
    const guess = guessFromScores([
      frame({ Saxophone: 0.3 }),
      frame({ Singing: 0.2 }),
      frame({ Singing: 0.2 }),
      frame({ Singing: 0.2 }),
    ])
    expect(guess.instrument).toBe('vocals')
  })

  it('judges a class by its strongest label, not how many labels it has', () => {
    // 'other' has many weak labels; piano has one strong one.
    const guess = guessFromScores([
      frame({ Piano: 0.06, Drum: 0.02, Cymbal: 0.02, Cello: 0.02, Trumpet: 0.02 }),
    ])
    expect(guess.instrument).toBe('piano')
  })

  it('counts a guitar heard only as a plucked string instrument', () => {
    expect(guessFromScores([frame({ 'Plucked string instrument': 0.05 })]).instrument).toBe(
      'guitar',
    )
  })

  it('reports no instrument when only general music or noise is heard', () => {
    const guess = guessFromScores([frame({ Piano: 0.002 })])
    expect(guess.outcome).toBe('no-sound')
    expect(guess.instrument).toBeNull()
    expect(guess.reason).toMatch(/^Not sure/)
  })

  it('reports an unsupported instrument as not sure', () => {
    const guess = guessFromScores([frame({ 'Drum kit': 0.3, Guitar: 0.02 })])
    expect(guess.outcome).toBe('unsupported')
    expect(guess.instrument).toBeNull()
    expect(guess.reason).toMatch(/I heard “Drum kit”/)
  })

  it('treats talking as not an instrument', () => {
    expect(guessFromScores([frame({ Speech: 0.5, Singing: 0.02 })]).outcome).toBe('unsupported')
  })

  it('reports low confidence as not sure, naming the closest two', () => {
    const guess = guessFromScores([frame({ Piano: 0.03, Guitar: 0.03, Flute: 0.02 })])
    expect(guess.outcome).toBe('unsure')
    expect(guess.confidence).toBeLessThan(MIN_CONFIDENCE)
    expect(guess.reason).toMatch(/^Not sure: closest were piano \(\d+%\) and guitar \(\d+%\)/)
  })

  it('reports nothing heard for an empty clip', () => {
    expect(guessFromScores([]).outcome).toBe('no-sound')
  })

  it('gives probabilities over every class that add up to 1', () => {
    const { probabilities } = guessFromScores([frame({ Piano: 0.05, Singing: 0.03 })])
    expect(Object.keys(probabilities)).toEqual([...MODEL_CLASSES])
    expect(Object.values(probabilities).reduce((s, p) => s + p, 0)).toBeCloseTo(1)
  })

  it('lists the five strongest labels it heard, strongest first', () => {
    const { heard } = guessFromScores([
      frame({ Piano: 0.05, Speech: 0.3, Guitar: 0.02, Drum: 0.01, Harp: 0.005, Flute: 0.001 }),
    ])
    expect(heard.map((h) => h.label)).toEqual(['Music', 'Speech', 'Piano', 'Guitar', 'Drum'])
    expect(heard[1].score).toBe(0.3)
  })

  it('never lists a label under two classes', () => {
    const all = Object.values(LABEL_GROUPS).flat()
    expect(new Set(all).size).toBe(all.length)
  })
})
