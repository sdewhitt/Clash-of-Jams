/**
 * Scenario graphics (user stories #31 and #16): background images, custom colors and the
 * default display mode, plus how a player's own overrides combine with the creator's choices.
 *
 * Images are held inline in Firestore (the free tier has no Cloud Storage), so an upload is
 * checked, then re-encoded until its data URL fits one document. Colors are three hexes the
 * creator picks; the rest of the app's palette is derived from them and applied as CSS
 * variables on the scenario view only, so the app-wide [data-theme] is never touched.
 *
 * Everything that needs a canvas takes it as an argument, so the logic runs under jsdom.
 */
import { DEFAULT_GRAPHICS } from '@/lib/schema/collections'
import { DISPLAY_MODES } from '@/lib/schema/types'
import type {
  DisplayMode,
  ScenarioColors,
  ScenarioGraphics,
  ScenarioOverride,
} from '@/lib/schema/types'

/* ------------------------------------------------------------ uploads */

/** The image types a background may be; firestore.rules checks the data URL's prefix. */
export const BACKGROUND_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const BACKGROUND_ACCEPT = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp'

/** Largest file accepted before compression starts. */
export const BACKGROUND_MAX_BYTES = 10 * 1024 * 1024

/**
 * Longest data URL stored. Firestore caps a document at 1 MiB; this leaves room for the
 * other fields, and firestore.rules enforces the same number.
 */
export const BACKGROUND_MAX_DATA_URL = 700_000

/** The long edge an image is scaled to before the quality search begins. */
export const BACKGROUND_MAX_EDGE = 1920

const EXTENSIONS: Record<string, (typeof BACKGROUND_TYPES)[number]> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

export class BackgroundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackgroundError'
  }
}

/**
 * Checks a picked file before anything is decoded or uploaded. The extension, the reported
 * type and the file's first bytes must all agree, so a renamed text file is caught here rather
 * than failing somewhere less clear.
 */
export async function validateBackgroundFile(
  file: File,
): Promise<(typeof BACKGROUND_TYPES)[number]> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  const fromExtension = EXTENSIONS[extension]
  if (!fromExtension || (file.type && file.type !== fromExtension)) {
    throw new BackgroundError('Backgrounds must be a PNG, JPG or WebP image.')
  }
  if (file.size > BACKGROUND_MAX_BYTES) {
    throw new BackgroundError(
      `That image is ${megabytes(file.size)} MB. Backgrounds can be up to ${megabytes(BACKGROUND_MAX_BYTES)} MB.`,
    )
  }
  const sniffed = sniffImageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  if (sniffed !== fromExtension) {
    throw new BackgroundError("That file isn't a valid PNG, JPG or WebP image.")
  }
  return fromExtension
}

/** The image type a file's magic number names, or null. */
export function sniffImageType(head: Uint8Array): (typeof BACKGROUND_TYPES)[number] | null {
  const starts = (bytes: number[], at = 0) => bytes.every((byte, i) => head[at + i] === byte)
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  return null
}

function megabytes(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')
}

/** Encodes the image at a scale (0-1 of its fitted size) and quality, returning a data URL. */
export type Encoder = (scale: number, quality: number) => Promise<string>

const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45]
const SCALES = [1, 0.75, 0.5, 0.35, 0.25]

/**
 * Re-encodes until the result fits `budget` characters, trying lower quality before smaller
 * dimensions at each step, since a slightly softer picture reads better than a tiny one.
 */
export async function fitToBudget(encode: Encoder, budget = BACKGROUND_MAX_DATA_URL) {
  for (const scale of SCALES) {
    for (const quality of QUALITIES) {
      const dataUrl = await encode(scale, quality)
      if (dataUrl.length <= budget) return { dataUrl, scale, quality }
    }
  }
  throw new BackgroundError('That image could not be made small enough. Try a simpler picture.')
}

export interface CompressedBackground {
  dataUrl: string
  contentType: string
  width: number
  height: number
}

