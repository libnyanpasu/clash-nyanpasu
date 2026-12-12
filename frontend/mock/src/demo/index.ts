import { createMockBackend, type MockBackend } from '../backend'
import { appHandlers } from './app/handlers'
import { clashHandlers } from './clash/handlers'
import {
  clashStreams,
  createDemoConnectionDetailsTransport,
} from './clash/streams'
import type { DemoScenario } from './scenario'
import { createWorld, type DemoWorld } from './world'

export { DEMO_SCENARIOS, type DemoScenario } from './scenario'
export type { DemoWorld } from './world'

export interface DemoBackendOptions {
  scenario?: DemoScenario
  seed?: number
}

export interface DemoBackend extends MockBackend<DemoWorld> {
  /** Replaces the world with a scenario's sample data. */
  loadScenario: (scenario: DemoScenario, seed?: number) => void
}

/** The backend the web demo runs on: sample data behind every page. */
export function createDemoBackend(
  options: DemoBackendOptions = {},
): DemoBackend {
  const backend = createMockBackend<DemoWorld>({
    createWorld: createWorld(options.scenario ?? 'default'),
    handlers: { ...appHandlers, ...clashHandlers },
    streams: clashStreams,
    connectionDetails: createDemoConnectionDetailsTransport,
    seed: options.seed,
  })
  return {
    ...backend,
    loadScenario: (scenario, seed) =>
      backend.reset(createWorld(scenario), seed),
  }
}
