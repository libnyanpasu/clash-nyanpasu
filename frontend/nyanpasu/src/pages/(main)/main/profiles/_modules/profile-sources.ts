import CloudDownloadRounded from '~icons/material-symbols/cloud-download-rounded'
import LinkRounded from '~icons/material-symbols/link-rounded'
import UploadFileRounded from '~icons/material-symbols/upload-file-rounded'
import { m } from '@/paraglide/messages'
import { type CreateSource } from './create-profile-schema'

/** Where a new profile may come from, as the menus that add one offer it. */
export const PROFILE_SOURCES = [
  {
    source: 'remote',
    icon: CloudDownloadRounded,
    label: () => m.profile_source_remote(),
  },
  {
    source: 'local',
    icon: UploadFileRounded,
    label: () => m.profile_source_local(),
  },
  {
    source: 'external',
    icon: LinkRounded,
    label: () => m.profile_source_external(),
  },
] as const satisfies readonly {
  source: CreateSource | 'remote'
  icon: typeof LinkRounded
  label: () => string
}[]
