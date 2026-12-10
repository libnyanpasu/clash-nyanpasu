import type { PropsWithChildren } from 'react'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useClashSetting } from '@nyanpasu/query'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'
import DnsSaveDock from './dns-save-dock'
import DnsYamlEntry from './dns-yaml-entry'

/**
 * The frame of a page that edits the shared draft: its title, the entry to the
 * YAML editor at the bottom, and the controls read-only for a caller who cannot write. The save
 * dock floats over it.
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
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['system:write']}>
        <div className="space-y-4 px-4 pb-20" data-slot="dns-settings-page">
          {profileNotice && dnsControl.value !== 'nyanpasu' && (
            <SettingsCard data-slot="dns-profile-control-card">
              <SettingsCardContent className="text-on-surface-variant text-sm">
                {m.settings_clash_dns_profile_control_notice()}
              </SettingsCardContent>
            </SettingsCard>
          )}

          {children}

          <DnsYamlEntry />

          <DnsSaveDock />
        </div>
      </ReadOnlyScope>
    </>
  )
}
