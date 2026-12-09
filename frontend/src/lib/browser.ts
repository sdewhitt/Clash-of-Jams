/**
 * True for Safari and for every iOS browser (Apple requires them all to run on WebKit).
 *
 * Firestore's default streaming connection stalls in WebKit: its requests fail with
 * "Fetch API cannot load ... due to access control checks" and the SDK retries with
 * backoff of up to a minute, so every browser-side read waits that long. Chromium
 * (Chrome, Edge, Opera, Android) and Firefox are unaffected, and keep the default.
 */
export function isWebKitOnly(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrome|Chromium|Android/.test(userAgent)
}
