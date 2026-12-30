import type { I18nLanguage_Serialize } from '@nyanpasu/rpc/types'
import type { MockRandom } from '../random'
import { createAppState, type AppState } from './app/state'
import { createClashState, type ClashState } from './clash/state'
import type { DemoScenario } from './scenario'

export interface DemoWorldOptions {
  /** Initial UI locale, seeded from the page's cached or browser language. */
  initialLanguage?: I18nLanguage_Serialize
}

/** Everything the demo backend owns; handlers read and change it. */
export interface DemoWorld {
  scenario: DemoScenario
  app: AppState
  clash: ClashState
}

export function createWorld(
  scenario: DemoScenario,
  options: DemoWorldOptions = {},
) {
  return (random: MockRandom, now: number): DemoWorld => ({
    scenario,
    app: createAppState(random, now, scenario, options.initialLanguage),
    clash: createClashState(random, now, scenario),
  })
}
