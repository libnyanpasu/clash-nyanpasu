import { CUSTOM_CSS_KV_KEY } from '@/hooks/use-custom-css'
import { rpc } from '@/services/rpc'
import { compileCustomCss } from '@/utils/custom-css-compiler'
import {
  addItem,
  EMPTY_CUSTOM_CSS_STATE,
  updateItem,
  type CustomCssState,
} from '@/utils/custom-css-items'
import {
  createMockApi,
  DEMO_SCENARIOS,
  type DemoBackend,
  type DemoScenario,
} from '@nyanpasu/mock'
import { serveDemoBridge } from '@nyanpasu/mock/protocol'
import type { RpcClient } from '@nyanpasu/rpc'
import type {
  ApplicationPreferencesPatch_Deserialize,
  ThemeMode,
} from '@nyanpasu/rpc/types'
import { EMBED_PARAM } from './runtime'
import {
  loadDemoVersions,
  resolveDemoSiteRoot,
  versionEntryUrl,
} from './versions'

/** The custom CSS item Theme Studio and `nyanpasu.theme.setCss` edit. */
export const STUDIO_CSS_ITEM_ID = 'studio'

type ThemePalette = Pick<
  ApplicationPreferencesPatch_Deserialize,
  'theme_color' | 'theme_variant' | 'theme_contrast_level'
>

async function readCustomCss(client: RpcClient): Promise<CustomCssState> {
  const { value } = (await client.getStorageItem(CUSTOM_CSS_KV_KEY)) as {
    value: string | null
  }
  return value ? (JSON.parse(value) as CustomCssState) : EMPTY_CUSTOM_CSS_STATE
}

/**
 * Creates a theme API whose KV read-modify-write mutations are serialized
 * through a promise queue so concurrent `setCss` and `setPresets` calls on
 * bridge `ready` never clobber each other.
 */
function createThemeApi(client: RpcClient) {
  let writeQueue: Promise<void> = Promise.resolve()

  const enqueueWrite = (
    change: (state: CustomCssState) => CustomCssState,
  ): Promise<void> => {
    const nextOp = writeQueue.then(async () => {
      const next = change(await readCustomCss(client))
      await client.setStorageItem(CUSTOM_CSS_KV_KEY, JSON.stringify(next))
    })
    // Keep the queue alive even if an earlier write rejected.
    writeQueue = nextOp.catch(() => {})
    return nextOp
  }

  return {
    /** Compiles `source` and applies it as the Studio item; rejects on compile errors. */
    setCss: async (source: string) => {
      const compiled = source ? await compileCustomCss(source) : ''
      await enqueueWrite((state) =>
        state.items.some((item) => item.id === STUDIO_CSS_ITEM_ID)
          ? updateItem(state, STUDIO_CSS_ITEM_ID, { source, compiled })
          : addItem(state, {
              id: STUDIO_CSS_ITEM_ID,
              name: 'Studio',
              enabled: true,
              source,
              compiled,
            }),
      )
    },
    /** Enables exactly the bundled presets in `ids`. */
    setPresets: (ids: string[]) =>
      enqueueWrite((state) => ({
        ...state,
        enabledPresets: [...ids],
      })),
    setPalette: async (palette: ThemePalette) => {
      await client.patchAppConfig(palette)
    },
    setMode: async (mode: ThemeMode) => {
      await client.patchAppConfig({ theme_mode: mode })
    },
  }
}

export interface InstallDemoOptions {
  backend: DemoBackend
  client?: RpcClient
  /** Current route pathname, used to skip redundant `router.navigate` pushes. */
  currentPathname?: () => string
  /** Navigates the demo router to `to` (e.g. `/main/proxies`). */
  navigate: (to: string) => void
  /** Current version identifier baked into this build. */
  versionId?: string
}

/** Control surface exposed on `window.nyanpasu` for DevTools, tests, and Studio. */
export function createDemoApi({
  backend,
  client = rpc,
  currentPathname,
  navigate,
  versionId = typeof DEMO_VERSION_ID !== 'undefined'
    ? DEMO_VERSION_ID
    : 'nightly',
}: InstallDemoOptions) {
  return {
    mock: createMockApi(backend),
    scenario: {
      list: () => [...DEMO_SCENARIOS],
      load: (scenario: DemoScenario, seed?: number) => {
        if (!DEMO_SCENARIOS.includes(scenario)) {
          throw new Error(`unknown scenario ${String(scenario)}`)
        }
        backend.loadScenario(scenario, seed)
      },
    },
    theme: createThemeApi(client),
    router: {
      navigate: (to: string) => {
        if (currentPathname?.() === to) return
        navigate(to)
      },
    },
    versions: {
      current: () => versionId,
      list: () => loadDemoVersions(),
      urlFor: async (id: string) => {
        const manifest = await loadDemoVersions()
        const entry = manifest.versions.find((v) => v.id === id)
        if (!entry) throw new Error(`unknown demo version ${id}`)
        const root = resolveDemoSiteRoot(window.location.href)
        const target = versionEntryUrl(root, entry)
        target.search = window.location.search
        target.hash = window.location.hash
        return target.href
      },
    },
  }
}

export type DemoApi = ReturnType<typeof createDemoApi>

declare global {
  interface Window {
    /** DevTools and Theme Studio automation API for the web demo build. */
    nyanpasu?: DemoApi
  }
}

/** Installs `window.nyanpasu` and starts the `postMessage` server when embedded in Studio. */
export function installDemo(
  backend: DemoBackend,
  options: Pick<InstallDemoOptions, 'currentPathname' | 'navigate'>,
) {
  const api = createDemoApi({
    backend,
    currentPathname: options.currentPathname,
    navigate: options.navigate,
  })
  window.nyanpasu = api
  if (
    new URLSearchParams(window.location.search).get(EMBED_PARAM) === 'studio' &&
    window.parent !== window
  ) {
    serveDemoBridge(api, {
      host: window,
      parent: window.parent,
      allowedOrigins: [window.location.origin],
    })
  }
  console.info(
    'Clash Nyanpasu web demo: try `nyanpasu.mock.missing()`, `nyanpasu.scenario.load("empty")`, `nyanpasu.versions.list()`, or `nyanpasu.theme.setCss("…")` in DevTools.',
  )
}
