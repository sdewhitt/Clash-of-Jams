/**
 * Browser-side Firebase singletons.
 *
 * The init script builds its own config from process.env (see
 * scripts/firebase-config.ts) because import.meta.env does not exist in Node.
 * Both read the same VITE_FIREBASE_* names.
 */
import { getApp, getApps, initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore, initializeFirestore } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'

import { isWebKitOnly } from '@/lib/browser'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
}

const REQUIRED_KEYS = {
  apiKey: 'VITE_FIREBASE_API_KEY',
  authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
  projectId: 'VITE_FIREBASE_PROJECT_ID',
  appId: 'VITE_FIREBASE_APP_ID',
} as const

const missing = Object.entries(REQUIRED_KEYS)
  .filter(([key]) => !firebaseConfig[key as keyof typeof REQUIRED_KEYS])
  .map(([, envName]) => envName)

if (missing.length > 0) {
  throw new Error(
    `Missing Firebase config: ${missing.join(', ')}. ` +
      'Copy .env.example to .env.local and fill it in.',
  )
}

// getApps() guards against a second init under Vite's hot module replacement.
export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)
// Safari's streaming connection to Firestore stalls for up to a minute (see isWebKitOnly),
// so WebKit uses long polling instead.
function startFirestore(): Firestore {
  try {
    return initializeFirestore(app, {
      experimentalForceLongPolling: isWebKitOnly(navigator.userAgent),
    })
  } catch {
    // A hot reload re-runs this module on an app whose Firestore has already started.
    return getFirestore(app)
  }
}

export const db = startFirestore()
export const auth = getAuth(app)

// Opt-in local integration tests and demos use the real SDK against emulators.
// Keep the connection guard across Vite hot reloads.
const emulatorAuth = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL
const emulatorStore = import.meta.env.VITE_FIRESTORE_EMULATOR_HOST
if (emulatorAuth || emulatorStore) {
  if (!emulatorAuth || !emulatorStore || !firebaseConfig.projectId?.startsWith('demo-')) {
    throw new Error('Emulator mode requires both emulators and a demo- project ID.')
  }
  const emulatorConnections = globalThis as typeof globalThis & { __cojEmulatorsConnected?: boolean }
  if (!emulatorConnections.__cojEmulatorsConnected) {
    const [host, port] = emulatorStore.split(':')
    connectAuthEmulator(auth, emulatorAuth)
    connectFirestoreEmulator(db, host, Number(port))
    emulatorConnections.__cojEmulatorsConnected = true
  }
}
