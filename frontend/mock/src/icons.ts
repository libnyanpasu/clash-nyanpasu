import type { RpcIconTransport } from '@nyanpasu/rpc'

// The app logo shape in a neutral tone; tray and widget previews only need a picture.
const PLACEHOLDER_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#3e64a7"/><circle cx="32" cy="32" r="14" fill="#fff"/></svg>',
)}`

/** Remote icons load from their own URL; local icon files become a placeholder. */
export function createMockIconTransport(): RpcIconTransport {
  return {
    url: (request) =>
      request.kind === 'cached' ? request.url : PLACEHOLDER_ICON,
  }
}
