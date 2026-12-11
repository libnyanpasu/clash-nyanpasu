import { createMockBackend, type MockBackend } from '../backend'
import { metaHandlers } from './handlers/meta'
import { createDefaultWorld, type DemoWorld } from './world'

export type { DemoWorld } from './world'

export interface DemoBackendOptions {
  seed?: number
}

/** The backend the web demo runs on: sample data behind every page. */
export function createDemoBackend(
  options: DemoBackendOptions = {},
): MockBackend<DemoWorld> {
  return createMockBackend<DemoWorld>({
    createWorld: createDefaultWorld,
    handlers: {
      ...metaHandlers,
    },
    seed: options.seed,
  })
}
