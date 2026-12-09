/**
 * User stories #31 and #16: background uploads, the color model and how a player's overrides
 * combine with the creator's graphics.
 */
import { describe, expect, it } from 'vitest'

import {
  BACKGROUND_MAX_BYTES,
  BACKGROUND_MAX_DATA_URL,
  BackgroundError,
  backgroundIdFor,
  contrastRatio,
  contrastWarnings,
  fitToBudget,
  graphicsFrom,
  isHexColor,
  isValidColors,
  paletteFor,
  resolveGraphics,
  sniffImageType,
  validateBackgroundFile,
} from '@/lib/scenarios/graphics'
import type { ScenarioGraphics } from '@/lib/schema/types'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]

function file(name: string, type: string, head: number[], size?: number) {
  const bytes = new Uint8Array(Math.max(head.length, size ?? 0))
  bytes.set(head)
  return new File([bytes], name, { type })
}

describe('validateBackgroundFile', () => {
  it.each([
    ['photo.png', 'image/png', PNG],
    ['photo.jpg', 'image/jpeg', JPEG],
    ['photo.jpeg', 'image/jpeg', JPEG],
    ['photo.webp', 'image/webp', WEBP],
  ])('accepts %s', async (name, type, head) => {
    await expect(validateBackgroundFile(file(name, type, head))).resolves.toBe(type)
  })

  it.each([
    ['anim.gif', 'image/gif', GIF],
    ['vector.svg', 'image/svg+xml', [0x3c, 0x73, 0x76, 0x67]],
    ['setup.exe', 'application/octet-stream', [0x4d, 0x5a]],
  ])('rejects %s with a clear message', async (name, type, head) => {
    await expect(validateBackgroundFile(file(name, type, head))).rejects.toThrow(/PNG, JPG or WebP/)
  })

  it('rejects a text file renamed to .png by its contents', async () => {
    const renamed = new File(['just some notes'], 'notes.png', { type: 'image/png' })
    await expect(validateBackgroundFile(renamed)).rejects.toThrow(/isn't a valid/)
  })

  it('rejects a file over the size limit before reading it', async () => {
    const big = file('huge.png', 'image/png', PNG, BACKGROUND_MAX_BYTES + 1)
    await expect(validateBackgroundFile(big)).rejects.toBeInstanceOf(BackgroundError)
    await expect(validateBackgroundFile(big)).rejects.toThrow(/up to 10 MB/)
  })
})

describe('sniffImageType', () => {
  it('names each supported type from its magic number', () => {
    expect(sniffImageType(new Uint8Array(PNG))).toBe('image/png')
    expect(sniffImageType(new Uint8Array(JPEG))).toBe('image/jpeg')
    expect(sniffImageType(new Uint8Array(WEBP))).toBe('image/webp')
    expect(sniffImageType(new Uint8Array(GIF))).toBe(null)
  })
})

describe('fitToBudget', () => {
  /** An encoder whose output shrinks with scale and quality, like a real one. */
  const encoder = (fullSize: number) => async (scale: number, quality: number) =>
    'x'.repeat(Math.round(fullSize * scale * scale * quality))

  it('keeps the first encoding that fits', async () => {
    const result = await fitToBudget(encoder(100_000))
    expect(result.scale).toBe(1)
    expect(result.quality).toBe(0.85)
  })

  it('lowers quality, then size, until an oversized image fits the document limit', async () => {
    const result = await fitToBudget(encoder(3_000_000))
    expect(result.dataUrl.length).toBeLessThanOrEqual(BACKGROUND_MAX_DATA_URL)
    expect(result.scale).toBeLessThan(1)
  })

  it('gives up with an explanation when nothing fits', async () => {
    await expect(fitToBudget(async () => 'x'.repeat(10), 5)).rejects.toThrow(/small enough/)
  })
})

describe('backgroundIdFor', () => {
  it('is stable for the same image and differs between images', async () => {
    const a = await backgroundIdFor('data:image/png;base64,AAAA')
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(await backgroundIdFor('data:image/png;base64,AAAA')).toBe(a)
    expect(await backgroundIdFor('data:image/png;base64,BBBB')).not.toBe(a)
  })
})

describe('colors', () => {
  const good = { background: '#0b1026', accent: '#5ec8ff', text: '#eef3ff' }

  it('accepts six-digit hexes and rejects anything else', () => {
    expect(isHexColor('#a1B2c3')).toBe(true)
    for (const bad of ['a1b2c3', '#abc', '#ggg000', 'red', '#1234567', 12]) {
      expect(isHexColor(bad)).toBe(false)
    }
    expect(isValidColors(good)).toBe(true)
    expect(isValidColors({ ...good, text: 'white' })).toBe(false)
    expect(isValidColors({ background: '#000000', accent: '#ffffff' })).toBe(false)
  })

  it('round-trips a valid theme unchanged', () => {
    expect(graphicsFrom({ backgroundId: null, colors: good, displayMode: 'roll' }).colors).toEqual(
      good,
    )
  })

  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
  })

  it('warns when text contrast is under AA (4.5:1)', () => {
    expect(contrastWarnings(good)).toEqual([])
    const murky = { background: '#333333', accent: '#ffcc00', text: '#555555' }
    expect(contrastWarnings(murky).join(' ')).toMatch(/4\.5:1/)
  })

  it('derives every app color token from the three colors', () => {
    const palette = paletteFor(good)
    expect(palette['--color-base-start']).toBe(good.background)
    expect(palette['--color-ink']).toBe(good.text)
    expect(palette['--color-accent-start']).toBe(good.accent)
    expect(Object.keys(palette)).toHaveLength(16)
    for (const value of Object.values(palette)) expect(isHexColor(value)).toBe(true)
  })
})

