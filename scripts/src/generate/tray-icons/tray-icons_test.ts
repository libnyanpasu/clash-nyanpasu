import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { Resvg } from '@resvg/resvg-js'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'
import {
  DOCK_ICON_CENTER,
  DOCK_ICON_SIZE,
  DOCK_ICON_TILE_INSET,
  dockOpticalCenter,
  EASTER_EGG_CANVAS,
  LOGO_EASTER_EGG_ASSETS,
  renderEasterEggDockIcon,
  renderEasterEggWindowIcon,
  renderTrayIcon,
  renderTrayIcons,
  squareCanvas,
  staleTrayIcons,
  TRAY_ICON_ASSETS,
  TRAY_ICON_SIZE,
  trayIconDirs,
  WINDOW_ICON_SIZE,
  writeTrayIcons,
} from './tray-icons.ts'

const dirs = trayIconDirs(WORKSPACE_ROOT)
const { sourceDir } = dirs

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

test('every easter egg has a window icon the size of the app icon', async () => {
  const rendered = await renderTrayIcons(dirs)

  for (const { name } of LOGO_EASTER_EGG_ASSETS) {
    const window = rendered.get(`easter-eggs/${name}.png`)
    assert.ok(window != null, name)
    assert.equal(pngHeader(window).width, WINDOW_ICON_SIZE)
    assert.equal(pngHeader(window).height, WINDOW_ICON_SIZE)
  }
})

test('every easter egg has a Dock icon on a rounded tile', async () => {
  const rendered = await renderTrayIcons(dirs)
  const inset = DOCK_ICON_TILE_INSET

  for (const { name } of LOGO_EASTER_EGG_ASSETS) {
    const dock = rendered.get(`easter-eggs/macos/${name}.png`)
    assert.ok(dock != null, name)
    assert.equal(pngHeader(dock).width, DOCK_ICON_SIZE)
    assert.equal(pngHeader(dock).height, DOCK_ICON_SIZE)

    const image = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${DOCK_ICON_SIZE}" height="${DOCK_ICON_SIZE}"><image href="data:image/png;base64,${dock.toString('base64')}" width="${DOCK_ICON_SIZE}" height="${DOCK_ICON_SIZE}"/></svg>`,
    ).render()
    const alpha = (x: number, y: number) =>
      image.pixels[(y * image.width + x) * 4 + 3]

    // The tile's corners are rounded off, and the margin around it is empty.
    assert.equal(alpha(inset + 2, inset + 2), 0, `${name} corner`)
    assert.equal(alpha(inset - 6, DOCK_ICON_SIZE / 2), 0, `${name} margin`)
    assert.equal(alpha(inset + 4, DOCK_ICON_SIZE / 2), 255, `${name} tile`)
  }
})

test('every Dock icon is centered down and stays on its tile', async () => {
  const rendered = await renderTrayIcons(dirs)
  const inset = DOCK_ICON_TILE_INSET
  const end = DOCK_ICON_SIZE - inset

  for (const { name } of LOGO_EASTER_EGG_ASSETS) {
    const dock = rendered.get(`easter-eggs/macos/${name}.png`)
    assert.ok(dock != null, name)
    const image = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${DOCK_ICON_SIZE}" height="${DOCK_ICON_SIZE}"><image href="data:image/png;base64,${dock.toString('base64')}" width="${DOCK_ICON_SIZE}" height="${DOCK_ICON_SIZE}"/></svg>`,
    ).render()

    // The art is whatever is not the white of the tile. `pixels` copies the
    // image on every read.
    const { pixels } = image
    let left = DOCK_ICON_SIZE
    let right = -1
    let top = DOCK_ICON_SIZE
    let bottom = -1
    for (let row = 0; row < image.height; row++) {
      for (let column = 0; column < image.width; column++) {
        const pixel = (row * image.width + column) * 4
        const ink =
          pixels[pixel + 3] === 255 &&
          (pixels[pixel] < 200 ||
            pixels[pixel + 1] < 200 ||
            pixels[pixel + 2] < 200)
        if (!ink) continue
        left = Math.min(left, column)
        right = Math.max(right, column)
        top = Math.min(top, row)
        bottom = Math.max(bottom, row)
      }
    }

    assert.ok(
      Math.abs((top + bottom) / 2 - DOCK_ICON_CENTER.y) <= 1,
      `${name} is centered down at ${(top + bottom) / 2}`,
    )
    assert.ok(
      left >= inset && right < end && top >= inset && bottom < end,
      `${name} stays on the tile`,
    )
  }
})

