import NorthEastRounded from '~icons/material-symbols/north-east-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import RouteRounded from '~icons/material-symbols/route-rounded'
import { cva } from 'class-variance-authority'
import AnimatedTabs, { AnimatedTabsItem } from '@nyanpasu/ui/animated-tabs'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { ProxyMode, useProxyMode } from '@nyanpasu/query'

const MODE_PRESENTATIONS = {
  rule: {
    icon: RouteRounded,
    label: m.settings_system_proxy_rule_mode_label,
  },
  global: {
    icon: PublicRounded,
    label: m.settings_system_proxy_global_mode_label,
  },
  direct: {
    icon: NorthEastRounded,
    label: m.settings_system_proxy_direct_mode_label,
  },
} satisfies Record<ProxyMode, unknown>

// The icon sits above its label where the three do not fit side by side.
const proxyModeItemVariants = cva([
  'px-1 text-xs font-semibold @md:px-4 @md:text-sm',
  '*:data-[slot=animated-tabs-item-label]:flex-col',
  '*:data-[slot=animated-tabs-item-label]:gap-0.5',
  '@md:*:data-[slot=animated-tabs-item-label]:flex-row',
  '@md:*:data-[slot=animated-tabs-item-label]:gap-2',
])

export default function ProxyModeSelector() {
  const { value, upsert } = useProxyMode()

  // Switching the routing mode changes the core: `proxy` scope.
  const canProxy = useCapabilities().hasPermission('proxy:write')

  const handleModeChange = useLockFn(async (mode: ProxyMode) => {
    await upsert(mode)
  })

  const selectedMode = Object.entries(value).find(([, enabled]) => enabled)?.[0]

  return (
    <div className="@container" data-slot="proxy-mode-selector">
      <AnimatedTabs
        className="h-14 w-full"
        activeTab={selectedMode}
        onChange={(mode) => handleModeChange(mode as ProxyMode)}
        variant="pill"
      >
        {Object.keys(value).map((mode) => {
          const { icon: Icon, label } = MODE_PRESENTATIONS[mode as ProxyMode]

          return (
            <AnimatedTabsItem
              key={mode}
              className={proxyModeItemVariants()}
              value={mode}
              disabled={!canProxy}
            >
              <Icon className="size-5" aria-hidden />
              <span>{label()}</span>
            </AnimatedTabsItem>
          )
        })}
      </AnimatedTabs>
    </div>
  )
}
