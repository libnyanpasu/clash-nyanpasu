import { clearRevokedPrincipalState } from '@/components/auth/principal-marker'
import { navigateToLogin } from '@/components/auth/session-exit'
import {
  getActiveDemoSession,
  setActiveDemoSession,
  type ActiveDemoSession,
} from '@/demo/session'
import { getRuntime } from '@/services/runtime'
import { createQueryBindings, shouldRetryRpcQuery } from '@nyanpasu/query'
import {
  createDefaultRpcTransport,
  createRpcClient,
  type RpcTransport,
} from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'

const isMockBuild = import.meta.env.VITE_NYANPASU_BACKEND === 'mock'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryRpcQuery,
      // In-process bridges (desktop Tauri and in-page mock demo) do not touch
      // the network, so being offline must not pause their queries.
      networkMode:
        isMockBuild || getRuntime().bridge === 'tauri' ? 'always' : 'online',
    },
  },
})

let activeTransport: RpcTransport | null = isMockBuild
  ? null
  : createDefaultRpcTransport(getRuntime(), {
      onUnauthorized: () => {
        rpc.dispose()
        clearRevokedPrincipalState(queryClient)
        navigateToLogin()
      },
    })

export function installDemoRpcSession(
  transport: RpcTransport,
  session: ActiveDemoSession,
) {
  activeTransport = transport
  setActiveDemoSession(session)
}

const requireTransport = (): RpcTransport => {
  if (!activeTransport) {
    throw new Error('Demo RPC transport accessed before bootstrapDemo()')
  }
  return activeTransport
}

// The application composition root owns this webview's clients and adapters.
export const rpc = createRpcClient({
  commands: {
    invoke: <T>(method: string, params?: Record<string, unknown>) =>
      requireTransport().commands.invoke<T>(method, params),
  },
  events: {
    listen: (event, callback) =>
      requireTransport().events.listen(event, callback),
    once: (event, callback) => requireTransport().events.once(event, callback),
    emit: (event, payload) => requireTransport().events.emit(event, payload),
    listenResync: (callback) =>
      requireTransport().events.listenResync(callback),
    dispose: () => activeTransport?.events.dispose(),
  },
  icons: {
    url: (request) => requireTransport().icons.url(request),
  },
})
export const { queries, mutations } = createQueryBindings(rpc)
export const commands = rpc
export const events = rpc.events

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    getActiveDemoSession()?.dispose()
    setActiveDemoSession(null)
    rpc.dispose()
    queryClient.clear()
  })
}