test('an accessory pulls the optical center part of the way', () => {
  const body = dockOpticalCenter({ left: 400, right: 600 })
  assert.equal(body, 507, 'an accessory on the body leaves its center')

  // The span of body and accessory is 303 to 875, centered at 589.
  assert.equal(dockOpticalCenter({ left: 500, right: 875 }), 548)
  assert.equal(dockOpticalCenter({ left: 303, right: 875 }), 548)
  // An accessory to the left pulls it left.
  assert.ok(dockOpticalCenter({ left: 200, right: 500 }) < 507)
})

test('every accessory stays inside the easter egg canvas', async () => {
  // Drawn on a canvas three times as large, the art must leave the border
  // empty: anything there would be cut off where the logo is shown.
  const { x, y, size } = EASTER_EGG_CANVAS
  for (const { name, accessory } of LOGO_EASTER_EGG_ASSETS) {
    const art = await readLogo(`easter-eggs/${accessory}`)
    const content = /<svg\b[^>]*>([\s\S]*)<\/svg>/.exec(art)?.[1] ?? ''
    const image = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${3 * size}" height="${3 * size}" viewBox="${x - size} ${y - size} ${3 * size} ${3 * size}"><g color="#000">${content}</g></svg>`,
    ).render()
    const { pixels, width } = image

    let inside = 0
    for (let row = 0; row < image.height; row++) {
      for (let column = 0; column < width; column++) {
        if (pixels[(row * width + column) * 4 + 3] === 0) continue
        const within =
          column >= size && column < 2 * size && row >= size && row < 2 * size
        assert.ok(within, `${name} draws outside the canvas`)
        inside++
      }
    }
    assert.ok(inside > 0, `${name} draws nothing`)
  }
})

test('the Christmas window icon is the original Christmas icon', async () => {
  const side = 128
  // Both scaled down alike, so antialiasing differs only at the edges.
  const pixelsOf = (png: Buffer) =>
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><image href="data:image/png;base64,${png.toString('base64')}" width="${side}" height="${side}"/></svg>`,
    ).render().pixels
  const original = pixelsOf(
    await readFile(path.join(sourceDir, 'logo-christmas.png')),
  )
  const generated = pixelsOf(
    renderEasterEggWindowIcon(
      await readLogo('logo.svg'),
      await readLogo('easter-eggs/christmas-hat.svg'),
    ),
  )

  let differing = 0
  for (let pixel = 0; pixel < side * side; pixel++) {
    const opaque = (pixels: Buffer) => pixels[pixel * 4 + 3] > 127
    if (opaque(original) !== opaque(generated)) differing++
  }
  assert.ok(
    differing / (side * side) < 0.02,
    `${differing} of ${side * side} pixels differ`,
  )
})

test('the check finds missing and drifted icons', async (t) => {
  const outputDir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-tray-icons-'))
  t.after(() => rm(outputDir, { recursive: true, force: true }))
  const scratch = { ...dirs, outputDir }

  assert.deepEqual(await staleTrayIcons(scratch), [
    ...(await renderTrayIcons(dirs)).keys(),
  ])

  await writeTrayIcons(scratch)
  assert.deepEqual(await staleTrayIcons(scratch), [])

  const tun = path.join(outputDir, 'tray/cat/tun.png')
  const png = await readFile(tun)
  png[png.length - 20] ^= 0xff
  await writeFile(tun, png)
  assert.deepEqual(await staleTrayIcons(scratch), ['tray/cat/tun.png'])
})
