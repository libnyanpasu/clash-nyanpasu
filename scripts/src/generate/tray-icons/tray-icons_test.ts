import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { Resvg } from '@resvg/resvg-js'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'
import {
  renderTrayIcon,
  squareCanvas,
  staleTrayIcons,
  TRAY_ICON_ASSETS,
  TRAY_ICON_SIZE,
  trayIconDirs,
  writeTrayIcons,
} from './tray-icons.ts'

const { sourceDir } = trayIconDirs(WORKSPACE_ROOT)

const readLogo = (name: string) => readFile(path.join(sourceDir, name), 'utf8')

/** Width, height, bit depth and colour type from a PNG's IHDR chunk. */
const pngHeader = (png: Buffer) => ({
  signature: png.subarray(0, 8).toString('hex'),
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
  bitDepth: png.readUInt8(24),
  colorType: png.readUInt8(25),
})

test('the canvas becomes a square that centers the cat', () => {
  const svg =
    '<svg width="420px" height="490px" viewBox="0 0 420 490"><path d="M0 0"/></svg>'

  assert.equal(
    squareCanvas(svg),
    '<svg width="192" height="192" viewBox="-35 0 490 490"><path d="M0 0"/></svg>',
  )
  assert.throws(
    () => squareCanvas('<svg viewBox="0 0 24 24"></svg>'),
    /viewBox="0 0 420 490"/,
  )
})

test('every tray icon is a small square RGBA PNG', async () => {
  for (const { source } of TRAY_ICON_ASSETS) {
    const png = renderTrayIcon(await readLogo(source))

    assert.deepEqual(
      pngHeader(png),
      {
        signature: '89504e470d0a1a0a',
        width: TRAY_ICON_SIZE,
        height: TRAY_ICON_SIZE,
        bitDepth: 8,
        colorType: 6,
      },
      source,
    )
    assert.ok(png.length < 20 * 1024, `${source} is ${png.length} bytes`)
  }
})

test('the cat fills the height and is centered across', async () => {
  const svg = squareCanvas(await readLogo('logo-white.svg'))
  const image = new Resvg(svg, {
    fitTo: { mode: 'width', value: TRAY_ICON_SIZE },
  }).render()
  const { pixels } = image
  const alpha = (x: number, y: number) => pixels[(y * image.width + x) * 4 + 3]

  let top = TRAY_ICON_SIZE
  let bottom = 0
  let left = TRAY_ICON_SIZE
  let right = 0
  for (let y = 0; y < TRAY_ICON_SIZE; y++) {
    for (let x = 0; x < TRAY_ICON_SIZE; x++) {
      if (alpha(x, y) === 0) continue
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
  }

  // Edge to edge vertically, about 13.7 px on either side, give or take
  // antialiasing: the size of the hand-exported icons it replaces.
  assert.equal(top, 0)
  assert.equal(bottom, TRAY_ICON_SIZE - 1)
  assert.ok(left >= 13 && left <= 14, `left edge at ${left}`)
  assert.ok(right >= 177 && right <= 178, `right edge at ${right}`)
})

test('the check finds missing and drifted icons', async (t) => {
  const outputDir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-tray-icons-'))
  t.after(() => rm(outputDir, { recursive: true, force: true }))
  const dirs = { sourceDir, outputDir }

  assert.deepEqual(
    await staleTrayIcons(dirs),
    TRAY_ICON_ASSETS.map(({ output }) => output),
  )

  await writeTrayIcons(dirs)
  assert.deepEqual(await staleTrayIcons(dirs), [])

  const tun = path.join(outputDir, 'tun.png')
  const png = await readFile(tun)
  png[png.length - 20] ^= 0xff
  await writeFile(tun, png)
  assert.deepEqual(await staleTrayIcons(dirs), ['tun.png'])
})
