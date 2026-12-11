import { CUSTOM_CSS_KV_KEY } from '@/hooks/use-custom-css'
import { demoBackend, rpc } from '@/services/rpc'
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

/** The custom CSS item the studio and `nyanpasu.theme.setCss` edit. */
export const STUDIO_CSS_ITEM_ID = 'studio'

type ThemePalette = Pick<
  ApplicationPreferencesPatch_Deserialize,
  'theme_color' | 'theme_variant' | 'theme_contrast_level'
>

async function readCustomCss(client: RpcClient): Promise<CustomCssState> {
  // Values are JSON text.
  const { value } = (await client.getStorageItem(CUSTOM_CSS_KV_KEY)) as {
    value: string | null
  }
  return value ? (JSON.parse(value) as CustomCssState) : EMPTY_CUSTOM_CSS_STATE
}

/** Writes through the backend, so the page applies it as a user's edit. */
async function writeCustomCss(
  client: RpcClient,
  change: (state: CustomCssState) => CustomCssState,
) {
  const next = change(await readCustomCss(client))
  await client.setStorageItem(CUSTOM_CSS_KV_KEY, JSON.stringify(next))
}

/** The theme part of the demo API, backed by the same storage and settings as the app. */
function createThemeApi(client: RpcClient) {
  return {
    /** Compiles `source` and applies it as the studio item. Rejects on a compile error. */
    setCss: async (source: string) => {
      const compiled = source ? await compileCustomCss(source) : ''
      await writeCustomCss(client, (state) =>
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
      writeCustomCss(client, (state) => ({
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
  /** Navigates the demo, such as `/main/proxies`. */
  navigate: (to: string) => void
}

/** The web demo's control surface for DevTools, agents and the theme studio. */
export function createDemoApi({
  backend,
  client = rpc,
  navigate,
}: InstallDemoOptions) {
  return {
    mock: createMockApi(backend),
    scenario: {
      list: () => [...DEMO_SCENARIOS],
      load: (scenario: DemoScenario, seed?: number) => {
        if (!DEMO_SCENARIOS.includes(scenario))
          throw new Error(`unknown scenario ${String(scenario)}`)
        backend.loadScenario(scenario, seed)
      },
    },
    theme: createThemeApi(client),
    router: { navigate: (to: string) => navigate(to) },
  }
}

export type DemoApi = ReturnType<typeof createDemoApi>

declare global {
  interface Window {
    /** The web demo's DevTools API; see `docs/spec/2026-12-11-web-demo-mock-backend`. */
    nyanpasu?: DemoApi
  }
}

/** Exposes `window.nyanpasu`, and serves the studio when framed by it. */
export function installDemo(navigate: InstallDemoOptions['navigate']) {
  if (!demoBackend) throw new Error('installDemo needs the web demo build')
  const api = createDemoApi({ backend: demoBackend, navigate })
  window.nyanpasu = api
  if (
    new URLSearchParams(window.location.search).get(EMBED_PARAM) === 'studio' &&
    window.parent !== window
  ) {
    // The studio is served from the same site as the demo.
    serveDemoBridge(api, {
      host: window,
      parent: window.parent,
      allowedOrigins: [window.location.origin],
    })
  }
  console.info(
    'Clash Nyanpasu web demo: try `nyanpasu.mock.missing()`, `nyanpasu.scenario.load("empty")` or `nyanpasu.theme.setCss("…")` in DevTools.',
  )
}
