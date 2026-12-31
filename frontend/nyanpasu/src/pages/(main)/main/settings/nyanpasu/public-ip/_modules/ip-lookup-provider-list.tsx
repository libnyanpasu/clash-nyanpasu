import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@nyanpasu/ui/alert-dialog'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { IP_LOOKUP_PROVIDER_NAMES } from '@/utils/ip-lookup-provider'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useIpLookupProviders, useSetting } from '@nyanpasu/query'
import type {
  IpLookupProvider,
  IpLookupProviderInfo,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { SettingsLabel } from '../../../../_modules/settings-card'
import {
  SettingsList,
  SettingsListContent,
  SettingsListItem,
} from '../../../../_modules/settings-list'
import { stunChipVariants } from './stun-capabilities'

function PrivacyNoticeDialog({
  provider,
  onAccept,
}: {
  provider: IpLookupProviderInfo
  onAccept: (provider: IpLookupProvider) => void
}) {
  const name = IP_LOOKUP_PROVIDER_NAMES[provider.provider]

  return (
    <AlertDialogContent className="w-[min(28rem,calc(100vw-2rem))]">
      <div
        className="flex min-h-0 flex-1 flex-col"
        data-slot="ip-lookup-privacy-notice"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m.settings_public_ip_lookup_notice_title({ provider: name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {m.settings_public_ip_lookup_notice_description({
              provider: name,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {provider && (
          <ScrollArea
            fade="vertical"
            fadeSize={20}
            className="min-h-0 flex-1 text-sm"
            viewportClassName="overscroll-none"
            data-slot="ip-lookup-privacy-notice-endpoints"
          >
            <p className="text-on-surface-variant px-4 pt-2">
              {m.settings_public_ip_lookup_notice_endpoints()}
            </p>

            <ul className="mt-1 px-4 pb-2 font-mono text-xs break-all">
              <li>{provider.ipv4_url}</li>
              <li>{provider.ipv6_url}</li>
            </ul>
          </ScrollArea>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

          <AlertDialogAction
            onClick={() => provider && onAccept(provider.provider)}
          >
            {m.settings_public_ip_lookup_notice_accept()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </div>
    </AlertDialogContent>
  )
}

/**
 * HTTP services asked only when no STUN server answers. Each one is off until
 * the user accepts its privacy notice.
 */
export default function IpLookupProviderList() {
  const {
    value: accepted,
    upsert,
    isPending,
  } = useSetting('ip_lookup_providers')
  const { data: providers } = useIpLookupProviders()

  const save = useLockFn(async (next: IpLookupProvider[]) => {
    try {
      await upsert(next)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  const handleAccept = async (provider: IpLookupProvider) => {
    if (accepted && !accepted.includes(provider)) {
      await save([...accepted, provider])
    }
  }

  return (
    <SettingsList data-slot="ip-lookup-provider-list">
      <SettingsLabel>{m.settings_public_ip_lookup_label()}</SettingsLabel>

      <SettingsListContent
        data-slot="ip-lookup-provider-items"
        empty={providers?.length === 0}
        description={<p>{m.settings_public_ip_lookup_description()}</p>}
      >
        {providers?.map((provider) => {
          const name = IP_LOOKUP_PROVIDER_NAMES[provider.provider]

          return (
            <AlertDialog key={provider.provider}>
              <SettingsListItem
                data-slot="ip-lookup-provider-item"
                data-provider={provider.provider}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-base font-medium">{name}</p>

                  <span className={cn(stunChipVariants(), 'mt-1')}>
                    {new URL(provider.ipv4_url).host}
                  </span>
                </div>

                <AlertDialogTrigger
                  asChild
                  onClick={(event) => {
                    if (accepted?.includes(provider.provider)) {
                      event.preventDefault()
                      save(
                        accepted.filter((item) => item !== provider.provider),
                      )
                    }
                  }}
                >
                  <Switch
                    aria-label={name}
                    checked={accepted?.includes(provider.provider) ?? false}
                    disabled={accepted === undefined || isPending}
                  />
                </AlertDialogTrigger>
              </SettingsListItem>
              <PrivacyNoticeDialog
                provider={provider}
                onAccept={handleAccept}
              />
            </AlertDialog>
          )
        })}
      </SettingsListContent>
    </SettingsList>
  )
}
