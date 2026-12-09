/**
 * User story #25: the "new doc" state a scenario starts from.
 *
 * The editor's defaults have to match the schema factories, otherwise an
 * untouched draft would save as something other than what was shown.
 */
import { describe, expect, it } from 'vitest'

import type { MusicXmlImport } from '@/lib/import/musicxml'
import { emptyChart, newScenario } from '@/lib/schema/collections'
import {
  DEFAULT_INSTRUMENT,
  draftContentEqual,
  draftFromDocuments,
  draftsEqual,
  emptyDraft,
  normalizeDraft,
  noteCount,
  openingTempo,
  withBackground,
  withImportedScore,
  withInstrument,
  withOpeningTempo,
} from '@/pages/scenario_editor/draft'
import type { ScenarioDraft } from '@/pages/scenario_editor/draft'
import type { Scenario, ScenarioVersion } from '@/lib/schema/types'

describe('emptyDraft', () => {
  it('starts with blank metadata and an empty note list', () => {
    const draft = emptyDraft()

    expect(draft.title).toBe('')
    expect(draft.description).toBe('')
    expect(draft.instrument).toBe(DEFAULT_INSTRUMENT)
    expect(draft.visibility).toBe('private')
    expect(draft.authorDifficulty).toBe(1)
    expect(noteCount(draft.chart)).toBe(0)
  })

  it('opens at 120 BPM in 4/4 with a single lead part', () => {
    const draft = emptyDraft()

    expect(openingTempo(draft.chart)).toEqual({
      atBeat: 0,
      bpm: 120,
      timeSigNum: 4,
      timeSigDen: 4,
    })
    expect(draft.chart.parts.map((part) => part.partId)).toEqual(['lead'])
  })

  it('matches the defaults the scenario factory would write', () => {
    const draft = emptyDraft()
    const document = newScenario({
      id: 'x',
      authorUid: 'user-1',
      title: 'x',
      instrument: draft.instrument,
    })

    expect(document.visibility).toBe(draft.visibility)
    expect(document.authorDifficulty).toBe(draft.authorDifficulty)
  })
})

describe('withInstrument', () => {
  it('retargets the chart parts as well as the metadata', () => {
    const after = withInstrument(emptyDraft(), 'guitar')

    expect(after.instrument).toBe('guitar')
    expect(after.chart.parts.map((part) => part.instrument)).toEqual(['guitar'])
  })
})

describe('withImportedScore', () => {
  const imported: MusicXmlImport = {
    title: 'Ode to Joy',
    partName: 'Classical Guitar',
    instrument: 'guitar',
    chart: {
      keySignature: 2,
      tempoMap: [{ atBeat: 0, bpm: 96, timeSigNum: 3, timeSigDen: 4 }],
      parts: [
        {
          partId: 'lead',
          name: 'Classical Guitar',
          instrument: 'piano',
          notes: [{ index: 0, midiPitch: 60, startBeat: 0, durationBeats: 1, velocity: 80 }],
        },
      ],
    },
    warnings: [],
  }

  it('takes the chart, title and instrument from the score', () => {
    const after = withImportedScore(emptyDraft(), imported)

    expect(after.title).toBe('Ode to Joy')
    expect(after.instrument).toBe('guitar')
    expect(after.chart.parts.map((part) => part.instrument)).toEqual(['guitar'])
    expect(after.chart.keySignature).toBe(2)
    expect(openingTempo(after.chart)).toMatchObject({ bpm: 96, timeSigNum: 3 })
    expect(noteCount(after.chart)).toBe(1)
  })

  it('keeps a title the author already typed and the rest of the metadata', () => {
    const before = { ...emptyDraft(), title: 'My Drill', description: 'Slow', authorDifficulty: 4 }
    const after = withImportedScore(before, imported)

    expect(after).toMatchObject({ title: 'My Drill', description: 'Slow', authorDifficulty: 4 })
  })

  it('keeps the chosen instrument when the score does not say what it is for', () => {
    const before = withInstrument(emptyDraft(), 'vocals')
    const after = withImportedScore(before, { ...imported, title: null, instrument: null })

    expect(after.title).toBe('')
    expect(after.instrument).toBe('vocals')
    expect(after.chart.parts.map((part) => part.instrument)).toEqual(['vocals'])
  })
})

describe('withOpeningTempo', () => {
  it('edits the entry at beat zero', () => {
    const chart = withOpeningTempo(emptyChart('piano'), { bpm: 90, timeSigNum: 3 })

    expect(openingTempo(chart)).toMatchObject({ atBeat: 0, bpm: 90, timeSigNum: 3, timeSigDen: 4 })
  })
})

