import { useMemo, useState } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import { ItemSection, ItemSectionDescription } from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import {
  useClashConfig,
  useClashInfo,
  useClashSettings,
  useLocalNetworks,
} from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import LanAddressGroups from './_modules/lan-address-groups'
import {
  AllowLanDisabledNotice,
  ControllerLoopbackNotice,
} from './_modules/lan-address-notices'
import {
  buildLanAddressGroups,
  resolveLiveLanPorts,
} from './_modules/lan-addresses'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/network/lan-addresses/',
)({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: () => m.settings_clash_settings_allow_lan_addresses_title(),
    },
  },
})

function LanAddresses() {
  const { query: config } = useClashConfig()
  const [error, setError] = useState<string | null>(null)

  const liveConfig = config.data
  const allowLan = Boolean(liveConfig?.['allow-lan'])

  const networks = useLocalNetworks({ enabled: true })
  const needsControllerFallback =
    !config.isPending && liveConfig?.['external-controller'] == null
  const clashSettings = useClashSettings({ enabled: needsControllerFallback })
  const clashInfo = useClashInfo({ enabled: needsControllerFallback })

  const resolved = useMemo(
    () =>
      resolveLiveLanPorts(liveConfig, {
        clashSettings: clashSettings.query.data,
        clashInfo: clashInfo.data,
      }),
    [liveConfig, clashSettings.query.data, clashInfo.data],
  )

  const groups = useMemo(
    () => buildLanAddressGroups(networks.data ?? [], resolved),
    [networks.data, resolved],
  )

  const handleCopy = async (address: string) => {
    setError(null)

    try {
      await writeClipboardText(address)
    } catch (failure) {
      setError(formatError(failure))
      throw failure
    }
  }

  return (
    <div className="space-y-4 px-4 pb-4" data-slot="allow-lan-addresses-page">
      <ItemSection>
        <ItemSectionDescription>
          {m.settings_clash_settings_allow_lan_addresses_description()}
        </ItemSectionDescription>
      </ItemSection>

      {!config.isPending && !allowLan && <AllowLanDisabledNotice />}

      {resolved.controllerLoopbackAddress && (
        <ControllerLoopbackNotice
          address={resolved.controllerLoopbackAddress}
        />
      )}

      <LanAddressGroups
        isPending={networks.isPending || config.isPending}
        isError={networks.isError}
        groups={groups}
        hasPorts={resolved.ports.length > 0}
        onCopy={handleCopy}
      />

      {error && <Alert tone="error">{error}</Alert>}
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <RequireCapability
        permission="remote:read"
        fallback={<RestrictedContent />}
      >
        <LanAddresses />
      </RequireCapability>
    </>
  )
}
