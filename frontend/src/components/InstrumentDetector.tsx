/**
 * "Detect my instrument" on the setup screen (user story #89): listens for a few seconds of the
 * player, then picks their instrument, which switches the audio settings to match.
 *
 * Runs only before a run starts, on its own short-lived microphone input. The classifier
 * (YAMNet) is downloaded from our own build on the first click and cached by the browser; it
 * never calls an API or Firestore.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { ClipRecorder, DETECT_SECONDS, nothingHeardMessage } from '@/audio/clip-recorder'
import { findDevice, type AudioInputChoice } from '@/audio/devices'
import { listAudioInputs, openAudioInput, type AudioInput } from '@/audio/input'
import type { DetectableInstrument } from '@/audio/instrument-id'
import { describeInputError } from '@/audio/useLiveAudioInput'
import { encodeWav } from '@/audio/wav'
import { LevelMeter } from '@/components/LevelMeter'
import { downloadBytes } from '@/lib/download'

/** Give up if the player hasn't made a sound this long after pressing the button. */
const WAIT_FOR_SOUND_MS = 10000

/** A short, readable reason for the player, so a failure can be reported precisely. */
function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 120 ? `${text.slice(0, 117)}…` : text
}

type Phase = 'idle' | 'waiting' | 'recording' | 'thinking'

/**
 * Development builds only: after each detection, show what the browser did to the microphone
 * signal and what YAMNet heard, and offer the clip as a WAV, so browser differences (Safari's
 * voice processing, say) can be diagnosed. Never shown in production.
 */
const DIAGNOSTICS = import.meta.env.DEV

interface Diagnostics {
  text: string
  clip: Float32Array
  sampleRate: number
}

function describeCapture(settings: MediaTrackSettings, contextRate: number, clip: Float32Array) {
  let peak = 0
  let squares = 0
  for (const s of clip) {
    peak = Math.max(peak, Math.abs(s))
    squares += s * s
  }
  const db = (v: number) => (v > 0 ? `${Math.round(20 * Math.log10(v))} dB` : 'silent')
  const flag = (v: boolean | string | undefined) =>
    v === undefined ? '?' : typeof v === 'string' ? v : v ? 'ON' : 'off'
  return (
    `echo cancellation ${flag(settings.echoCancellation)}, noise suppression ` +
    `${flag(settings.noiseSuppression)}, auto gain ${flag(settings.autoGainControl)}, ` +
    `mic ${settings.sampleRate ?? '?'} Hz, context ${contextRate} Hz, ` +
    `peak ${db(peak)}, average ${db(Math.sqrt(squares / Math.max(1, clip.length)))}`
  )
}

