/**
 * Guitar answer keys and the real takes recorded against them (user story #53).
 *
 * Each answer key is a short scenario. Download it as MIDI from the Audio Lab, import it into
 * the Scenario Editor as a guitar scenario, play it on a real guitar, and save the run's audio
 * (backing volume 0) to src/audio/guitar-takes/<take id>.wav. The run export starts at beat 0
 * and is corrected for input latency, so a take lines up with its answer key without editing.
 * docs/guitar-testing.md has the full procedure.
 *
 * The answer keys are also synthetic TestRecordings, so the Audio Lab can play and transcribe
 * them before any real take exists.
 */
import type { ExpectedNote } from '@/lib/schema/types'

import type { TestRecording } from './recordings'

function key(args: {
  id: string
  title: string
  description: string
  bpm: number
  pitches: number[]
  beats: number[] | number
  seed: number
}): TestRecording {
  let beat = 0
  const notes: ExpectedNote[] = args.pitches.map((midiPitch, index) => {
    const durationBeats = Array.isArray(args.beats) ? args.beats[index] : args.beats
    const note = { index, midiPitch, startBeat: beat, durationBeats, velocity: 96 }
    beat += durationBeats
    return note
  })
  const leadInSeconds = 1
  return {
    id: args.id,
    title: args.title,
    description: args.description,
    bpm: args.bpm,
    leadInSeconds,
    articulation: 0.9,
    vibratoCents: 0,
    detuneCents: 10,
    noiseDb: -60,
    seed: args.seed,
    seconds: leadInSeconds + (beat * 60) / args.bpm + 1,
    notes,
  }
}

/** Standard tuning, low to high: E2 A2 D3 G3 B3 E4. */
export const OPEN_STRINGS = [40, 45, 50, 55, 59, 64]

export const GUITAR_OPEN_STRINGS = key({
  id: 'guitar-open-strings',
  title: 'Guitar: open strings',
  description: 'Each open string from low E to high E, two beats each at 80 bpm.',
  bpm: 80,
  pitches: OPEN_STRINGS,
  beats: 2,
  seed: 51,
})

export const GUITAR_PENTATONIC = key({
  id: 'guitar-pentatonic',
  title: 'Guitar: A minor pentatonic',
  description: 'Fretted single notes up and down the 5th-position box, quarter notes at 90 bpm.',
  bpm: 90,
  // A2 C3 D3 E3 G3 A3 C4 D4 E4 G4 A4 C5, then back down.
  pitches: [
    45, 48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72, 69, 67, 64, 62, 60, 57, 55, 52, 50, 48, 45,
  ],
  beats: 1,
  seed: 52,
})

// Two 4/4 bars: twelve eighth notes, then two quarter notes.
const RIFF_BAR_PAIR = [40, 40, 43, 40, 45, 40, 47, 48, 40, 40, 43, 40, 45, 40]
const RIFF_RHYTHM = [...Array<number>(12).fill(0.5), 1, 1]

export const GUITAR_RIFF = key({
  id: 'guitar-riff',
  title: 'Guitar: low riff',
  description:
    'A two-bar riff on the low strings, played twice: low E eighths with G, A, B and C between.',
  bpm: 100,
  pitches: [...RIFF_BAR_PAIR, ...RIFF_BAR_PAIR],
  beats: [...RIFF_RHYTHM, ...RIFF_RHYTHM],
  seed: 53,
})

export const GUITAR_HIGH_FRETS = key({
  id: 'guitar-high-frets',
  title: 'Guitar: high frets',
  description: 'The high E string from the 12th fret (E5) to the 22nd (D6), quarters at 80 bpm.',
  bpm: 80,
  pitches: [76, 79, 81, 83, 84, 86, 84, 83, 81, 79, 76],
  beats: 1,
  seed: 54,
})

export const GUITAR_ANSWER_KEYS: TestRecording[] = [
  GUITAR_OPEN_STRINGS,
  GUITAR_PENTATONIC,
  GUITAR_RIFF,
  GUITAR_HIGH_FRETS,
]

export interface GuitarTake {
  /** The file name, without .wav, in src/audio/guitar-takes/. */
  id: string
  answerKey: TestRecording
  /** How the take was meant to be played. */
  playing: 'clean' | 'off-beat' | 'wrong-notes'
  instructions: string
  /**
   * The final score the game showed when this take was played live, or null until recorded.
   * Lets the test check that live scoring matches scoring the saved audio.
   */
  appScore: number | null
}

export const GUITAR_TAKES: GuitarTake[] = [
  {
    id: 'open-strings',
    answerKey: GUITAR_OPEN_STRINGS,
    playing: 'clean',
    instructions: 'Pick each open string once, on the beat, and let it ring for two beats.',
    appScore: null,
  },
  {
    id: 'pentatonic',
    answerKey: GUITAR_PENTATONIC,
    playing: 'clean',
    instructions: 'Play the scale in time, one note per beat, muting each note as the next starts.',
    appScore: null,
  },
  {
    id: 'riff',
    answerKey: GUITAR_RIFF,
    playing: 'clean',
    instructions: 'Play the riff in time, as written.',
    appScore: null,
  },
  {
    id: 'riff-off-beat',
    answerKey: GUITAR_RIFF,
    playing: 'off-beat',
    instructions:
      'Play the right notes, but come in about half a beat late and drift ahead and behind the beat.',
    appScore: null,
  },
  {
    id: 'riff-wrong-notes',
    answerKey: GUITAR_RIFF,
    playing: 'wrong-notes',
    instructions:
      'Play in time, but play the riff on the A string instead (every note five semitones higher).',
    appScore: null,
  },
  {
    id: 'high-frets',
    answerKey: GUITAR_HIGH_FRETS,
    playing: 'clean',
    instructions: 'Play the notes on the high E string, in time, one per beat.',
    appScore: null,
  },
]

/**
 * Takes of ordinary scenarios. The answer key is the scenario's own MIDI file, from
 * "Export MIDI" in the Scenario Editor, saved as guitar-takes/<id>.mid next to <id>.wav.
 */
export interface ScenarioTake {
  id: string
  /** The scenario's title in the game. */
  scenario: string
  /** The final score the game showed when this take was played live, or null until recorded. */
  appScore: number | null
}

export const SCENARIO_TAKES: ScenarioTake[] = [
  { id: 'your-tab-scale', scenario: 'Your Tab Scale', appScore: 95_222 },
]