/** Decodes, scales and re-encodes a validated file in the browser. */
export async function compressBackground(file: File): Promise<CompressedBackground> {
  await validateBackgroundFile(file)
  const bitmap = await decodeImage(file)
  const fit = Math.min(1, BACKGROUND_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const baseWidth = Math.max(1, Math.round(bitmap.width * fit))
  const baseHeight = Math.max(1, Math.round(bitmap.height * fit))
  // WebP keeps photos smaller at the same quality; a browser that cannot write it falls back.
  const canvas = document.createElement('canvas')
  const webp = canvas.toDataURL('image/webp').startsWith('data:image/webp')
  const contentType = webp ? 'image/webp' : 'image/jpeg'

  let size = { width: baseWidth, height: baseHeight }
  const { dataUrl } = await fitToBudget(async (scale, quality) => {
    size = {
      width: Math.max(1, Math.round(baseWidth * scale)),
      height: Math.max(1, Math.round(baseHeight * scale)),
    }
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new BackgroundError('Your browser could not process that image.')
    context.drawImage(bitmap, 0, 0, size.width, size.height)
    return canvas.toDataURL(contentType, quality)
  })
  return { dataUrl, contentType, ...size }
}

function decodeImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new BackgroundError("That image couldn't be opened. It may be damaged."))
    }
    image.src = url
  })
}

/**
 * A background's document id: a hash of its data URL, so saving the same image twice lands on
 * the same immutable document.
 */
export async function backgroundIdFor(dataUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataUrl))
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

/** A picked file as the editor holds a background: compressed, with its content id. */
export async function prepareBackground(
  file: File,
  compress: (file: File) => Promise<CompressedBackground> = compressBackground,
): Promise<CompressedBackground & { id: string }> {
  const compressed = await compress(file)
  return { ...compressed, id: await backgroundIdFor(compressed.dataUrl) }
}

/* ------------------------------------------------------------- colors */

const HEX = /^#[0-9a-f]{6}$/i

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}

export function isValidColors(value: unknown): value is ScenarioColors {
  if (!value || typeof value !== 'object') return false
  const colors = value as Record<string, unknown>
  return isHexColor(colors.background) && isHexColor(colors.accent) && isHexColor(colors.text)
}

/** WCAG AA for body text. */
export const MIN_CONTRAST = 4.5