function browserName(): string {
  const agent = navigator.userAgent
  if (/Edg\//.test(agent)) return 'edge'
  if (/Chrome\//.test(agent)) return 'chrome'
  if (/Firefox\//.test(agent)) return 'firefox'
  if (/Safari\//.test(agent)) return 'safari'
  return 'browser'
}

interface InstrumentDetectorProps {
  inputChoice: AudioInputChoice
  onDetected: (instrument: DetectableInstrument) => void
  /** Told when listening starts and stops, so the player can't start a run meanwhile. */
  onListeningChange?: (listening: boolean) => void
}

export function InstrumentDetector({
  inputChoice,
  onDetected,
  onListeningChange,
}: InstrumentDetectorProps) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null)
  const input = useRef<AudioInput | null>(null)
  const context = useRef<AudioContext | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const alive = useRef(true)
  const listening = useRef(false)
  const listeningChanged = useRef(onListeningChange)
  useEffect(() => {
    listeningChanged.current = onListeningChange
  })

  // Shown while listening, so the player can see whether the microphone hears them at all.
  const getLevel = useCallback(() => input.current?.readLevel() ?? null, [])

  function setListening(on: boolean) {
    listening.current = on
    listeningChanged.current?.(on)
  }

  function stopListening() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const open = input.current
    const ownContext = context.current
    input.current = null
    context.current = null
    void (async () => {
      await open?.stop()
      await ownContext?.close().catch(() => {})
    })()
  }

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      stopListening()
      // Unmounted mid-listen (e.g. the player switched to MIDI): let the parent start runs again.
      if (listening.current) setListening(false)
    }
  }, [])

  function finish(text: string, isFailure: boolean) {
    stopListening()
    if (!alive.current) return
    setPhase('idle')
    setMessage(text)
    setFailed(isFailure)
    setListening(false)
  }

  async function listen() {
    setMessage(null)
    setFailed(false)
    setDiagnostics(null)
    setPhase('waiting')
    setListening(true)
    // Start downloading the detector now (first time only), while the player plays.
    const detector = import('@/audio/detect-instrument')
    detector.then((module) => module.loadClassifier()).catch(() => {})

    // Created here, inside the click, so browsers that only allow audio started by a gesture
    // (Safari especially) don't leave it suspended while we wait for microphone permission.
    const audioContext = new AudioContext({ latencyHint: 'interactive' })
    context.current = audioContext
    void audioContext.resume()

    let recorder: ClipRecorder | null = null
    // Settles true once the clip is full, false if listening ended any other way.
    let settle: (full: boolean) => void = () => {}
    const outcome = new Promise<boolean>((resolve) => (settle = resolve))
    try {
      const deviceId = findDevice(await listAudioInputs().catch(() => []), inputChoice)
      input.current = await openAudioInput({
        context: audioContext,
        deviceId: deviceId ?? undefined,
        channel: deviceId !== null ? (inputChoice.channel ?? undefined) : undefined,
        onSamples: (block) => {
          if (!recorder) return
          const wasStarted = recorder.hasStarted
          if (recorder.push(block.samples)) settle(true)
          else if (!wasStarted && recorder.hasStarted) setPhase('recording')
        },
        onEnded: () => {
          settle(false)
          finish('Your microphone was disconnected. Plug it back in and try again.', true)
        },
      })
    } catch (error) {
      finish(describeInputError(error), true)
      return
    }
    if (!alive.current) {
      stopListening()
      return
    }
    const sampleRate = audioContext.sampleRate
    const captureSettings = input.current.settings
    recorder = new ClipRecorder(sampleRate)
    timer.current = setTimeout(() => {
      if (!recorder || recorder.hasStarted) return
      settle(false)
      finish(nothingHeardMessage(recorder.loudestDb), true)
    }, WAIT_FOR_SOUND_MS)

    if (!(await outcome) || !alive.current) return
    stopListening()
    setPhase('thinking')
    let detectInstrument
    try {
      ;({ detectInstrument } = await detector)
    } catch (error) {
      // Usually a page left open across an app update: its old code asks for files that moved.
      console.error('Instrument detection: could not load the detector', error)
      finish('Couldn’t load instrument detection. Reload the page, then try again.', true)
      return
    }
    try {
      const clip = recorder.clip()
      const guess = await detectInstrument(clip, sampleRate)
      if (guess.instrument && alive.current) onDetected(guess.instrument)
      finish(guess.reason, false)
      if (DIAGNOSTICS && alive.current) {
        const heard = guess.heard.map((h) => `${h.label} ${h.score}`).join(', ')
        const text = `${describeCapture(captureSettings, sampleRate, clip)}. Heard: ${heard}`
        console.info('Instrument detection (dev):', text, { captureSettings, guess })
        setDiagnostics({ text, clip, sampleRate })
      }
    } catch (error) {
      console.error('Instrument detection: YAMNet failed to start or run', error)
      finish(
        `Instrument detection didn’t work in this browser (${errorText(error)}). ` +
          'Pick your instrument below.',
        true,
      )
    }
  }

  const label = {
    idle: 'Detect my instrument',
    waiting: 'Listening… play a few notes',
    recording: `Listening… keep playing (${DETECT_SECONDS} s)`,
    thinking: 'Working it out…',
  }[phase]

  return (
    <div className="flex flex-col gap-1 text-sm">
      <button
        type="button"
        onClick={() => void listen()}
        disabled={phase !== 'idle'}
        className="self-start font-semibold text-ink underline disabled:no-underline disabled:opacity-70"
      >
        {label}
      </button>
      {(phase === 'waiting' || phase === 'recording') && <LevelMeter getLevel={getLevel} compact />}
      {message && (
        <p role="status" className={failed ? 'text-red-400' : 'text-muted'}>
          {message}
        </p>
      )}
      {DIAGNOSTICS && diagnostics && (
        <div className="flex flex-col gap-1 text-xs text-muted">
          <p>Dev: {diagnostics.text}</p>
          <button
            type="button"
            onClick={() =>
              downloadBytes(
                encodeWav(diagnostics.clip, diagnostics.sampleRate),
                `instrument-clip-${browserName()}-${Date.now()}.wav`,
                'audio/wav',
              )
            }
            className="self-start underline"
          >
            Save the clip it heard (dev)
          </button>
        </div>
      )}
    </div>
  )
}
