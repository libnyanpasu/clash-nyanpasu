import { clearRevokedPrincipalState } from '@/components/auth/principal-marker'
import { getRuntime } from '@/services/runtime'
import { createDemoBackend } from '@nyanpasu/mock'
import { createQueryBindings, shouldRetryRpcQuery } from '@nyanpasu/query'
import { createDefaultRpcTransport, createRpcClient } from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryRpcQuery,
    },
  },
})

/** The in-page backend of the web demo; `null` in every other build. */
export const demoBackend =
  import.meta.env.VITE_NYANPASU_BACKEND === 'mock' ? createDemoBackend() : null

// The application composition root owns this webview's clients and adapters.
export const rpc = createRpcClient(
  demoBackend?.transport ??
    createDefaultRpcTransport(getRuntime(), {
      onUnauthorized: () => {
        rpc.dispose()
        clearRevokedPrincipalState(queryClient)
        window.location.replace('/login')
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
