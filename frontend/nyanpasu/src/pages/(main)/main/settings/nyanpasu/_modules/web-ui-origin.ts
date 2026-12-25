import { useRuntime } from '@nyanpasu/platform/react'
import { useRemoteAccess } from '@nyanpasu/query'

/**
 * The origin at which the router's own HTTPS server answers the visitor of a LuCI page: the host
 * LuCI was opened at, with the server's port. `location.hostname` keeps the brackets of an IPv6
 * address.
 */
export const routerWebUiOrigin = (port: number) =>
  `https://${window.location.hostname}:${port}`

/**
 * The origin this caller's programs reach the HTTP server at, or `null` while none can: the
 * reported loopback one in the desktop app, the router's own in a LuCI dialog, which LuCI served,
 * and otherwise the one the page was loaded from.
 */
export function useHttpServerOrigin(): string | null {
  const { platform, bridge } = useRuntime()
  const { status, http } = useRemoteAccess()

  if (bridge === 'luci') {
    const port = status.data?.enabled ? status.data.port : null
    const reachable = http?.listen != null && http.listen !== 'local'
    return port != null && reachable ? routerWebUiOrigin(port) : null
  }

  const reported = status.data?.url ?? null
  return platform.surface === 'desktop' || reported == null
    ? reported
    : window.location.origin
}