describe('draftFromDocuments', () => {
  const scenario = {
    title: 'Saved',
    description: 'Notes',
    instrument: 'guitar',
    visibility: 'public',
    authorDifficulty: 7,
  } as Scenario

  it('rebuilds the editor state from a scenario and its version', () => {
    const version = { chart: emptyChart('guitar') } as ScenarioVersion

    expect(draftFromDocuments(scenario, version)).toEqual({
      title: 'Saved',
      description: 'Notes',
      instrument: 'guitar',
      visibility: 'public',
      authorDifficulty: 7,
      chart: version.chart,
      // A version saved before graphics existed plays with the defaults.
      graphics: { backgroundId: null, colors: null, displayMode: 'roll' },
      background: null,
    })
  })

  it('carries the version graphics and the matching background image', () => {
    const graphics = {
      backgroundId: 'bg1',
      colors: { background: '#000000', accent: '#ff0000', text: '#ffffff' },
      displayMode: 'sheet' as const,
    }
    const version = { chart: emptyChart('guitar'), graphics } as ScenarioVersion
    const background = {
      id: 'bg1',
      dataUrl: 'data:image/png;base64,AA',
      contentType: 'image/png',
      width: 1,
      height: 1,
    }

    const draft = draftFromDocuments(scenario, version, background)

    expect(draft.graphics).toEqual(graphics)
    expect(draft.background).toEqual(background)
    // An image that is not the one the version names is not shown.
    expect(draftFromDocuments(scenario, version, { ...background, id: 'other' }).background).toBe(
      null,
    )
  })

  it('falls back to an empty chart when no version was ever written', () => {
    const draft = draftFromDocuments(scenario, null)

    expect(noteCount(draft.chart)).toBe(0)
    expect(draft.chart.parts[0].instrument).toBe('guitar')
  })
})

describe('draftsEqual', () => {
  const note = (index: number, startBeat: number) => ({
    index,
    midiPitch: 60,
    startBeat,
    durationBeats: 1,
    velocity: 80,
  })

  function withNotes(notes: ReturnType<typeof note>[]) {
    const draft = emptyDraft()
    const [part] = draft.chart.parts
    return { ...draft, chart: { ...draft.chart, parts: [{ ...part, notes }] } }
  }

  it('treats two untouched drafts as equal', () => {
    expect(draftsEqual(emptyDraft(), emptyDraft())).toBe(true)
  })

  it('ignores whitespace around the title, which a save trims anyway', () => {
    expect(
      draftsEqual({ ...emptyDraft(), title: 'Etude' }, { ...emptyDraft(), title: ' Etude ' }),
    ).toBe(true)
  })

  it('ignores map key order, which Firestore does not preserve', () => {
    const draft = withNotes([note(0, 0)])
    const reordered = JSON.parse(
      JSON.stringify({
        chart: draft.chart,
        authorDifficulty: draft.authorDifficulty,
        visibility: draft.visibility,
        instrument: draft.instrument,
        description: draft.description,
        title: draft.title,
      }),
    ) as typeof draft

    expect(draftsEqual(draft, reordered)).toBe(true)
  })

  it('ignores note order and the index that restates it', () => {
    expect(
      draftsEqual(withNotes([note(0, 0), note(1, 2)]), withNotes([note(0, 2), note(1, 0)])),
    ).toBe(true)
  })

  it.each([
    ['title', { title: 'Other' }],
    ['description', { description: 'Other' }],
    ['instrument', { instrument: 'guitar' as const }],
    ['visibility', { visibility: 'public' as const }],
    ['difficulty', { authorDifficulty: 7 }],
  ])('notices a change to %s', (_field, patch) => {
    expect(draftsEqual(emptyDraft(), { ...emptyDraft(), ...patch })).toBe(false)
  })

  it('notices a changed note and a changed tempo', () => {
    const base = withNotes([note(0, 0)])

    expect(draftsEqual(base, withNotes([note(0, 1)]))).toBe(false)
    expect(draftsEqual(base, { ...base, chart: withOpeningTempo(base.chart, { bpm: 90 }) })).toBe(
      false,
    )
  })
})

describe('graphics in drafts', () => {
  const background = {
    id: 'bg1',
    dataUrl: 'data:image/png;base64,AA',
    contentType: 'image/png',
    width: 1,
    height: 1,
  }

  it('keeps graphics.backgroundId in step with the image', () => {
    const withImage = withBackground(emptyDraft(), background)
    expect(withImage.graphics.backgroundId).toBe('bg1')
    expect(withBackground(withImage, null).graphics.backgroundId).toBe(null)
  })

  it('counts a graphics change as a content change', () => {
    const draft = emptyDraft()
    const themed = { ...draft, graphics: { ...draft.graphics, displayMode: 'sheet' as const } }
    expect(draftsEqual(draft, themed)).toBe(false)
    expect(draftContentEqual(draft, themed)).toBe(false)
  })

  it('compares images by id, not by their data', () => {
    const a = withBackground(emptyDraft(), background)
    const b = { ...a, background: null }
    expect(draftsEqual(a, b)).toBe(true)
  })

  it('fills in graphics for a draft kept before they existed', () => {
    const { graphics: _graphics, background: _background, ...old } = emptyDraft()
    const normalized = normalizeDraft(old as ScenarioDraft)
    expect(normalized.graphics).toEqual({ backgroundId: null, colors: null, displayMode: 'roll' })
    expect(normalized.background).toBe(null)
  })
})
