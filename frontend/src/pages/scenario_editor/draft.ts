/**
 * The in-progress scenario the editor holds before anything is persisted.
 *
 * Field defaults mirror newScenario() and emptyChart() in
 * lib/schema/collections, so an untouched draft is exactly the document the
 * save path writes -- the editor never invents its own defaults. A draft read
 * back out of Firestore goes through draftFromDocuments(), which is what makes
 * a save-then-reopen round trip land on the same state.
 */
import type { MusicXmlImport } from '@/lib/import/musicxml'
import { graphicsFrom } from '@/lib/scenarios/graphics'
import { DEFAULT_GRAPHICS, emptyChart } from '@/lib/schema/collections'
import type {
  Instrument,
  NoteChart,
  Scenario,
  ScenarioBackground,
  ScenarioGraphics,
  ScenarioVersion,
  TempoMapEntry,
  Visibility,
} from '@/lib/schema/types'

/** A background image as the editor holds it: what a save would write, or what was loaded. */
export type DraftBackground = Pick<
  ScenarioBackground,
  'id' | 'dataUrl' | 'contentType' | 'width' | 'height'
>

export interface ScenarioDraft {
  title: string
  description: string
  instrument: Instrument
  visibility: Visibility
  /** The author's own grading, 1-10 (user story #32). */
  authorDifficulty: number
  chart: NoteChart
  /** Colors, display mode and which background; versioned with the chart. */
  graphics: ScenarioGraphics
  /**
   * The image graphics.backgroundId names, kept so the editor can show it and a save can write
   * it. Left out of comparisons: the id already says which image it is.
   */
  background: DraftBackground | null
}

/** Matches newUserSettings()'s preferredInstrument until settings are wired up. */
export const DEFAULT_INSTRUMENT: Instrument = 'piano'

/** The part every new chart opens with; multi-part editing is a later story. */
export const DEFAULT_PART_ID = 'lead'

export const INSTRUMENT_LABELS: Record<Instrument, string> = {
  piano: 'Piano',
  guitar: 'Guitar',
  woodwind: 'Woodwind',
  vocals: 'Vocals',
  midi: 'MIDI',
}

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  private: 'Private -- only you',
  unlisted: 'Unlisted -- anyone with the link',
  public: 'Public -- listed for everyone',
}

/** The "new document" state: no title, one empty lead part at 120bpm 4/4. */
export function emptyDraft(instrument: Instrument = DEFAULT_INSTRUMENT): ScenarioDraft {
  return {
    title: '',
    description: '',
    instrument,
    visibility: 'private',
    authorDifficulty: 1,
    chart: emptyChart(instrument),
    graphics: { ...DEFAULT_GRAPHICS },
    background: null,
  }
}

/** Rebuilds the editor state from a saved scenario and the version it points at. */
export function draftFromDocuments(
  scenario: Scenario,
  version: ScenarioVersion | null,
  background: DraftBackground | null = null,
): ScenarioDraft {
  const settings = version?.metadata ?? scenario
  const graphics = graphicsFrom(version?.graphics)
  return {
    title: settings.title,
    description: settings.description,
    instrument: settings.instrument,
    // Not versioned: it is who may see the scenario now, not part of its content.
    visibility: scenario.visibility,
    authorDifficulty: settings.authorDifficulty,
    chart: version?.chart ?? emptyChart(settings.instrument),
    graphics,
    background: background && background.id === graphics.backgroundId ? background : null,
  }
}

/** Sets or clears the background image, keeping graphics.backgroundId in step with it. */
export function withBackground(draft: ScenarioDraft, background: DraftBackground | null) {
  return {
    ...draft,
    background,
    graphics: { ...draft.graphics, backgroundId: background?.id ?? null },
  }
}

/** Fills in what a draft stored before graphics existed is missing. */
export function normalizeDraft(draft: ScenarioDraft): ScenarioDraft {
  return {
    ...draft,
    graphics: graphicsFrom(draft.graphics),
    background: draft.background ?? null,
  }
}

/**
 * Retargets a draft at another instrument. The chart carries the instrument on
 * each part, so switching it has to reach into the chart rather than only the
 * scenario metadata; notes already written are kept.
 */
export function withInstrument(draft: ScenarioDraft, instrument: Instrument): ScenarioDraft {
  return {
    ...draft,
    instrument,
    chart: {
      ...draft.chart,
      parts: draft.chart.parts.map((part) => ({ ...part, instrument })),
    },
  }
}

/**
 * Replaces the draft's chart with an imported score (MusicXML or MIDI). The score's title only
 * fills a blank one, and its instrument wins only when the import could tell
 * what it was, so a file never overwrites what the author already chose.
 */
export function withImportedScore(
  draft: ScenarioDraft,
  imported: Pick<MusicXmlImport, 'title' | 'instrument' | 'chart'>,
): ScenarioDraft {
  return withInstrument(
    {
      ...draft,
      title: draft.title.trim() ? draft.title : (imported.title ?? ''),
      chart: imported.chart,
    },
    imported.instrument ?? draft.instrument,
  )
}

/** Edits the chart's opening tempo and meter, the entry sitting at beat 0. */
export function withOpeningTempo(chart: NoteChart, patch: Partial<TempoMapEntry>): NoteChart {
  return {
    ...chart,
    tempoMap: chart.tempoMap.map((entry, index) => (index === 0 ? { ...entry, ...patch } : entry)),
  }
}

/**
 * Whether two drafts would save as the same scenario. A draft that has been
 * edited and then edited back compares equal, and so does one read back from
 * Firestore, which returns map keys in its own order. Note `index` is left out
 * because it only restates a note's position in the sorted list.
 */
export function draftsEqual(a: ScenarioDraft, b: ScenarioDraft) {
  return canonicalDraft(a) === canonicalDraft(b)
}

/** Equal apart from visibility, so saving them would not need a new version. */
export function draftContentEqual(a: ScenarioDraft, b: ScenarioDraft) {
  return draftsEqual({ ...a, visibility: b.visibility }, b)
}

function canonicalDraft({ background: _background, ...draft }: ScenarioDraft) {
  return JSON.stringify(
    sortedKeys({
      ...draft,
      graphics: graphicsFrom(draft.graphics),
      title: draft.title.trim(),
      chart: {
        ...draft.chart,
        parts: draft.chart.parts.map((part) => ({
          ...part,
          notes: [...part.notes]
            .sort(
              (x, y) =>
                x.startBeat - y.startBeat ||
                x.midiPitch - y.midiPitch ||
                x.durationBeats - y.durationBeats ||
                x.velocity - y.velocity,
            )
            .map(({ index: _index, ...note }) => note),
        })),
      },
    }),
  )
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([key, entry]) => [key, sortedKeys(entry)]),
  )
}

export function noteCount(chart: NoteChart) {
  return chart.parts.reduce((total, part) => total + part.notes.length, 0)
}

/** The opening tempo/meter -- the entry every chart starts with at beat 0. */
export function openingTempo(chart: NoteChart) {
  return chart.tempoMap[0]
}
