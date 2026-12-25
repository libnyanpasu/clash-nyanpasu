import type { RuntimeInfo } from '@nyanpasu/platform'
import { Channel } from '@tauri-apps/api/core'
import { createClosedStreamProbe, type AuthProbe } from './auth-probe'
import { withClientId } from './client-id'

export interface ConnectionDetailsRpc<T> {
  subscribe(channel: Channel<T>): Promise<unknown>
  unsubscribe(id: unknown): Promise<unknown>
  /** The latest frame, for a bridge without streams; `null` before the first sample. */
  query(): Promise<T | null>
}

/** Well inside the ten seconds one query keeps the backend preparing frames. */
const POLL_INTERVAL_MS = 2_000

export interface ConnectionDetailsCallbacks<T> {
  onOpen: () => void
  onMessage: (message: T) => void
  onError: (error: unknown) => void
}

export interface ConnectionDetailsTransport<T> {
  listen(callbacks: ConnectionDetailsCallbacks<T>): () => void
}

export interface ConnectionDetailsTransportOptions {
  /** Probes credentials when the stream closes for good, to detect `401`. */
  probeAuth?: AuthProbe
}

/** Asks for the latest frame while the page is visible; a failed poll is retried. */
function pollConnectionDetails<T>(
  query: () => Promise<T | null>,
  { onOpen, onMessage, onError }: ConnectionDetailsCallbacks<T>,
): () => void {
  let disposed = false
  let polling = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const poll = async () => {
    clearTimeout(timer)
    if (disposed || polling || document.visibilityState === 'hidden') return

    polling = true
    try {
      const frame = await query()
      if (!disposed && frame !== null) onMessage(frame)
    } catch (error) {
      if (!disposed) onError(error)
    } finally {
      polling = false
      if (!disposed) timer = setTimeout(poll, POLL_INTERVAL_MS)
    }
  }

  document.addEventListener('visibilitychange', poll)
  onOpen()
  poll()

  return () => {
    disposed = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', poll)
  }
}

/** Selects the dedicated connection stream from the same runtime facts as RPC. */
export function createConnectionDetailsTransport<T>(
  runtime: RuntimeInfo,
  rpc: ConnectionDetailsRpc<T>,
  options: ConnectionDetailsTransportOptions = {},
): ConnectionDetailsTransport<T> {
  const probeClosedStream = createClosedStreamProbe(options.probeAuth)

  return {
    listen({ onOpen, onMessage, onError }) {
      if (runtime.bridge === 'luci') {
        return pollConnectionDetails(() => rpc.query(), {
          onOpen,
          onMessage,
          onError,
        })
      }

      if (runtime.platform.surface === 'browser') {
        const source = new EventSource(
          withClientId('/bridge/connection-details'),
        )
        source.onopen = onOpen
        source.onmessage = (event) => {
          try {
            onMessage(JSON.parse(event.data) as T)
          } catch (error) {
            console.error('failed to decode connection details:', error)
            onError(error)
          }
        }
        source.onerror = (event) => {
          probeClosedStream(source)
          onError(event)
        }
        return () => source.close()
      }

      if (runtime.bridge !== 'tauri') {
        onError(new Error('No connection details transport is available'))
        return () => {}
      }

      let disposed = false
      let subscriptionId: unknown
      const channel = new Channel<T>()
      channel.onmessage = (message) => {
        if (!disposed) onMessage(message)
      }
      const unsubscribe = (id: unknown) => {
        rpc.unsubscribe(id).catch((error: unknown) => {
          console.error('failed to unsubscribe from connection details:', error)
        })
      }
      rpc
        .subscribe(channel)
        .then((id) => {
          if (disposed) {
            unsubscribe(id)
            return
          }
          subscriptionId = id
        })
        .catch((error: unknown) => {
          console.error('failed to subscribe to connection details:', error)
          if (!disposed) onError(error)
        })

      return () => {
        disposed = true
        if (subscriptionId !== undefined) unsubscribe(subscriptionId)
      }
    },
  }
}
