import type { MockRandom } from '../random'
import { createAppState, type AppState } from './app/state'
import { createClashState, type ClashState } from './clash/state'
import type { DemoScenario } from './scenario'

/** Everything the demo backend owns; handlers read and change it. */
export interface DemoWorld {
  scenario: DemoScenario
  app: AppState
  clash: ClashState
}

export function createWorld(scenario: DemoScenario) {
  return (random: MockRandom, now: number): DemoWorld => ({
    scenario,
    app: createAppState(random, now, scenario),
    clash: createClashState(random, now, scenario),
  })
}
