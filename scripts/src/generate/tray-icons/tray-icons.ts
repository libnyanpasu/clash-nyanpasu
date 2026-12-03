import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { isNotFound } from '../../shared/errors.ts'

/** The side of every generated tray icon, in pixels. */
export const TRAY_ICON_SIZE = 192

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

/** Where the logos are read from and the tray icons are written to. */
export interface TrayIconDirs {
  sourceDir: string
  outputDir: string
}

export function trayIconDirs(workspaceRoot: string): TrayIconDirs {
  return {
    sourceDir: path.join(workspaceRoot, 'frontend/nyanpasu/src/assets/image'),
    outputDir: path.join(workspaceRoot, 'backend/tauri/icons/tray/cat'),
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

/** Every tray icon, rendered from the logos in `sourceDir`. */
export async function renderTrayIcons(
  sourceDir: string,
): Promise<Map<string, Buffer>> {
  const rendered = new Map<string, Buffer>()
  for (const { source, output } of TRAY_ICON_ASSETS) {
    const svg = await readFile(path.join(sourceDir, source), 'utf8')
    rendered.set(output, renderTrayIcon(svg))
  }

  return rendered
}

/** Writes every tray icon into `outputDir`. */
export async function writeTrayIcons(dirs: TrayIconDirs): Promise<string[]> {
  const rendered = await renderTrayIcons(dirs.sourceDir)

  await mkdir(dirs.outputDir, { recursive: true })
  for (const [name, png] of rendered) {
    await writeFile(path.join(dirs.outputDir, name), png)
  }

  return [...rendered.keys()]
}

/**
 * The tray icons in `outputDir` that are missing or differ from what their
 * logos render to.
 */
export async function staleTrayIcons(dirs: TrayIconDirs): Promise<string[]> {
  const rendered = await renderTrayIcons(dirs.sourceDir)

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
