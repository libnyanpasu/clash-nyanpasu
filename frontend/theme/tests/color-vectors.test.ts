// The oracle of the Rust color port in `backend/nyanpasu-color`: every vector
// file is written from `@material/material-color-utilities` and the Rust tests
// read the same files. A mismatch here means the package changed, so the port
// has to follow before the files are regenerated with `vitest -u`.
import { expect, test } from 'vitest'
import {
  argbFromHex,
  Blend,
  Contrast,
  Hct,
  hexFromArgb,
  TonalPalette,
} from '@material/material-color-utilities'

const FIXTURES = '../../../backend/nyanpasu-color/tests/fixtures'

const hex = (argb: number) => hexFromArgb(argb).slice(1)

const HUES = [
  ...Array.from({ length: 30 }, (_, index) => index * 12),
  105,
  110,
  115,
  124.9,
  359.9,
]
const CHROMAS = [0, 4, 16, 36, 48, 84, 120, 200]
const TONES = [0, 1, 5, 10, 25, 40, 50, 60, 75, 90, 95, 98, 99, 99.5, 100]
const CHANNELS = [0, 51, 102, 153, 204, 255]

test('HCT vectors', async () => {
  const lines: string[] = []

  for (const hue of HUES) {
    for (const chroma of CHROMAS) {
      for (const tone of TONES) {
        const argb = Hct.from(hue, chroma, tone).toInt()

        lines.push(`solve ${hue} ${chroma} ${tone} ${hex(argb)}`)
      }
    }
  }

  for (const red of CHANNELS) {
    for (const green of CHANNELS) {
      for (const blue of CHANNELS) {
        const argb = (0xff000000 | (red << 16) | (green << 8) | blue) >>> 0
        const { hue, chroma, tone } = Hct.fromInt(argb)

        lines.push(`read ${hex(argb)} ${hue} ${chroma} ${tone}`)
      }
    }
  }

  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
    `${FIXTURES}/hct.txt`,
  )
})

test('tonal palette, harmonize and contrast vectors', async () => {
  const lines: string[] = []

  // Tone 99 of a yellow palette is the average of its neighbors.
  for (const hue of [30, 104, 105, 115, 124, 125, 260]) {
    const palette = TonalPalette.fromHueAndChroma(hue, 40)

    for (const tone of [0, 40, 98, 99, 100]) {
      lines.push(`tone ${hue} 40 ${tone} ${hex(palette.tone(tone))}`)
    }
  }

  const colors = [
    '#4caf50',
    '#ff9800',
    '#3e64a7',
    '#a73e3e',
    '#808080',
    '#ff008b',
  ]

  for (const design of colors) {
    for (const source of colors) {
      const argb = Blend.harmonize(argbFromHex(design), argbFromHex(source))

      lines.push(`harmonize ${design.slice(1)} ${source.slice(1)} ${hex(argb)}`)
    }
  }

  for (const toneA of [-10, 0, 25, 49, 50, 75, 100, 110]) {
    for (const toneB of [0, 40, 60, 100]) {
      lines.push(
        `ratio ${toneA} ${toneB} ${Contrast.ratioOfTones(toneA, toneB)}`,
      )
    }
  }

  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
    `${FIXTURES}/primitives.txt`,
  )
})
