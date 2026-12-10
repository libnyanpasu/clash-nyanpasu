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
import DnsYamlButton from './dns-yaml-button'

/**
 * The frame of a page that edits the shared draft: its title with the YAML
 * editor, and the controls read-only for a caller who cannot write. The save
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
      <PageTitle actions={<DnsYamlButton />} />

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

          <DnsSaveDock />
        </div>
      </ReadOnlyScope>
    </>
  )
}
