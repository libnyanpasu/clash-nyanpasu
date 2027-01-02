import '@csstools/normalize.css/normalize.css'
import '@csstools/normalize.css/opinionated.css'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/index.css'
import '@/assets/styles/tailwind.css'
import { Profiler, type ProfilerOnRenderCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { commands, server } from 'vitest/browser'
import { bootstrapDemo } from '@/demo/bootstrap'
import { routeTree } from '@/route-tree.gen'
import { NAVIGATION_SECTIONS } from '@/utils/sections'
import {
  applyDocumentThemeMode,
  applyThemeStyle,
  getCachedTheme,
} from '@/utils/theme-cache'
import type { RuntimeInfo } from '@nyanpasu/platform'
import type { NavigationSection } from '@nyanpasu/rpc/types'
import { ThemeMode } from '@nyanpasu/theme'
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { createRulesFixture } from './fixtures/connections'
import { createProxiesFixture } from './fixtures/proxies'
import {
  measureFrames,
  onProfilerRender,
  summarize,
  traceForcedReflows,
  type FrameSample,
} from './measure'

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    label: 'main',
    isMinimized: async () => false,
    isMaximized: async () => false,
    isFullscreen: async () => false,
    show: async () => {},
    minimize: async () => {},
    maximize: async () => {},
    setAlwaysOnTop: async () => {},
    toggleMaximize: async () => {},
    theme: async () => 'light' as const,
    setTheme: async () => {},
    onThemeChanged: async () => () => {},
    close: async () => {},
    listen: async () => () => {},
    onResized: async () => () => {},
  }),
  WebviewWindow: class {},
}))

// Clicks every tab of the desktop navbar inside the real application shell
// (macos desktop runtime, DefaultNavbar, SectionWindowsProvider, AppContent
// and AnimatedOutletPreset) against realistic heavy proxy/rule/connection
// fixtures, and reports the frame drops and synchronous busy time of each
// section switch.

const env = import.meta.env
const GROUPS = Number(env.VITE_PERF_GROUPS ?? 24)
const NODES = Number(env.VITE_PERF_NODES ?? 800)
const RULES = Number(env.VITE_PERF_RULES ?? 2000)
const ROUNDS = Number(env.VITE_PERF_ROUNDS ?? 4)
const WARMUP = 1
const THROTTLE = Number(env.VITE_PERF_THROTTLE ?? 1)

declare module 'vitest/browser' {
  interface BrowserCommands {
    throttleCpu: (rate: number) => Promise<void>
  }
}

const macosDesktopRuntime: RuntimeInfo = {
  platform: { surface: 'desktop', clientOs: 'macos' },
  bridge: 'tauri',
}

let commits = 0
const onRender: ProfilerOnRenderCallback = (...args) => {
  commits += 1
  onProfilerRender(...args)
}

function tabButtonFor(
  container: HTMLElement,
  section: NavigationSection,
): HTMLElement {
  const navbar = container.querySelector('[data-slot="app-navbar"]')
  if (!navbar) {
    throw new Error('DefaultNavbar is not mounted')
  }

  const tabs = [...navbar.querySelectorAll<HTMLElement>('[role="tab"]')]
  const index = NAVIGATION_SECTIONS.indexOf(section)
  const tab = tabs[index]
  if (!tab) {
    throw new Error(`No navbar tab at index ${index} for ${section}`)
  }

  return tab
}

test(`switch across all desktop navbar tabs (${GROUPS} groups, ${NODES} nodes, ${RULES} rules)`, async ({
  onTestFinished,
}) => {
  if (env.VITE_PERF_TRACE_REFLOW) {
    traceForcedReflows()
  }

  applyDocumentThemeMode(ThemeMode.LIGHT)
  applyThemeStyle(getCachedTheme())

  const backend = bootstrapDemo()
  const proxiesFixture = createProxiesFixture({ groups: GROUPS, nodes: NODES })
  const rulesFixture = { rules: createRulesFixture(RULES) }

  backend.override('reportWindowReady', () => null)
  backend.override('getProxies', () => proxiesFixture)
  backend.override('getClashRules', () => rulesFixture)

  const router = createRouter({
    routeTree,
    context: { runtime: macosDesktopRuntime },
    defaultPreload: 'intent',
    history: createMemoryHistory({ initialEntries: ['/main/dashboard'] }),
  })

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    backend.dispose()
  })

  root.render(
    <Profiler id="app" onRender={onRender}>
      <RouterProvider router={router as never} />
    </Profiler>,
  )

  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="app-navbar"] [role="tab"]')
          .length,
      { timeout: 20_000 },
    )
    .toBe(NAVIGATION_SECTIONS.length)

  // Warm every destination once so lazy route chunks and queries are hot.
  for (const section of [
    ...NAVIGATION_SECTIONS.slice(1),
    'dashboard',
  ] as const) {
    tabButtonFor(container, section).click()
    await new Promise((resolve) => setTimeout(resolve, 450))
  }

  if (THROTTLE > 1) {
    await commands.throttleCpu(THROTTLE)
  }

  const samplesBySection = new Map<NavigationSection, FrameSample[]>()
  const commitsBySection = new Map<NavigationSection, number[]>()
  const sequence: readonly NavigationSection[] = [
    ...NAVIGATION_SECTIONS.slice(1),
    'dashboard',
  ]

  for (let round = 1; round <= ROUNDS; round++) {
    for (const section of sequence) {
      const tab = tabButtonFor(container, section)
      commits = 0
      const sample = await measureFrames(() => {
        tab.click()
      }, 650)

      const list = samplesBySection.get(section) ?? []
      list.push(sample)
      samplesBySection.set(section, list)

      const commitList = commitsBySection.get(section) ?? []
      commitList.push(commits)
      commitsBySection.set(section, commitList)
    }
  }

  const allMeasured: FrameSample[] = []
  let totalCommits = 0
  let totalActions = 0

  for (const section of sequence) {
    const measured = (samplesBySection.get(section) ?? []).slice(WARMUP)
    const measuredCommits = (commitsBySection.get(section) ?? []).slice(WARMUP)
    allMeasured.push(...measured)
    const avgCommits = Number(
      (
        measuredCommits.reduce((sum, count) => sum + count, 0) /
        measuredCommits.length
      ).toFixed(1),
    )
    totalCommits += measuredCommits.reduce((sum, count) => sum + count, 0)
    totalActions += measuredCommits.length

    console.log(
      `PERF_REPORT ${JSON.stringify({
        browser: server.browser,
        action: `nav:${section}`,
        avgCommits,
        ...summarize(measured),
      })}`,
    )
  }

  console.log(
    `PERF_REPORT ${JSON.stringify({
      browser: server.browser,
      action: 'nav:all',
      avgCommits: Number((totalCommits / totalActions).toFixed(1)),
      ...summarize(allMeasured),
    })}`,
  )
})
