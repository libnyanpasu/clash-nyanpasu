import { createEmbedHostAdapter } from '@nyanpasu/platform'

const LOGIN_PATH = '/login'

/**
 * Leaves for authentication. A LuCI dialog has no login page of its own: its
 * host closes the dialog and signs in again.
 */
export function navigateToLogin() {
  const embedHost = createEmbedHostAdapter()
  if (embedHost) embedHost.notifySessionExpired()
  else window.location.replace(LOGIN_PATH)
}

/** Rebinds the page to a new principal; inside LuCI the host owns that. */
export function reloadPage() {
  const embedHost = createEmbedHostAdapter()
  if (embedHost) embedHost.notifySessionExpired()
  else window.location.reload()
}
