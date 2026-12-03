import {
  Item,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { createFileRoute } from '@tanstack/react-router'
import StorageBackupsSection from './_modules/storage-backups-section'
import StorageLocationsSection from './_modules/storage-locations-section'
import StorageUsageSection from './_modules/storage-usage-section'

export const Route = createFileRoute('/(main)/main/settings/nyanpasu/storage/')(
  {
    component: RouteComponent,
    staticData: { crumb: { title: () => m.settings_label_storage() } },
  },
)

/** WebUI has no navigation entry here; a direct visit lands on this. */
const StorageDesktopOnly = () => {
  return (
    <ItemGroup data-slot="storage-desktop-only">
      <Item>
        <ItemContent>
          <ItemTitle>{m.settings_storage_desktop_only()}</ItemTitle>
        </ItemContent>
      </Item>
    </ItemGroup>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4">
        <PlatformDesktop fallback={<StorageDesktopOnly />}>
          <StorageUsageSection />

          <StorageLocationsSection />

          <StorageBackupsSection />
        </PlatformDesktop>
      </div>
    </>
  )
}
