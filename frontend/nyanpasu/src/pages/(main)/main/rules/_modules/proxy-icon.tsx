import { useMemo } from 'react'
import { CacheImage } from '@/components/ui/image'
import { useClashProxies, useProxyGroupIcons } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

export function ProxyIconBadge({
  groupName,
  icon,
}: {
  groupName: string
  icon?: string | null
}) {
  return icon ? (
    <CacheImage
      className="size-6"
      loadingClassName="rounded-full"
      icon={icon}
    />
  ) : (
    <div
      className={cn(
        'bg-surface text-secondary grid size-6 place-content-center rounded-full text-[10px]',
      )}
    >
      {groupName?.toLocaleUpperCase().slice(0, 2)}
    </div>
  )
}

export default function ProxyIcon({
  groupName,
  icon: resolvedIcon,
}: {
  groupName: string
  /** Pre-resolved icon from a parent list, avoiding O(N) hook subscriptions. */
  icon?: string | null
}) {
  if (resolvedIcon !== undefined) {
    return <ProxyIconBadge groupName={groupName} icon={resolvedIcon} />
  }

  return <ConnectedProxyIcon groupName={groupName} />
}

function ConnectedProxyIcon({ groupName }: { groupName: string }) {
  const {
    proxies: { data: proxies },
  } = useClashProxies()

  const icons = useProxyGroupIcons()

  const icon = useMemo(() => {
    const proxyInfo = proxies?.groups.find((p) => p.name === groupName)

    return proxyInfo?.iconConfigured ? icons[groupName] : undefined
  }, [groupName, icons, proxies])

  return <ProxyIconBadge groupName={groupName} icon={icon} />
}
