// The WebAssembly build of `nyanpasu-theme`, which pages with no backend use,
// against the official package on settings the vector files do not list.
// `pnpm run ops gen theme-wasm` builds the module.
import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { Contrast, Hct } from '@material/material-color-utilities'
import type { ThemeRequest } from '../src'
import {
  argbOf,
  contrastRatio,
  generateTheme,
  hctOf,
  loadThemeWasmSync,
} from '../src/wasm'
import { mulberry32, oracleTheme, VARIANTS } from './mcu-oracle'

const random = mulberry32(0x1867c0)
const color = () => (0xff000000 | Math.floor(random() * 0x1000000)) >>> 0
const between = (min: number, max: number) => min + random() * (max - min)

beforeAll(async () => {
  loadThemeWasmSync(
    await readFile(
      new URL('../wasm/nyanpasu_theme_wasm_bg.wasm', import.meta.url),
    ),
  )
})

test('themes match', { timeout: 120_000 }, () => {
  const sources = [null, ...Array.from({ length: 40 }, color)]

  for (const source of sources) {
    for (const variant of VARIANTS) {
      for (const specVersion of ['2025', '2021'] as const) {
        const options: ThemeRequest = {
          source,
          variant,
          specVersion,
          contrastLevel: between(-1, 1),
        }

        expect(generateTheme(options), JSON.stringify(options)).toEqual(
          oracleTheme(options),
        )
      }
    }
  }
})

test('the picker channels match in both directions', () => {
  for (let index = 0; index < 5000; index++) {
    const argb = color()
    const expected = Hct.fromInt(argb)
    const { hue, chroma, tone } = hctOf(argb)

    expect(hue).toBeCloseTo(expected.hue, 9)
    expect(chroma).toBeCloseTo(expected.chroma, 9)
    expect(tone).toBeCloseTo(expected.tone, 9)

    const channels = {
      hue: between(0, 360),
      chroma: between(0, 160),
      tone: between(0, 100),
    }

    expect(argbOf(channels), JSON.stringify(channels)).toBe(
      Hct.from(channels.hue, channels.chroma, channels.tone).toInt(),
    )
  }
})

test('contrast ratios match', () => {
  for (let index = 0; index < 500; index++) {
    const [a, b] = [color(), color()]

    expect(contrastRatio(a, b)).toBeCloseTo(
      Contrast.ratioOfTones(Hct.fromInt(a).tone, Hct.fromInt(b).tone),
      9,
    )
  }
})
