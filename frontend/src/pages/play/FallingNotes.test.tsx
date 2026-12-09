/**
 * User story #150: FallingNotes component and visualization selection in ScenarioPlayer.
 */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openAudioInput, type AudioInput } from '@/audio/input'
import { ScenarioPlayer } from '@/components/ScenarioPlayer'
import { buildTimeline } from '@/lib/play/timeline'
import { DEFAULT_SCORING_RULES } from '@/lib/schema/collections'
import type { ExpectedNote, HitVerdict, TempoMapEntry } from '@/lib/schema/types'
import { FallingNotes } from '@/pages/play/FallingNotes'
import { installFakeAudioContext } from '@/test/audio'

vi.mock('@/audio/input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/audio/input')>()),
  openAudioInput: vi.fn(),
  listAudioInputs: vi.fn(async () => []),
}))

const tempoMap: TempoMapEntry[] = [{ atBeat: 0, bpm: 120, timeSigNum: 4, timeSigDen: 4 }]

function notes(pitches: number[]): ExpectedNote[] {
  return pitches.map((midiPitch, index) => ({
    index,
    midiPitch,
    startBeat: index,
    durationBeats: 1,
    velocity: 100,
  }))
}

beforeEach(() => {
  localStorage.clear()
  installFakeAudioContext()
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('FallingNotes', () => {
  it('renders note boxes and hit line and follows the audio clock', () => {
    const timeline = buildTimeline({ notes: notes([60, 64, 67]), tempoMap })
    render(<FallingNotes timeline={timeline} getPositionMs={() => 500} />)

    expect(screen.getByTestId('falling-notes')).toBeInTheDocument()
    expect(screen.getByTestId('falling-hit-line')).toBeInTheDocument()
    expect(screen.getAllByText('C4').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('E4').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('G4').length).toBeGreaterThanOrEqual(1)
  })

  it('renders scored verdicts in review mode', () => {
    const timeline = buildTimeline({ notes: notes([60, 62]), tempoMap })
    const verdicts = new Map<number, HitVerdict>([
      [0, 'hit'],
      [1, 'missed'],
    ])
    render(<FallingNotes timeline={timeline} verdicts={verdicts} />)

    expect(screen.getByTitle('C4: Hit')).toBeInTheDocument()
    expect(screen.getByTitle('D4: Missed')).toBeInTheDocument()
  })
})

describe('ScenarioPlayer visualization option', () => {
  it('lets the player choose Falling in setup, honors it during play, and populates it next time', async () => {
    vi.mocked(openAudioInput).mockResolvedValue({
      takeNotes: () => [],
      readLevel: () => ({ rmsDb: -Infinity, peakDb: -Infinity, clipped: false }),
      isLive: () => true,
      stop: async () => {},
    } as unknown as AudioInput)

    const onFinish = vi.fn()
    const onVisualizationChange = vi.fn()
    const { unmount } = render(
      <ScenarioPlayer
        expected={notes([60, 64, 67])}
        tempoMap={tempoMap}
        rules={DEFAULT_SCORING_RULES}
        defaultInstrument="piano"
        latencyMs={0}
        onVisualizationChange={onVisualizationChange}
        onFinish={onFinish}
      />,
    )

    const select = screen.getByLabelText('Visualization')
    expect(select).toHaveValue('highway')

    await userEvent.selectOptions(select, 'falling')
    expect(select).toHaveValue('falling')
    expect(onVisualizationChange).toHaveBeenCalledWith('falling')

    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(await screen.findByTestId('falling-notes')).toBeInTheDocument()
    expect(screen.queryByTestId('note-highway')).not.toBeInTheDocument()

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Stop and see results' }))
    })
    expect(onFinish).toHaveBeenCalledWith(expect.objectContaining({ visualization: 'falling' }))

    // Mounting a fresh setup screen restores the saved Falling visualization.
    unmount()
    render(
      <ScenarioPlayer
        expected={notes([60, 64, 67])}
        tempoMap={tempoMap}
        rules={DEFAULT_SCORING_RULES}
        defaultInstrument="piano"
        latencyMs={0}
        onFinish={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Visualization')).toHaveValue('falling')
  })
})
