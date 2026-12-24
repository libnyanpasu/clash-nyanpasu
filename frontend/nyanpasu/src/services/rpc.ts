import { clearRevokedPrincipalState } from '@/components/auth/principal-marker'
import { navigateToLogin } from '@/components/auth/session-exit'
import { detectRuntime } from '@nyanpasu/platform'
import { createQueryBindings, shouldRetryRpcQuery } from '@nyanpasu/query'
import { createDefaultRpcTransport, createRpcClient } from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryRpcQuery,
      // The desktop bridge is not a network, so being offline must not pause it.
      networkMode: detectRuntime().bridge === 'tauri' ? 'always' : 'online',
    },
  },
})

// The application composition root owns this webview's clients and adapters.
export const rpc = createRpcClient(
  createDefaultRpcTransport(undefined, {
    onUnauthorized: () => {
      rpc.dispose()
      clearRevokedPrincipalState(queryClient)
      navigateToLogin()
    },
  }),
)
export const { queries, mutations } = createQueryBindings(rpc)
export const commands = rpc
export const events = rpc.events

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    rpc.dispose()
    queryClient.clear()
  })
}
