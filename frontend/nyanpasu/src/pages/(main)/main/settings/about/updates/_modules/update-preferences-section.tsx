import { useId } from 'react'
import {
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSwitch,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'

export default function UpdatePreferencesSection() {
  const headingId = useId()

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="about-update-preferences-section"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.settings_about_preferences_title()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <PlatformDesktop
        fallback={
          <ItemSectionDescription>
            {m.settings_about_update_desktop_only()}
          </ItemSectionDescription>
        }
      >
        <UpdatePreferencesControls />
      </PlatformDesktop>
    </ItemSection>
  )
}

function UpdatePreferencesControls() {
  const autoCheck = useSetting('enable_auto_check_update')
  const autoDownload = useSetting('enable_auto_download_update')

  const save = async (operation: Promise<unknown>) => {
    try {
      await operation
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  }

  return (
    <ItemGroup>
      <ItemSwitch
        title={m.settings_label_about_auto_check_updates()}
        description={m.settings_about_auto_check_description()}
        checked={autoCheck.value ?? true}
        onCheckedChange={(checked) => save(autoCheck.upsert(checked))}
        loading={autoCheck.isPending}
        disabled={autoCheck.value == null || autoCheck.isPending}
      />

      <ItemSwitch
        title={m.settings_about_auto_download_label()}
        description={m.settings_about_auto_download_description()}
        checked={autoDownload.value ?? false}
        onCheckedChange={(checked) => save(autoDownload.upsert(checked))}
        loading={autoDownload.isPending}
        disabled={
          autoDownload.isPending ||
          autoCheck.isPending ||
          autoDownload.value == null ||
          autoCheck.value !== true
        }
      />
    </ItemGroup>
  )
}
