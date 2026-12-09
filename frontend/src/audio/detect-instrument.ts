/**
 * Entry point for instrument detection (user story #89). The setup screen loads this with a
 * dynamic import() only when the player asks to detect, so YAMNet and MediaPipe's runtime are
 * downloaded on that first click (then cached by the browser), never on other pages.
 *
 * Everything is served from our own build: no third-party requests. The YAMNet model
 * (models/yamnet.tflite) is Google's, from MediaPipe, under the Apache License 2.0.
 */
import { AudioClassifier } from '@mediapipe/tasks-audio'
import wasmLoaderPath from '@mediapipe/tasks-audio/audio_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-audio/audio_wasm_internal.wasm?url'

import { guessFromScores, type InstrumentGuess } from './instrument-id'
import modelAssetPath from './models/yamnet.tflite?url'

let classifier: Promise<AudioClassifier> | null = null

/** Starts loading YAMNet; called as soon as the player presses Detect, to overlap with listening. */
export function loadClassifier(): Promise<AudioClassifier> {
  classifier ??= AudioClassifier.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    // Every label's score, not just the top few, so whole instrument families can be summed up.
    { baseOptions: { modelAssetPath }, maxResults: -1 },
  ).catch((error: unknown) => {
    classifier = null // let the next click try again
    throw error
  })
  return classifier
}

export async function detectInstrument(
  samples: Float32Array,
  sampleRate: number,
): Promise<InstrumentGuess> {
  const yamnet = await loadClassifier()
  const results = yamnet.classify(samples, sampleRate)
  return guessFromScores(results.map((r) => r.classifications[0]?.categories ?? []))
}
