import { rpc } from '@/services/rpc'
import { getRuntime } from '@/services/runtime'
import { probeWebviewCapabilities } from '@/utils/webview-capabilities'
import { createBrowserAdapter } from '@nyanpasu/platform'

const REPOSITORY_URL = 'https://github.com/libnyanpasu/clash-nyanpasu'

async function openHelpLink(url: string) {
  const runtime = getRuntime()
  const browser = createBrowserAdapter(runtime)
  // Leave the page in place: in a LuCI dialog it is the app, not a tab.
  if (browser) browser.openExternal(url)
  else if (runtime.bridge === 'tauri') await rpc.openThat(url)
}

export function openWiki() {
  return openHelpLink('https://nyanpasu.org')
}

export function openRepository() {
  return openHelpLink(REPOSITORY_URL)
}

/** Opens GitHub's issue chooser where the host cannot prefill a report. */
export function openRepositoryIssues() {
  return openHelpLink(`${REPOSITORY_URL}/issues/new/choose`)
}

/** Opens a new bug report prefilled with this environment's details. */
export async function openIssueReport() {
  const page = await probeWebviewCapabilities()
  await rpc.reportIssue(page)
}
