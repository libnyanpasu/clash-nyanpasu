import { installDemoRpcSession } from '@/services/rpc'
import { getCachedLanguage, normalizeLanguage } from '@/utils/language'
import {
  createDemoBackend,
  createDemoDescribeSnapshot,
  type DemoBackend,
} from '@nyanpasu/mock'
import { installDemo } from './install'

function detectInitialDemoLanguage() {
  const cached = getCachedLanguage()
  if (cached) return cached
  if (typeof navigator !== 'undefined') {
    for (const candidate of navigator.languages ?? [navigator.language]) {
      const exact = normalizeLanguage(candidate)
      if (exact) return exact
      const lower = candidate?.toLowerCase() ?? ''
      if (
        lower.startsWith('zh-hant') ||
        lower.startsWith('zh-hk') ||
        lower.startsWith('zh-mo')
      ) {
        return 'zh-tw' as const
      }
      if (lower.startsWith('zh')) return 'zh-cn' as const
      const primary = normalizeLanguage(lower.split('-')[0])
      if (primary) return primary
    }
  }
  return 'en' as const
}

/** Boots the in-page mock backend before React mounts in `mode === 'demo'`. */
export function bootstrapDemo(routerNavigation?: {
  currentPathname: () => string
  navigate: (to: string) => void
}): DemoBackend {
  const backend = createDemoBackend({
    initialLanguage: detectInitialDemoLanguage(),
  })
  installDemoRpcSession(backend.transport, {
    connectionDetails: backend.connectionDetails,
    describeSnapshot: createDemoDescribeSnapshot(),
    dispose: () => backend.dispose(),
  })
  if (routerNavigation) {
    installDemo(backend, routerNavigation)
  }
  return backend
}
