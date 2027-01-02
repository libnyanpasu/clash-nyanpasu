import { useEffect, useState } from 'react'
import { FormProvider, useForm, useWatch } from 'react-hook-form'
import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialog,
} from '@nyanpasu/ui/dialog'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLockFn } from '@nyanpasu/hooks'
import { useProfileMutations } from '@nyanpasu/query'
import {
  type FolderId,
  type NewProfileRequest_Deserialize,
  type ProfileSource_Deserialize,
} from '@nyanpasu/rpc/types'
import {
  CompositionMembersField,
  ExternalFileField,
  LocalFileField,
  MetadataFields,
} from './create-profile-fields'
import {
  CONFIG_KINDS,
  definitionOf,
  fallbackName,
  formSchema,
  getDefaultValues,
  KIND_LABELS,
  templateOf,
  TRANSFORM_KINDS,
  type CreateKind,
  type CreateSource,
  type FormValues,
} from './create-profile-schema'

const CONFIG_TITLES = {
  local: () => m.profile_create_local_title(),
  external: () => m.profile_create_external_title(),
} satisfies Record<CreateSource, () => string>

const TRANSFORM_TITLES = {
  local: () => m.profile_create_local_transform_title(),
  external: () => m.profile_create_external_transform_title(),
} satisfies Record<CreateSource, () => string>

// Materialization rewrites the managed path to `{uid}.{ext}` on add.
const PENDING_FILE = 'pending.yaml'

type CreateProfileModalProps = {
  /** Initial kind; also decides whether config or transform kinds are offered. */
  kind: CreateKind
  /** Folder a created Config joins; transforms are never foldered. */
  folder?: FolderId | null
  source: CreateSource
}

export default function CreateProfileModal(props: CreateProfileModalProps) {
  const { open } = useDialog()
  const [everOpened, setEverOpened] = useState(open)
  if (open && !everOpened) {
    setEverOpened(true)
  }

  if (!everOpened) {
    return null
  }

  return <CreateProfileModalForm {...props} />
}

function CreateProfileModalForm({
  kind,
  folder,
  source,
}: CreateProfileModalProps) {
  const { open, setOpen } = useDialog()

  const { create } = useProfileMutations()

  const isConfig = (CONFIG_KINDS as readonly CreateKind[]).includes(kind)

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: getDefaultValues(kind, source),
  })

  useEffect(() => {
    if (open) {
      form.reset(getDefaultValues(kind, source))
    }
  }, [open, kind, source, form])

  const currentKind = useWatch({ control: form.control, name: 'kind' })
  const currentSource = useWatch({ control: form.control, name: 'source' })

  const folderOf = (valueKind: CreateKind) =>
    (CONFIG_KINDS as readonly CreateKind[]).includes(valueKind)
      ? (folder ?? null)
      : null

  const createManual = async (values: FormValues) => {
    const metadata = { name: fallbackName(values), desc: values.desc || null }

    let request: NewProfileRequest_Deserialize
    let fileData: string | null = null

    if (values.kind === 'composition') {
      request = {
        metadata,
        definition: {
          type: 'config',
          config: {
            type: 'composition',
            base: null,
            extend_proxies_from: values.members,
            transforms: [],
          },
        },
        folder: folderOf(values.kind),
      }
    } else {
      const profileSource: ProfileSource_Deserialize =
        values.source === 'external'
          ? {
              type: 'local',
              binding: {
                type: 'external',
                file: PENDING_FILE,
                target: values.externalPath,
                mode: values.externalMode,
              },
            }
          : {
              type: 'local',
              binding: { type: 'managed', file: PENDING_FILE },
            }

      request = {
        metadata,
        definition: definitionOf(values.kind, profileSource),
        folder: folderOf(values.kind),
      }

      if (values.source === 'local') {
        fileData = values.fileContent || templateOf(values.kind)
      }
    }

    await create.mutateAsync({ type: 'manual', data: { request, fileData } })
  }

  const blockTask = useBlockTask(
    'create-profile',
    form.handleSubmit(async (values) => {
      try {
        await createManual(values)

        setOpen(false)
      } catch (error) {
        message(
          m.profile_create_failed_message({ error: formatError(error) }),
          { title: 'Error', kind: 'error', error },
        )
      }
    }),
  )

  const handleSubmit = useLockFn(blockTask.execute)

  return (
    <DialogContent dismissible={!blockTask.isPending} surfaceClassName="w-96">
      <DialogHeader>
        <DialogTitle>
          {currentKind === 'composition'
            ? m.profile_create_composition_title()
            : (isConfig ? CONFIG_TITLES : TRANSFORM_TITLES)[currentSource]()}
        </DialogTitle>
      </DialogHeader>

      <DialogBody className="p-0">
        <ScrollArea className="max-h-[80dvh]" fade="vertical">
          <FormProvider {...form}>
            <div className="space-y-4 px-4 py-2">
              {/* A config's kind is picked by the entry that opened this. */}
              {!isConfig && (
                <SegmentedButton
                  size="sm"
                  value={currentKind}
                  onValueChange={(value) => {
                    if (value) {
                      form.setValue('kind', value as CreateKind)
                      // accepted file types follow the kind
                      form.setValue('fileName', null)
                      form.setValue('fileContent', null)
                      form.setValue('externalPath', '')
                    }
                  }}
                >
                  {TRANSFORM_KINDS.map((item) => (
                    <SegmentedButtonItem key={item} value={item}>
                      {KIND_LABELS[item]()}
                    </SegmentedButtonItem>
                  ))}
                </SegmentedButton>
              )}

              {currentKind === 'composition' ? (
                <CompositionMembersField />
              ) : currentSource === 'local' ? (
                <LocalFileField disabled={blockTask.isPending} />
              ) : (
                <ExternalFileField disabled={blockTask.isPending} />
              )}

              <MetadataFields />
            </div>
          </FormProvider>
        </ScrollArea>
      </DialogBody>

      <DialogFooter>
        <Button
          onClick={handleSubmit}
          loading={blockTask.isPending}
          disabled={blockTask.isPending}
        >
          {m.common_submit()}
        </Button>

        <DialogClose disabled={blockTask.isPending}>
          {m.common_cancel()}
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}
