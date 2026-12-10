/**
 * The "clean up" preview for a messy MIDI recording (user story #90).
 *
 * While it is open the roll shows the cleaned-up chart and the draft itself is untouched, so
 * Revert simply closes it. Keep hands the cleaned chart to the editor, where the usual Save
 * writes it as a new version. The author can hear either version first; playback is local Web
 * Audio, with nothing loaded over the network.
 */
import { useEffect, useRef, useState } from 'react'

import { GRID_CHOICES, MAX_CLEANUP_BPM, MIN_CLEANUP_BPM } from '@/lib/chart/cleanup'
import type { CleanupOptions, CleanupResult } from '@/lib/chart/cleanup'
import { planPlayback, schedulePlayback } from '@/lib/play/playback'
import { buildTimeline } from '@/lib/play/timeline'
import type { NoteChart } from '@/lib/schema/types'

const BUTTON_CLASS =
  'rounded-lg border-2 border-base-middle px-4 py-2 text-sm font-bold text-ink ' +
  'transition-colors hover:border-accent-start hover:bg-accent-base-middle ' +
  'disabled:cursor-not-allowed disabled:text-faint'
const FIELD_CLASS =
  'rounded-lg border-2 border-base-middle bg-base-end px-2 py-1 text-ink ' +
  'focus:border-accent-start focus:outline-none'

/** Breathing room so the first tone is never scheduled in the past. */
const START_DELAY_SECONDS = 0.1

type Version = 'original' | 'cleaned'

interface CleanupPanelProps {
  original: NoteChart
  partId: string
  options: CleanupOptions
  result: CleanupResult
  /** The tempo suggestBpm guessed, if any. */
  suggestedBpm: number | null
  onOptionsChange: (options: CleanupOptions) => void
  onKeep: () => void
  onRevert: () => void
}

export function CleanupPanel({
  original,
  partId,
  options,
  result,
  suggestedBpm,
  onOptionsChange,
  onKeep,
  onRevert,
}: CleanupPanelProps) {
  const [playing, setPlaying] = useState<Version | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The bpm box is edited as text, so clearing it to type a new number doesn't snap back.
  const [bpmText, setBpmText] = useState(String(options.bpm))
  const context = useRef<AudioContext | null>(null)
  const silence = useRef<(() => void) | null>(null)
  const done = useRef<ReturnType<typeof setTimeout> | null>(null)

  function stop() {
    silence.current?.()
    silence.current = null
    if (done.current) clearTimeout(done.current)
    done.current = null
    setPlaying(null)
  }

  useEffect(
    () => () => {
      silence.current?.()
      if (done.current) clearTimeout(done.current)
      void context.current?.close()
    },
    [],
  )

  async function listen(version: Version) {
    stop()
    const chart = version === 'original' ? original : result.chart
    const notes = chart.parts.find((part) => part.partId === partId)?.notes ?? []
    if (notes.length === 0) return
    if (typeof AudioContext === 'undefined') {
      setError('This browser cannot play audio.')
      return
    }
    try {
      context.current ??= new AudioContext()
      await context.current.resume()
      const timeline = buildTimeline({ notes, tempoMap: chart.tempoMap })
      const start = context.current.currentTime + START_DELAY_SECONDS
      silence.current = schedulePlayback(context.current, planPlayback(timeline, start))
      done.current = setTimeout(stop, timeline.endMs + START_DELAY_SECONDS * 1000 + 300)
      setPlaying(version)
      setError(null)
    } catch {
      setError('Playback could not start.')
    }
  }

  function changeBpm(text: string) {
    setBpmText(text)
    const bpm = Number(text)
    if (Number.isFinite(bpm) && bpm >= MIN_CLEANUP_BPM && bpm <= MAX_CLEANUP_BPM) {
      onOptionsChange({ ...options, bpm })
    }
  }

  const shift = Math.round(result.maxShiftBeats * 100) / 100

  return (
    <section
      aria-label="Clean up timing"
      className="flex flex-col gap-3 rounded-xl border-2 border-accent-start bg-base-end px-4 py-3"
    >
      <p role="status" className="text-sm text-ink">
        Clean-up preview: {result.moved} {result.moved === 1 ? 'note' : 'notes'} moved onto the beat
        {result.moved > 0 ? ` (largest nudge ${shift} beat)` : ''}. Dashed outlines show where each
        note was played. Nothing changes until you keep it.
      </p>
      {result.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-faint">
          {result.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 font-bold text-muted">
          Played at (bpm)
          <input
            type="number"
            min={MIN_CLEANUP_BPM}
            max={MAX_CLEANUP_BPM}
            value={bpmText}
            onChange={(event) => changeBpm(event.target.value)}
            className={`${FIELD_CLASS} w-20`}
          />
        </label>
        {suggestedBpm !== null && suggestedBpm !== options.bpm && (
          <button
            type="button"
            onClick={() => changeBpm(String(suggestedBpm))}
            className={BUTTON_CLASS}
          >
            Use detected {suggestedBpm} bpm
          </button>
        )}
        <label className="flex items-center gap-2 font-bold text-muted">
          Grid
          <select
            value={options.gridBeats}
            onChange={(event) =>
              onOptionsChange({ ...options, gridBeats: Number(event.target.value) })
            }
            className={FIELD_CLASS}
          >
            {GRID_CHOICES.map((choice) => (
              <option key={choice.label} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => (playing === 'original' ? stop() : void listen('original'))}
          className={BUTTON_CLASS}
        >
          {playing === 'original' ? 'Stop' : 'Listen: Original'}
        </button>
        <button
          type="button"
          onClick={() => (playing === 'cleaned' ? stop() : void listen('cleaned'))}
          className={BUTTON_CLASS}
        >
          {playing === 'cleaned' ? 'Stop' : 'Listen: Cleaned Up'}
        </button>
        <span aria-hidden="true" className="mx-1 h-8 w-0.5 bg-base-middle" />
        <button
          type="button"
          onClick={() => {
            stop()
            onKeep()
          }}
          className={BUTTON_CLASS}
        >
          Keep Clean-up
        </button>
        <button
          type="button"
          onClick={() => {
            stop()
            onRevert()
          }}
          className={BUTTON_CLASS}
        >
          Revert
        </button>
      </div>
      {error && <p className="text-sm font-bold text-accent-end">{error}</p>}
    </section>
  )
}
