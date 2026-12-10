import type { PropsWithChildren } from 'react'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { m } from '@/paraglide/messages'
import { useClashSetting } from '@nyanpasu/query'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'
import DnsSaveBar from './dns-save-bar'

/**
 * The frame of a page that edits the shared draft: read-only for a caller who
 * cannot write, with the save bar at the bottom.
 */
export default function DnsFormPage({
  profileNotice = true,
  children,
}: PropsWithChildren<{
  /** Say when the running profile keeps its own `dns` table. */
  profileNotice?: boolean
}>) {
  const dnsControl = useClashSetting('dns_control')

  return (
    <ReadOnlyScope permissions={['system:write']}>
      <div className="space-y-4 px-4 pb-4" data-slot="dns-settings-page">
        {profileNotice && dnsControl.value !== 'nyanpasu' && (
          <SettingsCard data-slot="dns-profile-control-card">
            <SettingsCardContent className="text-on-surface-variant text-sm">
              {m.settings_clash_dns_profile_control_notice()}
            </SettingsCardContent>
          </SettingsCard>
        )}

        {children}

        <DnsSaveBar />
      </div>
    </ReadOnlyScope>
  )
}
