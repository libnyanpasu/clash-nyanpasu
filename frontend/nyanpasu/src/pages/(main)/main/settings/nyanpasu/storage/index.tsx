import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { SettingsLabel } from '../../../_modules/settings-card'
import {
  StorageBackupsCard,
  StorageDirectoriesCard,
} from './_modules/storage-actions'

export const Route = createFileRoute('/(main)/main/settings/nyanpasu/storage/')(
  {
    component: RouteComponent,
    staticData: { crumb: { title: () => m.settings_label_storage() } },
  },
)

const StorageDirectoriesSettings = () => {
  return (
    <div data-slot="storage-directories-container">
      <SettingsLabel>{m.settings_storage_directories_label()}</SettingsLabel>

      <StorageDirectoriesCard />
    </div>
  )
}

const StorageBackupsSettings = () => {
  return (
    <div data-slot="storage-backups-container">
      <SettingsLabel>{m.settings_storage_backups_label()}</SettingsLabel>

      <StorageBackupsCard />
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4">
        <StorageDirectoriesSettings />

        <StorageBackupsSettings />
      </div>
    </>
  )
}
