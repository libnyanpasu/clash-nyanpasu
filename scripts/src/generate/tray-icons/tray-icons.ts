import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { isNotFound } from '../../shared/errors.ts'

/** The side of every generated tray icon, in pixels. */
export const TRAY_ICON_SIZE = 192

/** The side of every easter egg window icon, the app icon's, in pixels. */
export const WINDOW_ICON_SIZE = 512

/** The canvas every cat logo is drawn on. */
const SOURCE_VIEW_BOX = '0 0 420 490'
const SOURCE_WIDTH = 420
const SOURCE_HEIGHT = 490

/** One tray icon: the frontend logo it is drawn from and the PNG it becomes. */
export interface TrayIconAsset {
  /** File name under the frontend logo directory. */
  source: string
  /** File name under the tray cat icon directory. */
  output: string
}

/** Every bundled cat tray icon, from the logos the frontend shows. */
export const TRAY_ICON_ASSETS: readonly TrayIconAsset[] = [
  { source: 'logo-white.svg', output: 'normal.png' },
  { source: 'logo-black.svg', output: 'normal-dark.png' },
  { source: 'logo-pink.svg', output: 'system-proxy.png' },
  { source: 'logo-blue.svg', output: 'tun.png' },
  { source: 'logo-navy.svg', output: 'transparent-proxy.png' },
]

/**
 * A holiday look of the cat: an accessory drawn over it, or the whole cat
 * turned upside down. The app's logo shows the same look from the same art.
 */
export interface LogoEasterEggAsset {
  /** The directory and file stem its icons are written as. */
  name: string
  /** The art under the logo's `easter-eggs` directory, drawn over the cat. */
  accessory?: string
  upsideDown?: boolean
}

export const LOGO_EASTER_EGG_ASSETS: readonly LogoEasterEggAsset[] = [
  { name: 'christmas-hat', accessory: 'christmas-hat.svg' },
  { name: 'kagami-mochi', accessory: 'kagami-mochi.svg' },
  { name: 'leek', accessory: 'leek.svg' },
  { name: 'party-hat', accessory: 'party-hat.svg' },
  { name: 'pink-remote', accessory: 'pink-remote.svg' },
  { name: 'pumpkin', accessory: 'pumpkin.svg' },
  { name: 'upside-down', upsideDown: true },
  { name: 'witch-hat', accessory: 'witch-hat.svg' },
]

/**
 * The square every easter egg is drawn in, in logo units: the canvas of the
 * original Christmas icon (`logo-christmas.png`), whose cat has the app
 * icon's size. Accessories stay inside it, so the cat never shrinks to make
 * room for them.
 */
export const EASTER_EGG_CANVAS = { x: -94.9, y: -51.2, size: 607.2 } as const

/** The logo each easter egg window icon dresses: the app icon's black cat. */
const WINDOW_ICON_SOURCE = 'logo.svg'
const WINDOW_ICON_OUTLINE = '#000000'

/** Where the logos are read from and the icons are written to. */
export interface TrayIconDirs {
  sourceDir: string
  /** The bundled icon directory; rendered icons are named relative to it. */
  outputDir: string
}

export function trayIconDirs(workspaceRoot: string): TrayIconDirs {
  return {
    sourceDir: path.join(workspaceRoot, 'frontend/nyanpasu/src/assets/image'),
    outputDir: path.join(workspaceRoot, 'backend/tauri/icons'),
  }
}

/**
 * `svg` with its canvas widened to a square around the cat. The cat fills the
 * square's height, as the hand-exported icons did: the tray scales the square
 * to its slot, so any margin here would only shrink the cat.
 */
export function squareCanvas(svg: string): string {
  const root = /<svg\b[^>]*>/.exec(svg)
  if (root == null || !root[0].includes(`viewBox="${SOURCE_VIEW_BOX}"`)) {
    throw new Error(`a cat logo must have viewBox="${SOURCE_VIEW_BOX}"`)
  }

  const left = (SOURCE_HEIGHT - SOURCE_WIDTH) / 2
  const squared = root[0]
    .replace(/\swidth="[^"]*"/, ` width="${TRAY_ICON_SIZE}"`)
    .replace(/\sheight="[^"]*"/, ` height="${TRAY_ICON_SIZE}"`)
    .replace(
      `viewBox="${SOURCE_VIEW_BOX}"`,
      `viewBox="${-left} 0 ${SOURCE_HEIGHT} ${SOURCE_HEIGHT}"`,
    )

  return svg.replace(root[0], squared)
}

