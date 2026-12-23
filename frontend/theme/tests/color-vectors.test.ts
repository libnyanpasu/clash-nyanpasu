// The oracle of the Rust color port in `backend/nyanpasu-color`: every vector
// file is written from `@material/material-color-utilities` and the Rust tests
// read the same files. A mismatch here means the package changed, so the port
// has to follow before the files are regenerated with `vitest -u`.
import { expect, test, vi } from 'vitest'
import {
  argbFromHex,
  Blend,
  Contrast,
  Hct,
  hexFromArgb,
  QuantizerCelebi,
  Score,
  TonalPalette,
} from '@material/material-color-utilities'
import {
  createTheme,
  getSyntaxColors,
  THEME_COLOR_ROLES,
  ThemeMode,
  type ThemeSpecVersion,
  type ThemeVariant,
} from '../src'

const FIXTURES = '../../../backend/nyanpasu-color/tests/fixtures'
const THEME_FIXTURES = '../../../backend/nyanpasu-theme/tests/fixtures'

const hex = (argb: number) => hexFromArgb(argb).slice(1)
// The Rust side names variants and roles in PascalCase.
const pascal = (name: string) => name[0].toUpperCase() + name.slice(1)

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

const VARIANTS: ThemeVariant[] = [
  'tonalSpot',
  'expressive',
  'fidelity',
  'content',
  'neutral',
  'monochrome',
  'vibrant',
  'rainbow',
  'fruitSalad',
]
// The other variants fall back to 2021, which the 2025 rows already cover.
const HAS_2025: ThemeVariant[] = [
  'tonalSpot',
  'neutral',
  'vibrant',
  'expressive',
]
const SEEDS = [
  // The default, which is also a blue hue.
  '#1867c0',
  '#808080',
  '#000000',
  '#ffffff',
  '#ff0000',
  // Yellow, cyan and a disliked dark yellow-green.
  '#ffff00',
  '#00897b',
  '#7a6a00',
  // A hue that rounds to 360.
  '#ff008b',
]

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

test('dynamic scheme vectors', { timeout: 60_000 }, async () => {
  const lines = [`roles ${THEME_COLOR_ROLES.map(pascal).join(' ')}`]

  const add = (seed: string, contrasts: number[]) => {
    for (const variant of VARIANTS) {
      const specVersions: ThemeSpecVersion[] = HAS_2025.includes(variant)
        ? ['2025', '2021']
        : ['2025']

      for (const specVersion of specVersions) {
        for (const contrastLevel of contrasts) {
          const { schemes } = createTheme(seed, {
            variant,
            specVersion,
            contrastLevel,
          }).palette

          for (const mode of ['light', 'dark'] as const) {
            const colors = THEME_COLOR_ROLES.map((role) =>
              hex(schemes[mode][role]),
            )

            lines.push(
              `${seed.slice(1)} ${pascal(variant)} ${pascal(mode)} ${specVersion} ${contrastLevel} ${colors.join(' ')}`,
            )
          }
        }
      }
    }
  }

  for (const seed of SEEDS) {
    add(seed, [0])
  }

  // The contrast curves depend on the variant far more than on the seed, so
  // the other levels, between and at the curves' points, take three seeds.
  for (const seed of ['#1867c0', '#ffff00', '#ff008b']) {
    add(seed, [-1, -0.5, 0.25, 0.5, 0.75, 1])
  }

  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
    `${FIXTURES}/scheme.txt`,
  )
})

// The Rust quantizer replaces `Math.random` with this generator.
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const argbText = (argb: number) => (argb >>> 0).toString(16).padStart(8, '0')

function quantize(pixels: number[], maxColors: number) {
  const random = vi
    .spyOn(Math, 'random')
    .mockImplementation(mulberry32(0x42688))

  try {
    return QuantizerCelebi.quantize(pixels, maxColors)
  } finally {
    random.mockRestore()
  }
}

