import { m } from '@/paraglide/messages'
import type { ServiceView } from '@nyanpasu/query'

export function serviceMismatchText(view: ServiceView) {
  if (view.mismatch === 'invalid_bundle') {
    return m.settings_system_proxy_system_service_ctrl_summary_invalid_bundle()
  }
  if (!view.serviceVersion || !view.bundledVersion) {
    return m.settings_system_proxy_system_service_ctrl_summary_unparsable()
  }
  const versions = {
    version: view.serviceVersion.replace(/^v/, ''),
    bundled: view.bundledVersion.replace(/^v/, ''),
  }
  switch (view.mismatch) {
    case 'policy':
      return m.settings_system_proxy_system_service_ctrl_summary_policy(
        versions,
      )
    case 'build':
      return m.settings_system_proxy_system_service_ctrl_summary_build(versions)
    default:
      return m.settings_system_proxy_system_service_ctrl_summary_incompatible(
        versions,
      )
  }
}