/** WCAG relative luminance of a #rrggbb color. */
export function relativeLuminance(hex: string) {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two colors, 1 to 21. */
export function contrastRatio(a: string, b: string) {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** Readability problems with a set of colors, worded for the creator. Empty when fine. */
export function contrastWarnings(colors: ScenarioColors): string[] {
  const warnings: string[] = []
  const text = contrastRatio(colors.text, colors.background)
  if (text < MIN_CONTRAST) {
    warnings.push(
      `Text on the background has a contrast of ${text.toFixed(1)}:1. ` +
        `Aim for at least ${MIN_CONTRAST}:1 so it stays readable.`,
    )
  }
  const accent = contrastRatio(colors.accent, colors.background)
  if (accent < 3) {
    warnings.push(
      `The note color has a contrast of ${accent.toFixed(1)}:1 with the background, ` +
        'so notes may be hard to see.',
    )
  }
  return warnings
}

function channels(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function toHex([r, g, b]: number[]) {
  return `#${[r, g, b]
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** `amount` of the way from a to b. */
export function mix(a: string, b: string, amount: number) {
  const x = channels(a)
  const y = channels(b)
  return toHex(x.map((c, i) => c + (y[i] - c) * amount))
}

/**
 * The full set of app color tokens for a scenario's three colors. Keys are the CSS variables in
 * src/index.css, so setting these on an element re-themes every utility inside it.
 */
export function paletteFor(colors: ScenarioColors): Record<string, string> {
  const { background, accent, text } = colors
  const darkBackground = relativeLuminance(background) < 0.2
  const lift = darkBackground ? '#ffffff' : '#000000'
  // Whichever of black or white reads better on the accent, for text drawn on notes.
  const inverse =
    contrastRatio('#000000', accent) > contrastRatio('#ffffff', accent) ? '#000000' : '#ffffff'
  return {
    '--color-base-start': background,
    '--color-base-middle': mix(background, lift, 0.06),
    '--color-base-end': mix(background, lift, 0.03),
    '--color-ink': text,
    '--color-inverse-ink': inverse,
    '--color-muted': mix(text, background, 0.3),
    '--color-faint': mix(text, background, 0.5),
    '--color-accent-base-start': mix(background, accent, 0.18),
    '--color-accent-base-middle': mix(background, accent, 0.55),
    '--color-accent-base-end': mix(background, accent, 0.28),
    '--color-accent-start': accent,
    '--color-accent-middle': mix(accent, darkBackground ? '#000000' : '#ffffff', 0.2),
    '--color-accent-end': mix(accent, lift, 0.15),
    '--color-contrast-start': mix(accent, text, 0.5),
    '--color-contrast-middle': mix(accent, text, 0.35),
    '--color-contrast-end': mix(accent, text, 0.65),
  }
}

/** Starting points offered in the editor. */
export const COLOR_PRESETS: { name: string; colors: ScenarioColors }[] = [
  { name: 'Midnight', colors: { background: '#0b1026', accent: '#5ec8ff', text: '#eef3ff' } },
  { name: 'Ember', colors: { background: '#1c0d08', accent: '#ff7a3d', text: '#fff1e8' } },
  { name: 'Forest', colors: { background: '#0e1f14', accent: '#5fd68a', text: '#ecfff2' } },
  { name: 'Paper', colors: { background: '#fbf6ea', accent: '#b4471f', text: '#22180f' } },
  { name: 'Sakura', colors: { background: '#fff0f5', accent: '#c2185b', text: '#2b0a17' } },
  { name: 'Mono', colors: { background: '#111111', accent: '#f5f5f5', text: '#f5f5f5' } },
]

/** What the creator's color picker starts on when the scenario has no colors yet. */
export const DEFAULT_CUSTOM_COLORS: ScenarioColors = COLOR_PRESETS[0].colors

/* --------------------------------------------------------- resolution */

/** App themes built for color vision or contrast needs; scenario colors could undo them. */
export const ACCESSIBILITY_THEMES = ['protanopia', 'deuteranopia', 'tritanopia', 'high-contrast']

export function isAccessibilityTheme(theme: string | null | undefined) {
  return theme ? ACCESSIBILITY_THEMES.includes(theme) : false
}

/** Graphics read from a version, with defaults for versions that predate them or bad fields. */
export function graphicsFrom(
  value: Partial<ScenarioGraphics> | null | undefined,
): ScenarioGraphics {
  if (!value) return { ...DEFAULT_GRAPHICS }
  return {
    backgroundId:
      typeof value.backgroundId === 'string' && value.backgroundId ? value.backgroundId : null,
    colors: isValidColors(value.colors) ? { ...value.colors } : null,
    displayMode: isDisplayMode(value.displayMode)
      ? value.displayMode
      : DEFAULT_GRAPHICS.displayMode,
  }
}

export const DISPLAY_MODE_LABELS: Record<DisplayMode, string> = {
  roll: 'Key roll',
  sheet: 'Sheet music',
}

export function isDisplayMode(value: unknown): value is DisplayMode {
  return (DISPLAY_MODES as readonly unknown[]).includes(value)
}

/** The fields of an override a player can change; null defers to the creator. */
export type OverrideChoices = Pick<
  ScenarioOverride,
  'showBackground' | 'ignoreScenarioColors' | 'colors' | 'displayMode'
>

export const NO_OVERRIDES: OverrideChoices = {
  showBackground: null,
  ignoreScenarioColors: null,
  colors: null,
  displayMode: null,
}

export function hasOverrides(choices: OverrideChoices | null | undefined) {
  return Boolean(
    choices &&
    (choices.showBackground !== null ||
      choices.ignoreScenarioColors !== null ||
      choices.colors !== null ||
      choices.displayMode !== null),
  )
}

/** What the practice view actually shows. */
export interface ResolvedGraphics {
  backgroundId: string | null
  colors: ScenarioColors | null
  displayMode: DisplayMode
  /** Scenario colors exist but are being set aside, so the UI can say why. */
  colorsSuppressed: boolean
}

/**
 * Combines the creator's graphics with a player's overrides. The player's choices always win.
 * With no explicit choice, an accessibility app theme sets the scenario's colors aside, since
 * custom colors could undo what that theme is for; the player can turn them back on.
 */
export function resolveGraphics(
  creator: ScenarioGraphics,
  override: OverrideChoices | null | undefined,
  appTheme?: string | null,
): ResolvedGraphics {
  const choices = override ?? NO_OVERRIDES
  const ignore = choices.ignoreScenarioColors ?? isAccessibilityTheme(appTheme)
  const colors = choices.colors ?? (ignore ? null : creator.colors)
  return {
    backgroundId: choices.showBackground === false ? null : creator.backgroundId,
    colors,
    displayMode: choices.displayMode ?? creator.displayMode,
    colorsSuppressed: creator.colors !== null && colors === null,
  }
}
