import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { isNotFound } from '../../shared/errors.ts'

/** The side of every generated tray icon, in pixels. */
export const TRAY_ICON_SIZE = 192

/** The side of every easter egg window icon, the app icon's, in pixels. */
export const WINDOW_ICON_SIZE = 512

/** The side of every easter egg macOS Dock icon, in pixels. */
export const DOCK_ICON_SIZE = 1024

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
 * A holiday look of the cat: an accessory drawn over it. The app's logo shows
 * the same look from the same art.
 */
export interface LogoEasterEggAsset {
  /** The directory and file stem its icons are written as. */
  name: string
  /** The art under the logo's `easter-eggs` directory, drawn over the cat. */
  accessory: string
}

export const LOGO_EASTER_EGG_ASSETS: readonly LogoEasterEggAsset[] = [
  { name: 'baguette', accessory: 'baguette.svg' },
  { name: 'christmas-hat', accessory: 'christmas-hat.svg' },
  { name: 'kagami-mochi', accessory: 'kagami-mochi.svg' },
  { name: 'leek', accessory: 'leek.svg' },
  { name: 'party-hat', accessory: 'party-hat.svg' },
  { name: 'pink-remote', accessory: 'pink-remote.svg' },
  { name: 'pumpkin', accessory: 'pumpkin.svg' },
  { name: 'witch-hat', accessory: 'witch-hat.svg' },
]

/**
 * The square every easter egg is drawn in, in logo units: the canvas of the
 * original Christmas icon (`logo-christmas.png`), whose cat has the app
 * icon's size. Accessories stay inside it, so the cat never shrinks to make
 * room for them.
 */
export const EASTER_EGG_CANVAS = { x: -94.9, y: -51.2, size: 607.2 } as const

/**
 * The tile of the Dock icon: the shape of Apple's icon template (the iOS 27
 * Icon Templates, as exported by Icon Composer), as a white 1024 px PNG with
 * the template's own alpha, so the corners are Apple's. It fills its canvas;
 * the Dock icon draws it inside a margin, as large as the bundled icon's tile.
 */
const DOCK_ICON_TILE_FILE = fileURLToPath(
  new URL('./macos-icon-tile.png', import.meta.url),
)

/** The margin around the tile on the Dock icon, in pixels. */
export const DOCK_ICON_TILE_INSET = 100

/**
 * Where the easter egg canvas lies on the Dock icon, in pixels, before it is
 * centered: the cat has the size it has on the tile of `icon.icns`.
 */
export const DOCK_ICON_CANVAS = { x: 192.4, y: 169.7, size: 699.4 } as const

/**
 * The center of the Dock icon's tile, in pixels, where the template's grid
 * crosses. Each easter egg is centered there, the cat with its accessory, so
 * an accessory that sticks out moves the cat over instead of unbalancing the
 * icon.
 */
export const DOCK_ICON_CENTER = {
  x: DOCK_ICON_SIZE / 2,
  y: DOCK_ICON_SIZE / 2,
} as const

/**
 * The cat's body, tail left out, across the Dock icon before it is centered,
 * in pixels: the bundled icon centers it on its tile.
 */
const DOCK_ICON_CAT_BODY = { left: 303, right: 711 } as const

/**
 * How much of the way an accessory moves the optical center from the middle of
 * the cat's body to the middle of the body and the accessory together.
 */
const DOCK_ICON_ACCESSORY_PULL = 0.5

/** A logo with nothing drawn, to measure an accessory by itself. */
const NO_LOGO_ART = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'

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

/** `accessory` art, outlined in `outline`. */
function accessoryLayer(accessory: string, outline: string): string {
  return `<g color="${outline}">${svgContent(accessory)}</g>`
}

/** The easter egg canvas drawn as an `<svg>` element: the cat wearing `accessory`. */
function easterEggCanvas(
  logo: string,
  accessory: string,
  placement: string,
): string {
  const { x, y, size } = EASTER_EGG_CANVAS
  const content =
    svgContent(logo) + accessoryLayer(accessory, WINDOW_ICON_OUTLINE)

  return `<svg xmlns="http://www.w3.org/2000/svg" ${placement} viewBox="${x} ${y} ${size} ${size}">${content}</svg>`
}

/** `svg` rendered at `width` px. */
function render(svg: string, width: number) {
  return new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { loadSystemFonts: false },
  }).render()
}

function renderPng(svg: string, width: number): Buffer {
  return render(svg, width).asPng()
}

