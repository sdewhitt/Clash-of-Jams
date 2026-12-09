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
import { LevelMeter } from '@/components/LevelMeter'

/** Give up if the player hasn't made a sound this long after pressing the button. */
const WAIT_FOR_SOUND_MS = 10000

type Phase = 'idle' | 'waiting' | 'recording' | 'thinking'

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
    recorder = new ClipRecorder(sampleRate)
    timer.current = setTimeout(() => {
      if (!recorder || recorder.hasStarted) return
      settle(false)
      finish(nothingHeardMessage(recorder.loudestDb), true)
    }, WAIT_FOR_SOUND_MS)

    if (!(await outcome) || !alive.current) return
    stopListening()
    setPhase('thinking')
    try {
      const { detectInstrument } = await detector
      const guess = await detectInstrument(recorder.clip(), sampleRate)
      if (guess.instrument && alive.current) onDetected(guess.instrument)
      finish(guess.reason, false)
    } catch {
      finish('Instrument detection failed to load. Check your connection, then try again.', true)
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
    </div>
  )
}
