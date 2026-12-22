import CloudDownloadRounded from '~icons/material-symbols/cloud-download-rounded'
import LinkRounded from '~icons/material-symbols/link-rounded'
import NoteStackAddRounded from '~icons/material-symbols/note-stack-add-rounded'
import StacksRounded from '~icons/material-symbols/stacks-rounded'
import UploadFileRounded from '~icons/material-symbols/upload-file-rounded'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import {
  FabMenu,
  FabMenuContent,
  FabMenuItem,
  FabMenuTrigger,
} from '@nyanpasu/ui/fab-menu'
import { useFloatingObstacle } from '@nyanpasu/ui/floating-inset'
import { Modal, ModalAnchor, useModal } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { type FolderId } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import CreateProfileModal from './create-profile-modal'
import {
  CONFIG_KINDS,
  type CreateKind,
  type CreateSource,
} from './create-profile-schema'

const SOURCE_ITEMS = [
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
  source: CreateSource
  icon: typeof NoteStackAddRounded
  label: () => string
}[]

export default function ImportButton(
  props: ComponentProps<typeof ImportButtonContent>,
) {
  return (
    <Modal
      onOpenChange={(open) => {
        if (!open && props.localImportRequested) props.onLocalImportHandled?.()
      }}
    >
      <ImportButtonContent {...props} />
    </Modal>
  )
}

function ImportButtonContent({
  kind,
  folder,
  localImportRequested = false,
}: {
  /** Initial kind of the create modal. */
  kind: CreateKind
  /** Folder a created Config joins; omitted creates it ungrouped. */
  folder?: FolderId | null
  /** Opens the modal on the local-file source, e.g. from the tray action. */
  localImportRequested?: boolean
  /** Called once the modal opened for `localImportRequested` closes. */
  onLocalImportHandled?: () => void
}) {
  const { setOpen } = useModal()

  const [source, setSource] = useState<CreateSource>('remote')
  const [composition, setComposition] = useState(false)
  const fabRef = useRef<HTMLDivElement>(null)

  useFloatingObstacle('profiles-import-fab', fabRef, {
    tier: 'fab',
    gap: 12,
  })

  const isMobileApp = useMatchesPlatform('mobile')

  const isConfig = (CONFIG_KINDS as readonly CreateKind[]).includes(kind)

  useEffect(() => {
    if (!localImportRequested) {
      return
    }

    // wait for the route transition before opening the modal
    const timeout = setTimeout(() => {
      setComposition(false)
      setSource('local')
      setOpen(true)
    }, 150)

    return () => {
      clearTimeout(timeout)
    }
  }, [localImportRequested, setOpen])

  return (
    <div
      ref={fabRef}
      className={cn(
        'absolute right-4 ml-auto w-fit',
        // The top position is calculated based on the viewport height and the heights of other components (header, tabs, etc.)
        // DO NOT change these values unless you know what you are doing
        // Narrow windows clear the floating navbar; wide ones the 48px top navbar.
        'top-[calc(100vh-40px-72px-var(--app-bottom-inset,48px))]',
        // The mobile app has no titlebar, and under its top navbar the bottom
        // inset is only the system's bar.
        isMobileApp &&
          'md:top-[calc(100vh-120px-var(--safe-area-top,0px)-var(--safe-area-bottom,0px))]',
        'transition-[bottom] duration-500',
        'group-data-[scroll-direction=down]/profiles-content:-bottom-18',
      )}
    >
      <FabMenu>
        <FabMenuContent>
          {SOURCE_ITEMS.map(({ source: item, icon: Icon, label }) => (
            <FabMenuItem
              key={item}
              icon={<Icon className="size-6" />}
              onSelect={() => {
                setComposition(false)
                setSource(item)
                setOpen(true)
              }}
            >
              {label()}
            </FabMenuItem>
          ))}

          {/* Compositions are Configs; transform lists have no such kind. */}
          {isConfig && (
            <FabMenuItem
              icon={<StacksRounded className="size-6" />}
              onSelect={() => {
                setComposition(true)
                setOpen(true)
              }}
            >
              {m.profile_kind_composition()}
            </FabMenuItem>
          )}
        </FabMenuContent>

        <ModalAnchor className="w-fit">
          <FabMenuTrigger
            icon={<NoteStackAddRounded className="size-6" />}
            aria-label={m.profile_import_title()}
          />
        </ModalAnchor>
      </FabMenu>

      <CreateProfileModal
        kind={composition ? 'composition' : kind}
        folder={folder}
        source={source}
      />
    </div>
  )
}