/** The tray icon PNG of one cat logo. */
export function renderTrayIcon(svg: string): Buffer {
  const resvg = new Resvg(squareCanvas(svg), {
    fitTo: { mode: 'width', value: TRAY_ICON_SIZE },
    font: { loadSystemFonts: false },
  })

  return resvg.render().asPng()
}

/** The children of `svg`'s root element. */
function svgContent(svg: string): string {
  const content = /<svg\b[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1]
  if (content == null) throw new Error('not an svg document')

  return content
}

/** The rotation that turns the cat upside down where it stands. */
const UPSIDE_DOWN = `rotate(180 ${SOURCE_WIDTH / 2} ${SOURCE_HEIGHT / 2})`

/** `accessory` art, outlined in `outline`. */
function accessoryLayer(
  accessory: string | undefined,
  outline: string,
): string {
  return accessory == null
    ? ''
    : `<g color="${outline}">${svgContent(accessory)}</g>`
}

/** The window icon of the app icon's cat `logo` wearing `egg`'s look. */
export function renderEasterEggWindowIcon(
  logo: string,
  egg: LogoEasterEggAsset,
  accessory: string | undefined,
): Buffer {
  let content =
    svgContent(logo) + accessoryLayer(accessory, WINDOW_ICON_OUTLINE)
  if (egg.upsideDown) content = `<g transform="${UPSIDE_DOWN}">${content}</g>`
  const { x, y, size } = EASTER_EGG_CANVAS
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WINDOW_ICON_SIZE}" height="${WINDOW_ICON_SIZE}" viewBox="${x} ${y} ${size} ${size}">${content}</svg>`

  return new Resvg(svg, {
    fitTo: { mode: 'width', value: WINDOW_ICON_SIZE },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng()
}

/**
 * Every icon, named by its path under the bundled icon directory: the tray
 * cats and each easter egg's window icon.
 */
export async function renderTrayIcons(
  dirs: TrayIconDirs,
): Promise<Map<string, Buffer>> {
  const readSource = (name: string) =>
    readFile(path.join(dirs.sourceDir, name), 'utf8')

  const rendered = new Map<string, Buffer>()
  for (const { source, output } of TRAY_ICON_ASSETS) {
    rendered.set(`tray/cat/${output}`, renderTrayIcon(await readSource(source)))
  }

  const windowLogo = await readSource(WINDOW_ICON_SOURCE)
  for (const egg of LOGO_EASTER_EGG_ASSETS) {
    const accessory =
      egg.accessory == null
        ? undefined
        : await readSource(`easter-eggs/${egg.accessory}`)
    rendered.set(
      `easter-eggs/${egg.name}.png`,
      renderEasterEggWindowIcon(windowLogo, egg, accessory),
    )
  }

  return rendered
}

/** Writes every icon under `outputDir`. */
export async function writeTrayIcons(dirs: TrayIconDirs): Promise<string[]> {
  const rendered = await renderTrayIcons(dirs)

  for (const [name, png] of rendered) {
    const file = path.join(dirs.outputDir, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, png)
  }

  return [...rendered.keys()]
}

/**
 * The tray icons in `outputDir` that are missing or differ from what their
 * logos render to.
 */
export async function staleTrayIcons(dirs: TrayIconDirs): Promise<string[]> {
  const rendered = await renderTrayIcons(dirs)

  const stale: string[] = []
  for (const [name, png] of rendered) {
    let committed: Buffer
    try {
      committed = await readFile(path.join(dirs.outputDir, name))
    } catch (error) {
      if (!isNotFound(error)) throw error
      stale.push(name)
      continue
    }
    if (!committed.equals(png)) stale.push(name)
  }

  return stale
}
