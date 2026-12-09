/**
 * User story #53: the game works with a real guitar played through an amplifier into a
 * microphone. Real takes live in src/audio/guitar-takes/ (see docs/guitar-testing.md); a take
 * that hasn't been recorded yet is skipped, not failed.
 */
/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { beatToMs, type PerformedNote, type ScoreResult } from '@/scoring/score'

import {
  GUITAR_ANSWER_KEYS,
  GUITAR_OPEN_STRINGS,
  GUITAR_TAKES,
  OPEN_STRINGS,
  SCENARIO_TAKES,
  type GuitarTake,
} from './guitar-recordings'
import { getInstrumentProfile, GUITAR_PROFILE, isInRange, notesOutOfRange } from './instruments'
import { midiToNoteName } from './analysis'
import { answerKeyFromMidi, type AnswerKey } from './midi'
import {
  evaluateTranscription,
  recordingAnswerKey,
  RECORDING_SAMPLE_RATE,
  renderRecording,
  type RecordingEvaluation,
} from './recordings'
import { transcribe } from './transcribe'
import { decodeWav } from './wav'

// Read from disk when the test runs, not through an import, so a newly added take is never
// hidden by Vitest's module cache.
const takeFile = (id: string, extension = 'wav') =>
  `${import.meta.dirname}/guitar-takes/${id}.${extension}`

const LEAD_IN_SECONDS = 1

const scored = new Map<string, RecordingEvaluation>()

/** Transcribes a take with the guitar settings and scores it against its answer key. */
function scoreTake(id: string, key: AnswerKey): RecordingEvaluation {
  const cached = scored.get(id)
  if (cached) return cached
  const { samples, sampleRate } = decodeWav(readFileSync(takeFile(id)))
  // The run export starts exactly at beat 0, so a note on beat 0 starts at the first sample,
  // or even before it. A second of quiet room noise in front lets the detector hear that
  // note's attack. (Digital silence would not do: see docs/guitar-testing.md, issue G1.)
  const lead = sampleRate * LEAD_IN_SECONDS
  const padded = new Float32Array(lead + samples.length)
  let seed = 53
  for (let i = 0; i < lead; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648
    padded[i] = (seed / 2147483648 - 0.5) * 0.001 // About -70 dBFS.
  }
  padded.set(samples, lead)
  const detected = transcribe(padded, sampleRate, {
    analyzer: GUITAR_PROFILE.analyzer,
    segmenter: GUITAR_PROFILE.segmenter,
  })
  // The game drops notes the instrument can't play before scoring; do the same here.
  const playable = detected.filter((note) => isInRange(note.midiPitch, GUITAR_PROFILE))
  const evaluation = evaluateTranscription(playable, key, LEAD_IN_SECONDS)
  scored.set(id, evaluation)
  return evaluation
}

const recorded = (id: string, extension = 'wav') => existsSync(takeFile(id, extension))
const take = (id: string) => GUITAR_TAKES.find((t) => t.id === id)!
const scoreGuitarTake = (t: GuitarTake) => scoreTake(t.id, recordingAnswerKey(t.answerKey))
const finalScore = (id: string) => scoreGuitarTake(take(id)).score?.finalScore ?? 0
/** A real scenario's answer key: its own "Export MIDI" file, saved next to the take. */
const scenarioKey = (id: string) => answerKeyFromMidi(readFileSync(takeFile(id, 'mid')))

/**
 * The share of answer-key notes the game counted as played: anything but "missed". Uses the
 * game's own matching (a detected note within twice the 120 ms hit window), because a person
 * playing is rarely within the 50 ms the synthetic recordings are held to.
 */
const heardShare = (score: ScoreResult | null) => {
  const results = score?.breakdown.noteResults ?? []
  return results.length ? results.filter((r) => r.verdict !== 'missed').length / results.length : 0
}

describe('guitar profile', () => {
  it('is used when guitar is selected', () => {
    expect(getInstrumentProfile('guitar')).toBe(GUITAR_PROFILE)
  })

  it('covers standard and drop-D tuning up to the 22nd fret', () => {
    const range = (pitch: number) =>
      notesOutOfRange(
        [{ index: 0, midiPitch: pitch, startBeat: 0, durationBeats: 1, velocity: 90 }],
        GUITAR_PROFILE,
      )
    for (const pitch of [38, ...OPEN_STRINGS, 86]) expect(range(pitch)).toEqual([])
    expect(range(37)).toHaveLength(1)
    expect(range(87)).toHaveLength(1)
  })

  it('lists every take with a known answer key', () => {
    expect(new Set(GUITAR_TAKES.map((t) => t.id)).size).toBe(GUITAR_TAKES.length)
    for (const t of GUITAR_TAKES) expect(GUITAR_ANSWER_KEYS).toContain(t.answerKey)
  })
})