// Images as pixel lists, built from a generator of their own.
function images() {
  const random = mulberry32(1)
  const channel = () => Math.floor(random() * 256)
  const opaque = (red: number, green: number, blue: number) =>
    (0xff000000 | (red << 16) | (green << 8) | blue) >>> 0
  const repeat = <T>(length: number, value: (index: number) => T) =>
    Array.from({ length }, (_, index) => value(index))

  const noise = repeat(900, () => opaque(channel(), channel(), channel()))
  const centers = [
    [200, 40, 40],
    [40, 200, 40],
    [40, 40, 200],
    [220, 200, 40],
    [128, 128, 128],
  ]
  const blobs = repeat(600, (index) => {
    const center = centers[index % centers.length]
    const [red, green, blue] = center.map(
      (value) => value + Math.floor(random() * 25) - 12,
    )
    return opaque(red, green, blue)
  })

  return [
    { pixels: repeat(40, (i) => [0xffff0000, 0xff00ff00, 0xff0000ff][i % 3]) },
    { pixels: repeat(20, () => 0xff3e64a7) },
    { pixels: repeat(64, (i) => opaque(i * 4, i * 4, i * 4)) },
    // More distinct colors than clusters.
    { pixels: noise },
    { pixels: blobs },
    // Translucent pixels seed no boxes but are still clustered.
    { pixels: repeat(30, (i) => (i % 2 ? 0x803e64a7 : 0xffa73e3e)) },
    // No opaque pixel: the clusters start at random.
    { pixels: repeat(30, (i) => (i % 3 ? 0x803e64a7 : 0x40a73e3e)) },
    { pixels: [] as number[] },
  ]
}

test('quantize and score vectors', async () => {
  const quantized: string[] = []
  const scored: string[] = []

  const addScore = (
    population: Map<number, number>,
    desired: number,
    fallback: number | undefined,
    filter: boolean,
  ) => {
    const colors = Score.score(population, {
      desired,
      fallbackColorARGB: fallback,
      filter,
    }).filter((color) => color !== undefined)

    scored.push(
      [
        'score',
        desired,
        fallback === undefined ? 'none' : argbText(fallback),
        filter,
        ...[...population].map(([argb, count]) => `${argbText(argb)}:${count}`),
        '=>',
        ...colors.map(argbText),
      ].join(' '),
    )
  }

  for (const { pixels } of images()) {
    for (const maxColors of [1, 4, 128]) {
      const result = quantize(pixels, maxColors)

      quantized.push(
        [
          'quantize',
          maxColors,
          ...pixels.map(argbText),
          '=>',
          ...[...result].map(([argb, count]) => `${argbText(argb)}:${count}`),
        ].join(' '),
      )
      addScore(result, 4, 0xff4285f4, true)
    }
  }

  // Hues close together, so that the required distance between them has to
  // shrink before enough colors are found.
  const crowded = new Map(
    Array.from({ length: 12 }, (_, i) => [
      Hct.from(20 + i * 9, 60, 50).toInt(),
      100 - i,
    ]),
  )
  const spread = new Map(
    Array.from({ length: 12 }, (_, i) => [
      Hct.from(i * 30, i * 10, 55).toInt(),
      i === 0 ? 1 : i * 7,
    ]),
  )
  const grays = new Map([
    [0xff101010, 5],
    [0xff808080, 9],
  ])

  for (const population of [crowded, spread, grays, new Map()]) {
    for (const desired of [1, 4, 7]) {
      addScore(population, desired, 0xff4285f4, true)
      addScore(population, desired, undefined, false)
    }
  }
  addScore(grays, 4, undefined, true)

  await expect(`${[...quantized, ...scored].join('\n')}\n`).toMatchFileSnapshot(
    `${FIXTURES}/quantize.txt`,
  )
})

test('theme and syntax color vectors', async () => {
  // The object the web UI passes around, to pin the Rust serialization to it.
  const { palette } = createTheme('#1867c0')

  await expect(`${JSON.stringify(palette)}\n`).toMatchFileSnapshot(
    `${THEME_FIXTURES}/theme.txt`,
  )

  const lines: string[] = []

  for (const seed of SEEDS) {
    for (const variant of ['tonalSpot', 'vibrant', 'monochrome'] as const) {
      const theme = createTheme(seed, { variant }).palette

      for (const mode of [ThemeMode.LIGHT, ThemeMode.DARK] as const) {
        const colors = Object.values(getSyntaxColors(theme, mode))

        lines.push(
          [seed, pascal(variant), pascal(mode), ...colors]
            .map((field) => field.replace('#', ''))
            .join(' '),
        )
      }
    }
  }

  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
    `${THEME_FIXTURES}/syntax.txt`,
  )
})
