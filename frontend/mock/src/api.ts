import type { MockBackend, MockOverride } from './backend'

/** The `nyanpasu.mock` part of the DevTools API: direct access to the backend. */
export interface MockApi<W> {
  /** A copy of the current world. */
  state: () => W
  /** Changes the world in place, then asks every subscriber to refetch. */
  patch: (change: (world: W) => void) => void
  call: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  emit: (event: string, payload: unknown) => void
  override: (method: string, handler: MockOverride<W>) => () => void
  missing: () => string[]
  log: (enabled: boolean) => void
}

export function createMockApi<W>(backend: MockBackend<W>): MockApi<W> {
  return {
    state: () => structuredClone(backend.context.world),
    patch: (change) => {
      change(backend.context.world)
      backend.resync()
    },
    call: backend.call,
    emit: backend.publish,
    override: backend.override,
    missing: backend.missing,
    log: backend.log,
  }
}