describe('guitar answer keys, synthesized', () => {
  it.each(GUITAR_ANSWER_KEYS.map((r) => [r.id, r] as const))(
    '%s transcribes with the guitar settings',
    (_, rec) => {
      const detected = transcribe(renderRecording(rec), RECORDING_SAMPLE_RATE, {
        analyzer: GUITAR_PROFILE.analyzer,
        segmenter: GUITAR_PROFILE.segmenter,
      })
      const { withinSemitone, score } = evaluateTranscription(
        detected,
        recordingAnswerKey(rec),
        rec.leadInSeconds,
      )
      expect(withinSemitone / rec.notes.length).toBeGreaterThanOrEqual(0.95)
      expect(score?.finalScore).toBeGreaterThanOrEqual(95_000)
    },
    10_000,
  )
})

describe('real guitar takes', () => {
  describe.skipIf(!recorded('open-strings'))('open strings', () => {
    const { tempoMap } = recordingAnswerKey(GUITAR_OPEN_STRINGS)

    /** The detected note that starts nearest the expected beat, within a quarter of a second. */
    function heardAt(startBeat: number): PerformedNote | undefined {
      const expectedMs = beatToMs(startBeat, tempoMap)
      const nearby = scoreGuitarTake(take('open-strings')).performed.filter(
        (note) => Math.abs(note.startMs - expectedMs) < 250,
      )
      return nearby.sort(
        (a, b) => Math.abs(a.startMs - expectedMs) - Math.abs(b.startMs - expectedMs),
      )[0]
    }

    it.each(GUITAR_OPEN_STRINGS.notes.map((n) => [midiToNoteName(n.midiPitch), n] as const))(
      'hears the open %s string as the right note',
      (_, note) => {
        const heard = heardAt(note.startBeat)
        expect(heard, 'no note was detected on its beat').toBeDefined()
        expect(Math.round(heard!.midiPitch)).toBe(note.midiPitch)
      },
    )
  })

  for (const t of GUITAR_TAKES.filter((t) => t.playing === 'clean')) {
    it.skipIf(!recorded(t.id))(
      `${t.id}: hears at least 90% of the notes and scores at least 90,000`,
      () => {
        const { score } = scoreGuitarTake(t)
        expect(heardShare(score)).toBeGreaterThanOrEqual(0.9)
        expect(score?.finalScore).toBeGreaterThanOrEqual(90_000)
      },
      20_000,
    )
  }

  it.skipIf(!recorded('riff') || !recorded('riff-off-beat'))(
    'scores the riff played on time above the same riff played off the beat',
    () => {
      expect(finalScore('riff')).toBeGreaterThan(finalScore('riff-off-beat'))
    },
    20_000,
  )

  it.skipIf(!recorded('riff') || !recorded('riff-wrong-notes'))(
    'scores the riff with the right notes above the same riff with wrong notes',
    () => {
      expect(finalScore('riff')).toBeGreaterThan(finalScore('riff-wrong-notes'))
    },
    20_000,
  )

  for (const t of GUITAR_TAKES) {
    it.skipIf(!recorded(t.id) || t.appScore === null)(
      `${t.id}: scoring the saved take matches the score the game showed live, within 5,000`,
      () => {
        expect(Math.abs(finalScore(t.id) - t.appScore!)).toBeLessThanOrEqual(5_000)
      },
      20_000,
    )
  }
})

describe('real scenarios played on guitar', () => {
  for (const t of SCENARIO_TAKES) {
    const ready = recorded(t.id) && recorded(t.id, 'mid')

    it.skipIf(!ready)(
      `${t.id}: hears at least 90% of the notes and scores at least 90,000`,
      () => {
        const { score } = scoreTake(t.id, scenarioKey(t.id))
        expect(heardShare(score)).toBeGreaterThanOrEqual(0.9)
        expect(score?.finalScore).toBeGreaterThanOrEqual(90_000)
      },
      20_000,
    )

    it.skipIf(!ready || t.appScore === null)(
      `${t.id}: scoring the saved take matches the score the game showed live, within 5,000`,
      () => {
        const score = scoreTake(t.id, scenarioKey(t.id)).score?.finalScore ?? 0
        expect(Math.abs(score - t.appScore!)).toBeLessThanOrEqual(5_000)
      },
      20_000,
    )
  }
})
