import type { I18nLanguage_Serialize } from '@nyanpasu/rpc/types'
import { createMockBackend, type MockBackend } from '../backend'
import { appHandlers } from './app/handlers'
import { createDemoDescribeSnapshot } from './app/meta'
import { clashHandlers } from './clash/handlers'
import {
  clashStreams,
  createDemoConnectionDetailsTransport,
} from './clash/streams'
import type { DemoScenario } from './scenario'
import { createWorld, type DemoWorld, type DemoWorldOptions } from './world'

export { createDemoDescribeSnapshot }
export { DEMO_SCENARIOS, type DemoScenario } from './scenario'
export type { DemoWorld, DemoWorldOptions }

export interface DemoBackendOptions {
  scenario?: DemoScenario
  seed?: number
  initialLanguage?: I18nLanguage_Serialize
}

export interface DemoBackend extends MockBackend<DemoWorld> {
  /** Replaces the world with a scenario's sample data. */
  loadScenario: (scenario: DemoScenario, seed?: number) => void
}

/** The backend the web demo runs on: sample data behind every page. */
export function createDemoBackend(
  options: DemoBackendOptions = {},
): DemoBackend {
  const worldOptions: DemoWorldOptions = {
    initialLanguage: options.initialLanguage,
  }
  const backend = createMockBackend<DemoWorld>({
    createWorld: createWorld(options.scenario ?? 'default', worldOptions),
    handlers: { ...appHandlers, ...clashHandlers },
    streams: clashStreams,
    connectionDetails: createDemoConnectionDetailsTransport,
    seed: options.seed,
  })
  return {
    ...backend,
    loadScenario: (scenario, seed) =>
      backend.reset(createWorld(scenario, worldOptions), seed),
  }
}