/** The window icon of the app icon's cat `logo` wearing `accessory`. */
export function renderEasterEggWindowIcon(
  logo: string,
  accessory: string,
): Buffer {
  return renderPng(
    easterEggCanvas(
      logo,
      accessory,
      `width="${WINDOW_ICON_SIZE}" height="${WINDOW_ICON_SIZE}"`,
    ),
    WINDOW_ICON_SIZE,
  )
}

/** `art` on a transparent Dock icon canvas. */
function dockCanvas(art: string, tile = ''): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DOCK_ICON_SIZE}" height="${DOCK_ICON_SIZE}" viewBox="0 0 ${DOCK_ICON_SIZE} ${DOCK_ICON_SIZE}">${tile}${art}</svg>`
}

/** `art`'s place on the Dock icon canvas: the canvas at `x`, `y`. */
function dockArt(logo: string, accessory: string, x: number, y: number) {
  const { size } = DOCK_ICON_CANVAS

  return easterEggCanvas(
    logo,
    accessory,
    `x="${x}" y="${y}" width="${size}" height="${size}"`,
  )
}

/** The extent of the opaque pixels of a rendered image. */
function inkBounds(image: ReturnType<typeof render>) {
  // `pixels` copies the image on every read.
  const { pixels, width, height } = image
  let left = width
  let right = -1
  let top = height
  let bottom = -1
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (pixels[(row * width + column) * 4 + 3] <= 127) continue
      left = Math.min(left, column)
      right = Math.max(right, column)
      top = Math.min(top, row)
      bottom = Math.max(bottom, row)
    }
  }

  return { left, right, top, bottom }
}

/**
 * Where across the Dock icon, before it is centered, the cat with an accessory
 * that spans `accessory` looks centered. The body and the accessory count, the
 * tail does not, and the accessory only pulls the center part of the way: its
 * art is lighter than the cat, so centering the whole of it would leave the
 * cat looking left.
 */
export function dockOpticalCenter(accessory: {
  left: number
  right: number
}): number {
  const { left, right } = DOCK_ICON_CAT_BODY
  const bodyCenter = (left + right) / 2
  const spanCenter =
    (Math.min(left, accessory.left) + Math.max(right, accessory.right)) / 2

  return bodyCenter + DOCK_ICON_ACCESSORY_PULL * (spanCenter - bodyCenter)
}

/**
 * The macOS Dock icon of the app icon's cat `logo` wearing `accessory`: the
 * `tile` of Apple's template inside its margin, with the cat the size it has
 * on the bundled icon, and the cat with its accessory optically centered on
 * the tile.
 */
export function renderEasterEggDockIcon(
  logo: string,
  accessory: string,
  tile: Buffer,
): Buffer {
  const { x, y } = DOCK_ICON_CANVAS
  const boundsOf = (logoArt: string) =>
    inkBounds(
      render(dockCanvas(dockArt(logoArt, accessory, x, y)), DOCK_ICON_SIZE),
    )

  const opticalCenter = dockOpticalCenter(boundsOf(NO_LOGO_ART))

  // Down, the cat with its accessory is centered by its extent.
  const { top, bottom } = boundsOf(logo)
  const dx = DOCK_ICON_CENTER.x - opticalCenter
  const dy = DOCK_ICON_CENTER.y - (top + bottom) / 2

  const tileSize = DOCK_ICON_SIZE - 2 * DOCK_ICON_TILE_INSET
  const tileImage = `<image href="data:image/png;base64,${tile.toString('base64')}" x="${DOCK_ICON_TILE_INSET}" y="${DOCK_ICON_TILE_INSET}" width="${tileSize}" height="${tileSize}"/>`

  return renderPng(
    dockCanvas(dockArt(logo, accessory, x + dx, y + dy), tileImage),
    DOCK_ICON_SIZE,
  )
}

/**
 * Every icon, named by its path under the bundled icon directory: the tray
 * cats and each easter egg's window and Dock icons.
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
  const dockTile = await readFile(DOCK_ICON_TILE_FILE)
  for (const egg of LOGO_EASTER_EGG_ASSETS) {
    const accessory = await readSource(`easter-eggs/${egg.accessory}`)
    rendered.set(
      `easter-eggs/${egg.name}.png`,
      renderEasterEggWindowIcon(windowLogo, accessory),
    )
    rendered.set(
      `easter-eggs/macos/${egg.name}.png`,
      renderEasterEggDockIcon(windowLogo, accessory, dockTile),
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
