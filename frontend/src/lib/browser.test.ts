import { describe, expect, it } from 'vitest'

import { isWebKitOnly } from '@/lib/browser'

const AGENTS = {
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
}

describe('isWebKitOnly', () => {
  it('matches Safari and every iOS browser', () => {
    expect(isWebKitOnly(AGENTS.safariMac)).toBe(true)
    expect(isWebKitOnly(AGENTS.safariIphone)).toBe(true)
    expect(isWebKitOnly(AGENTS.chromeIphone)).toBe(true)
  })

  it('leaves Chromium and Firefox alone', () => {
    expect(isWebKitOnly(AGENTS.chromeMac)).toBe(false)
    expect(isWebKitOnly(AGENTS.edgeWindows)).toBe(false)
    expect(isWebKitOnly(AGENTS.chromeAndroid)).toBe(false)
    expect(isWebKitOnly(AGENTS.firefoxMac)).toBe(false)
  })
})
