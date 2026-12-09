/**
 * User stories #31 and #16: the editor's Graphics drawer, its live preview, and the frame
 * that applies a scenario's colors during practice.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ScenarioStage } from '@/components/ScenarioStage'
import { BackgroundError } from '@/lib/scenarios/graphics'
import { GraphicsPanel } from '@/pages/scenario_editor/GraphicsPanel'
import { draftsEqual, emptyDraft } from '@/pages/scenario_editor/draft'
import type { ScenarioDraft } from '@/pages/scenario_editor/draft'

const COMPRESSED = {
  dataUrl: 'data:image/webp;base64,UklGRg==',
  contentType: 'image/webp',
  width: 1920,
  height: 1080,
}

/** Holds the draft the way EditorPanel does, and exposes it for assertions. */
function Harness({
  initial = emptyDraft(),
  compress = vi.fn(async () => COMPRESSED),
  onDraft,
}: {
  initial?: ScenarioDraft
  compress?: (file: File) => Promise<typeof COMPRESSED>
  onDraft?: (draft: ScenarioDraft) => void
}) {
  const [draft, setDraft] = useState(initial)
  return (
    <GraphicsPanel
      draft={draft}
      compress={compress}
      onChange={(next) => {
        setDraft(next)
        onDraft?.(next)
      }}
    />
  )
}

function preview() {
  return within(screen.getByRole('figure', { name: 'Graphics preview' }))
}

describe('GraphicsPanel', () => {
  it('uploads a background that shows in the preview, then removes it', async () => {
    const user = userEvent.setup()
    let latest = emptyDraft()
    render(<Harness onDraft={(draft) => (latest = draft)} />)

    const input = screen.getByLabelText('Background image file')
    await user.upload(input, new File(['x'], 'stage.png', { type: 'image/png' }))

    await waitFor(() => expect(latest.graphics.backgroundId).toMatch(/^[0-9a-f]{32}$/))
    expect(latest.background?.dataUrl).toBe(COMPRESSED.dataUrl)
    expect(preview().getByTestId('scenario-background')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove Image' }))
    expect(latest.graphics.backgroundId).toBe(null)
    expect(preview().queryByTestId('scenario-background')).not.toBeInTheDocument()
  })

  it('shows a rejected upload and leaves the scenario unchanged', async () => {
    const onDraft = vi.fn()
    const compress = vi.fn(async () => {
      throw new BackgroundError('Backgrounds must be a PNG, JPG or WebP image.')
    })
    render(<Harness compress={compress} onDraft={onDraft} />)

    fireEvent.change(screen.getByLabelText('Background image file'), {
      target: { files: [new File(['x'], 'anim.gif', { type: 'image/gif' })] },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(/PNG, JPG or WebP/)
    expect(onDraft).not.toHaveBeenCalled()
  })

  it('applies a preset with a live preview and warns about poor contrast', async () => {
    const user = userEvent.setup()
    let latest = emptyDraft()
    render(<Harness onDraft={(draft) => (latest = draft)} />)

    expect(preview().getByTestId('scenario-stage')).toHaveAttribute('data-themed', 'false')
    await user.click(screen.getByRole('button', { name: 'Midnight preset' }))
    expect(latest.graphics.colors?.background).toBe('#0b1026')
    expect(preview().getByTestId('scenario-stage')).toHaveAttribute('data-themed', 'true')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Text color'), { target: { value: '#0c1127' } })
    expect(latest.graphics.colors?.text).toBe('#0c1127')
    expect(screen.getByRole('status')).toHaveTextContent(/contrast/i)

    await user.click(screen.getByRole('button', { name: "Player's theme" }))
    expect(latest.graphics.colors).toBe(null)
  })

  it('sets the default display mode', async () => {
    const user = userEvent.setup()
    let latest = emptyDraft()
    render(<Harness onDraft={(draft) => (latest = draft)} />)

    await user.click(screen.getByRole('button', { name: 'Sheet music' }))
    expect(latest.graphics.displayMode).toBe('sheet')
    expect(preview().getByText('Sheet music')).toBeInTheDocument()
  })

  it('leaves the draft clean when graphics are set back to how they were saved', async () => {
    const user = userEvent.setup()
    const saved = emptyDraft()
    let latest = saved
    render(<Harness initial={saved} onDraft={(draft) => (latest = draft)} />)

    await user.click(screen.getByRole('button', { name: 'Sheet music' }))
    expect(draftsEqual(latest, saved)).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Key roll' }))
    expect(draftsEqual(latest, saved)).toBe(true)
  })
})

describe('ScenarioStage', () => {
  const colors = { background: '#101010', accent: '#ff8800', text: '#fafafa' }

  it('applies colors as CSS variables on the scenario view only', () => {
    document.documentElement.dataset.theme = 'dark'
    render(
      <ScenarioStage colors={colors} backgroundUrl={null}>
        <p>inside</p>
      </ScenarioStage>,
    )

    const stage = screen.getByTestId('scenario-stage')
    expect(stage.style.getPropertyValue('--color-base-start')).toBe('#101010')
    expect(stage.style.getPropertyValue('--color-accent-start')).toBe('#ff8800')
    expect(document.documentElement.style.getPropertyValue('--color-base-start')).toBe('')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('restores nothing because it changed nothing: unmounting leaves the global theme', () => {
    document.documentElement.dataset.theme = 'neon'
    const { unmount } = render(
      <ScenarioStage colors={colors} backgroundUrl="data:image/png;base64,AA">
        <p>inside</p>
      </ScenarioStage>,
    )
    expect(screen.getByTestId('scenario-background')).toBeInTheDocument()
    unmount()
    expect(document.documentElement.dataset.theme).toBe('neon')
  })

  it('sets no variables without custom colors', () => {
    render(
      <ScenarioStage colors={null} backgroundUrl={null}>
        <p>inside</p>
      </ScenarioStage>,
    )
    expect(screen.getByTestId('scenario-stage').getAttribute('style')).toBe(null)
  })
})
