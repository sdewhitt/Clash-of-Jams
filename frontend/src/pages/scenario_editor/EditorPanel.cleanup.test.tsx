/**
 * User story #90 through the editor: a messy MIDI recording is cleaned up in a preview, which
 * the author keeps (it becomes part of the draft, saved as the next version) or reverts.
 *
 * The clean-up itself is tested beside lib/chart/cleanup; these check it is wired into the page.
 */
import { Midi } from '@tonejs/midi'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { EditorPanel } from '@/pages/scenario_editor/EditorPanel'
import { renderWithAuth, signedIn } from '@/test/render'

vi.mock('@/lib/scenarios/store', () => ({ loadScenario: vi.fn(), saveScenarioDraft: vi.fn() }))
vi.mock('@/lib/play/settings', () => ({
  loadMidiLatencyMs: vi.fn(async () => 0),
  saveMidiLatencyMs: vi.fn(async () => {}),
}))

/** C4, D4, E4 meant for beats 0, 1 and 2, but played a little late, early and late. */
function messyFile() {
  const midi = new Midi()
  midi.header.tempos.push({ ticks: 0, bpm: 120 })
  midi.header.update()
  const track = midi.addTrack()
  track.name = 'Piano'
  for (const [pitch, ticks] of [
    [60, 0],
    [62, 480 + 24],
    [64, 960 - 19],
  ]) {
    track.addNote({ midi: pitch, ticks, durationTicks: 400, velocity: 0.6 })
  }
  return new File([midi.toArray() as BlobPart], 'take.mid', { type: 'audio/midi' })
}

/** The dashed outlines of where notes were played; decorative, so found by attribute. */
function ghostNotes() {
  return [...document.querySelectorAll('[data-ghost]')]
}

function renderPanel() {
  return renderWithAuth(<EditorPanel scenarioId={null} onSaved={vi.fn()} onStartNew={vi.fn()} />, {
    auth: signedIn(),
  })
}

async function importAndCleanUp() {
  renderPanel()
  await userEvent.upload(screen.getByLabelText('MIDI file'), messyFile())
  await screen.findByText('Imported 3 notes from take.mid.')
  expect(screen.getByTitle('D4 at beat 1.05')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'File' }))
  fireEvent.click(screen.getByRole('button', { name: 'Clean Up Timing' }))
  return screen.getByRole('region', { name: 'Clean up timing' })
}

describe('MIDI clean-up', () => {
  it('is unavailable for an empty scenario', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'File' }))
    expect(screen.getByRole('button', { name: 'Clean Up Timing' })).toBeDisabled()
  })

  it('previews the notes moved onto the beat', async () => {
    const panel = await importAndCleanUp()

    expect(panel).toHaveTextContent('2 notes moved onto the beat')
    expect(screen.getByTitle('D4 at beat 1')).toBeInTheDocument()
    expect(screen.getByTitle('E4 at beat 2')).toBeInTheDocument()
  })

  it('outlines where each note was played behind the preview', async () => {
    await importAndCleanUp()

    const ghosts = ghostNotes()
    expect(ghosts).toHaveLength(3)
    // D4 sits on beat 1 but its outline stays at 1.05, where it was played.
    const ghostLeft = parseFloat((ghosts[1] as HTMLElement).style.left)
    const noteLeft = parseFloat(screen.getByTitle('D4 at beat 1').style.left)
    expect(ghostLeft / noteLeft).toBeCloseTo(1.05, 3)
  })

  it('keeps the cleaned-up notes in the draft', async () => {
    await importAndCleanUp()

    fireEvent.click(screen.getByRole('button', { name: 'Keep Clean-up' }))

    expect(screen.queryByRole('region', { name: 'Clean up timing' })).not.toBeInTheDocument()
    expect(ghostNotes()).toHaveLength(0)
    expect(screen.getByTitle('D4 at beat 1')).toBeInTheDocument()
    expect(screen.queryByTitle('D4 at beat 1.05')).not.toBeInTheDocument()
  })

  it('reverts to the recording as it was', async () => {
    await importAndCleanUp()

    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))

    expect(screen.queryByRole('region', { name: 'Clean up timing' })).not.toBeInTheDocument()
    expect(ghostNotes()).toHaveLength(0)
    expect(screen.getByTitle('D4 at beat 1.05')).toBeInTheDocument()
    expect(screen.queryByTitle('D4 at beat 1')).not.toBeInTheDocument()
  })
})
