import type { RpcEventCallback, RpcEventTransport } from '@nyanpasu/rpc'

/** Starts a stream when its event gains a listener; the result stops it. */
export type DemandStream = () => () => void

export interface MockEventBus {
  transport: RpcEventTransport
  /** Delivers `payload` to the listeners of `name`, as a backend event would. */
  publish: (name: string, payload: unknown) => void
  /** Asks every subscriber to refetch, as after a reconnect. */
  resync: () => void
  /** Runs `stream` while `name` has listeners. */
  onDemand: (name: string, stream: DemandStream) => void
  listenerCount: (name: string) => number
  dispose: () => void
}

/** An in-memory event transport whose streams run only while observed. */
export function createMockEventBus(): MockEventBus {
  const listeners = new Map<string, Set<RpcEventCallback<unknown>>>()
  const resyncListeners = new Set<() => void>()
  const streams = new Map<string, DemandStream>()
  const running = new Map<string, () => void>()
  let sequence = 0
  let disposed = false

  const startIfObserved = (name: string) => {
    const stream = streams.get(name)
    if (!stream || running.has(name) || !listeners.get(name)?.size) return
    running.set(name, stream())
  }

  const stopIfIdle = (name: string) => {
    if (listeners.get(name)?.size) return
    running.get(name)?.()
    running.delete(name)
  }

  const listen = <T>(name: string, callback: RpcEventCallback<T>) => {
    if (disposed) return Promise.resolve(() => {})
    let callbacks = listeners.get(name)
    if (!callbacks) listeners.set(name, (callbacks = new Set()))
    const listener = callback as RpcEventCallback<unknown>
    callbacks.add(listener)
    startIfObserved(name)
    let active = true
    return Promise.resolve(() => {
      if (!active) return
      active = false
      callbacks.delete(listener)
      if (!callbacks.size) listeners.delete(name)
      stopIfIdle(name)
    })
  }

  const publish = (name: string, payload: unknown) => {
    if (disposed) return
    const id = sequence++
    for (const callback of Array.from(listeners.get(name) ?? [])) {
      callback({ event: name, id, payload })
    }
  }

  const transport: RpcEventTransport = {
    listen,
    once: <T>(name: string, callback: RpcEventCallback<T>) => {
      let stop: (() => void) | undefined
      return listen<T>(name, (event) => {
        stop?.()
        callback(event)
      }).then((unlisten) => {
        stop = unlisten
        return unlisten
      })
    },
    emit: async (name, payload) => publish(name, payload),
    listenResync: (callback) => {
      if (disposed) return () => {}
      resyncListeners.add(callback)
      return () => resyncListeners.delete(callback)
    },
    dispose: () => dispose(),
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const stop of running.values()) stop()
    running.clear()
    listeners.clear()
    resyncListeners.clear()
  }

  return {
    transport,
    publish,
    resync: () => {
      for (const callback of Array.from(resyncListeners)) callback()
    },
    onDemand: (name, stream) => {
      streams.set(name, stream)
      startIfObserved(name)
    },
    listenerCount: (name) => listeners.get(name)?.size ?? 0,
    dispose,
  }
}
