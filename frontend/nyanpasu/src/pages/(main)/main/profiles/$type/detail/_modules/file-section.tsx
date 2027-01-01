import EditDocumentOutlineRounded from '~icons/material-symbols/edit-document-outline-rounded'
import FolderOpenOutlineRounded from '~icons/material-symbols/folder-open-outline-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { formatError } from '@/utils'
import { pickFile } from '@/utils/file-picker'
import { ask, message } from '@/utils/notification'
import { openEditorWindow } from '@/utils/open-editor'
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useProfileMutations } from '@nyanpasu/query'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { externalBindingOf, hasMaterializedFile } from '../../../_modules/utils'
import { DetailRow, DetailSection } from './detail-section'
import { useShowInFileManager } from './use-show-in-file-manager'

/** The file the profile owns on disk. */
export default function FileSection({
  profile,
  revision,
}: {
  profile: ProfileItem_Serialize
  revision: number
}) {
  const editContent = useLockFn(async () => {
    await openEditorWindow('profile', profile.uid)
  })

  const isDesktop = useMatchesPlatform('desktop')
  const showInFileManager = useShowInFileManager(profile)
  const openFile = useLockFn(async () => {
    try {
      await rpc.openProfile(profile.uid)
    } catch (error) {
      await message(formatError(error), {
        title: m.profile_detail_open_file(),
        kind: 'error',
        error,
      })
    }
  })

  const { detach, takeOver } = useProfileMutations()
  const binding = externalBindingOf(profile)
  const inactive = !!binding && !binding.target
  const label = inactive
    ? m.profile_external_take_over()
    : m.profile_external_detach()
  const hint = inactive
    ? m.profile_external_take_over_hint()
    : m.profile_external_detach_hint()

  const changeBinding = useLockFn(async () => {
    if (!binding || !(await ask(hint, { title: label, kind: 'warning' })))
      return
    try {
      const review = { uid: profile.uid, revision, binding }
      if (inactive) {
        const selected = await pickFile(label, [])
        if (selected?.type !== 'path') return
        await takeOver.mutateAsync({ review, target: selected.path })
      } else {
        await detach.mutateAsync({ review })
      }
    } catch (error) {
      message(formatError(error), { title: label, kind: 'error', error })
    }
  })

  if (!hasMaterializedFile(profile) && !(binding && isDesktop)) {
    return null
  }

  return (
    <DetailSection title={m.profile_detail_section_file()}>
      {binding && isDesktop && (
        <DetailRow
          label={label}
          description={hint}
          disabled={takeOver.isPending || detach.isPending}
          onClick={changeBinding}
        />
      )}
      {!inactive && (
        <DetailRow
          label={m.profile_detail_edit_content()}
          trailing={
            <EditDocumentOutlineRounded
              className="text-on-surface-variant size-5 shrink-0"
              aria-hidden
            />
          }
          onClick={editContent}
        />
      )}

      {!inactive && isDesktop && (
        <DetailRow
          label={m.profile_detail_open_file()}
          trailing={
            <OpenInNewRounded
              className="text-on-surface-variant size-5 shrink-0"
              aria-hidden
            />
          }
          onClick={openFile}
        />
      )}

      {!inactive && isDesktop && (
        <DetailRow
          label={m.profile_detail_show_in_file_manager()}
          trailing={
            <FolderOpenOutlineRounded
              className="text-on-surface-variant size-5 shrink-0"
              aria-hidden
            />
          }
          onClick={showInFileManager}
        />
      )}
    </DetailSection>
  )
}
