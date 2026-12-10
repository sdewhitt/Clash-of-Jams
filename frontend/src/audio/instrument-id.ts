/**
 * Instrument identification (user story #89): turns Google YAMNet's scores for a short clip
 * into the instrument the app should switch to, or "not sure".
 *
 * YAMNet (run in the browser by detect-instrument.ts) scores each second of audio against 521
 * sound labels, including specific instruments and singing. On real music most of its weight
 * goes to the general label "Music"; the instrument labels score low but still pick out the
 * instrument. So we average each label over the clip, take each class's strongest label, and
 * compare the classes with each other.
 *
 * Pure and deterministic: the same scores always give the same answer. Kept apart from
 * MediaPipe so it can be tested without it.
 *
 * Settings were tuned on the player's laptop-mic recordings of songs played from a phone
 * (10 of 12 four-second clips right, none wrong) and a sample of 215 IRMAS song excerpts
 * (69% of supported instruments named, 3% named wrongly, 89% of unsupported ones "not sure").
 */

/** Instruments the classifier can name. 'midi' is never detected: MIDI input is not checked. */
export const DETECTABLE_INSTRUMENTS = ['piano', 'guitar', 'woodwind', 'vocals'] as const
export type DetectableInstrument = (typeof DETECTABLE_INSTRUMENTS)[number]

/** The detectable instruments, plus everything else we don't support. */
export const MODEL_CLASSES = [...DETECTABLE_INSTRUMENTS, 'other'] as const
export type ModelClass = (typeof MODEL_CLASSES)[number]

export type DetectionOutcome =
  /** A supported instrument, confidently. */
  | 'detected'
  /** No instrument was heard (silence, room noise). */
  | 'no-sound'
  /** Most like an instrument we don't support. */
  | 'unsupported'
  /** Between instruments; not confident enough to pick one. */
  | 'unsure'

export interface InstrumentGuess {
  outcome: DetectionOutcome
  /** Set only when outcome is 'detected'. */
  instrument: DetectableInstrument | null
  /** The top class's share of the evidence, 0-1; 0 when nothing was heard. */
  confidence: number
  probabilities: Record<ModelClass, number>
  /** One or two sentences for the player. */
  reason: string
  /** YAMNet's five strongest labels over the clip, any label, for diagnostics. */
  heard: { label: string; score: number }[]
}

/** YAMNet (AudioSet) labels for each class. Unlisted labels, like "Music", count for nothing. */
export const LABEL_GROUPS: Record<ModelClass, string[]> = {
  piano: ['Piano', 'Electric piano'],
  guitar: [
    'Guitar',
    'Electric guitar',
    'Acoustic guitar',
    'Steel guitar, slide guitar',
    'Tapping (guitar technique)',
    'Strum',
    // YAMNet often hears a guitar in a mix only as this.
    'Plucked string instrument',
  ],
  woodwind: ['Wind instrument, woodwind instrument', 'Flute', 'Saxophone', 'Clarinet'],
  vocals: [
    'Singing',
    'Child singing',
    'Choir',
    'A capella',
    'Vocal music',
    'Humming',
    'Yodeling',
    'Rapping',
  ],
  other: [
    // Instruments we don't support yet
    'Drum kit',
    'Drum',
    'Snare drum',
    'Bass drum',
    'Drum roll',
    'Drum machine',
    'Cymbal',
    'Hi-hat',
    'Percussion',
    'Timpani',
    'Tabla',
    'Violin, fiddle',
    'Cello',
    'Double bass',
    'Bowed string instrument',
    'String section',
    'Harp',
    'Trumpet',
    'Trombone',
    'French horn',
    'Brass instrument',
    'Organ',
    'Electronic organ',
    'Hammond organ',
    'Synthesizer',
    'Bass guitar',
    'Banjo',
    'Mandolin',
    'Ukulele',
    'Sitar',
    'Accordion',
    'Harmonica',
    'Bagpipes',
    'Marimba, xylophone',
    'Glockenspiel',
    'Vibraphone',
    // Not music at all
    'Speech',
  ],
}

/** Below this share of the classes' combined evidence, the answer is "not sure". */
export const MIN_CONFIDENCE = 0.5
/** If no grouped label averages at least this score over the clip, no instrument was heard. */
export const MIN_EVIDENCE = 0.01

const LABELS: Record<ModelClass, string> = {
  piano: 'piano',
  guitar: 'guitar',
  woodwind: 'a woodwind',
  vocals: 'vocals',
  other: 'an instrument we don’t support yet',
}

/** One second of YAMNet output: every label's score. */
export type FrameScores = { categoryName: string; score: number }[]

/** Averages YAMNet's per-second scores over a clip and turns them into an answer. */
export function guessFromScores(frames: FrameScores[]): InstrumentGuess {
  const mean = new Map<string, number>()
  for (const frame of frames) {
    for (const { categoryName, score } of frame) {
      mean.set(categoryName, (mean.get(categoryName) ?? 0) + score / frames.length)
    }
  }

  // A class's evidence is its strongest label, so classes with many labels don't win by count.
  const best = MODEL_CLASSES.map((cls) => {
    let label = LABEL_GROUPS[cls][0]
    let score = 0
    for (const name of LABEL_GROUPS[cls]) {
      const s = mean.get(name) ?? 0
      if (s > score) [label, score] = [name, s]
    }
    return { cls, label, score }
  })
  const total = best.reduce((s, b) => s + b.score, 0)
  const share = (score: number) => (total > 0 ? score / total : 0)
  const probabilities = Object.fromEntries(best.map((b) => [b.cls, share(b.score)])) as Record<
    ModelClass,
    number
  >

  const heard = [...mean]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 5)
    .map(([label, score]) => ({ label, score: Math.round(score * 1000) / 1000 }))

  const [top, runnerUp] = [...best].sort(
    (a, b) => b.score - a.score || MODEL_CLASSES.indexOf(a.cls) - MODEL_CLASSES.indexOf(b.cls),
  )
  const confidence = share(top.score)
  const percent = (p: number) => `${Math.round(p * 100)}%`

  if (top.score < MIN_EVIDENCE) {
    return {
      outcome: 'no-sound',
      instrument: null,
      confidence: 0,
      probabilities,
      heard,
      reason:
        'Not sure: I didn’t hear a musical instrument. Play a few notes close to the microphone.',
    }
  }
  if (top.cls === 'other') {
    return {
      outcome: 'unsupported',
      instrument: null,
      confidence,
      probabilities,
      heard,
      reason:
        `Not sure: this sounds most like ${LABELS.other} (I heard “${top.label}”). ` +
        `Pick your instrument below.`,
    }
  }
  if (confidence < MIN_CONFIDENCE) {
    return {
      outcome: 'unsure',
      instrument: null,
      confidence,
      probabilities,
      heard,
      reason:
        `Not sure: closest were ${LABELS[top.cls]} (${percent(confidence)}) and ` +
        `${LABELS[runnerUp.cls]} (${percent(share(runnerUp.score))}). Pick your instrument below.`,
    }
  }
  return {
    outcome: 'detected',
    instrument: top.cls,
    confidence,
    probabilities,
    heard,
    reason:
      `Sounds like ${LABELS[top.cls]} (${percent(confidence)} sure): I heard “${top.label}”. ` +
      `Next closest: ${LABELS[runnerUp.cls]} (${percent(share(runnerUp.score))}).`,
  }
}