describe('graphicsFrom', () => {
  it('defaults a version that predates graphics to key roll, no image, app colors', () => {
    expect(graphicsFrom(undefined)).toEqual({
      backgroundId: null,
      colors: null,
      displayMode: 'roll',
    })
  })

  it('drops malformed fields rather than trusting them', () => {
    expect(
      graphicsFrom({
        backgroundId: '',
        colors: { background: 'nope' } as never,
        displayMode: 'falling' as never,
      }),
    ).toEqual({ backgroundId: null, colors: null, displayMode: 'roll' })
  })
})

describe('resolveGraphics', () => {
  const creator: ScenarioGraphics = {
    backgroundId: 'bg1',
    colors: { background: '#101010', accent: '#ff8800', text: '#fafafa' },
    displayMode: 'sheet',
  }
  const mine = { background: '#ffffff', accent: '#0000ff', text: '#000000' }

  it("uses the creator's choices when the player has none", () => {
    expect(resolveGraphics(creator, null, 'dark')).toEqual({
      backgroundId: 'bg1',
      colors: creator.colors,
      displayMode: 'sheet',
      colorsSuppressed: false,
    })
  })

  it("lets each override win over the creator's default", () => {
    const resolved = resolveGraphics(
      creator,
      { showBackground: false, ignoreScenarioColors: null, colors: mine, displayMode: 'roll' },
      'dark',
    )
    expect(resolved.backgroundId).toBe(null)
    expect(resolved.colors).toEqual(mine)
    expect(resolved.displayMode).toBe('roll')
  })

  it('sets scenario colors aside under an accessibility theme unless the player opts in', () => {
    const kept = resolveGraphics(creator, null, 'deuteranopia')
    expect(kept.colors).toBe(null)
    expect(kept.colorsSuppressed).toBe(true)

    const optedIn = resolveGraphics(
      creator,
      { showBackground: null, ignoreScenarioColors: false, colors: null, displayMode: null },
      'high-contrast',
    )
    expect(optedIn.colors).toEqual(creator.colors)
  })

  it('lets a player ignore scenario colors under any theme', () => {
    const resolved = resolveGraphics(
      creator,
      { showBackground: null, ignoreScenarioColors: true, colors: null, displayMode: null },
      'dark',
    )
    expect(resolved.colors).toBe(null)
  })
})
