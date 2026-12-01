import { useEffect } from 'react'
import { FormProvider, useForm, useWatch } from 'react-hook-form'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import {
  ModalClose,
  ModalContent,
  ModalTitle,
  useModal,
} from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { useImportUrl } from '@/components/profile-import/import-url-provider'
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
import { ProfileType } from './consts'
import {
  CompositionMembersField,
  ExternalFileField,
  LocalFileField,
  LocalJavaScriptFields,
  MetadataFields,
  RemoteFields,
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
import { createDomainRouteScript } from './domain-route-script'

const SOURCE_LABELS = {
  remote: () => m.profile_source_remote(),
  local: () => m.profile_source_local(),
  external: () => m.profile_source_external(),
} satisfies Record<CreateSource, () => string>

// Materialization rewrites the managed path to `{uid}.{ext}` on add.
const PENDING_FILE = 'pending.yaml'

export default function CreateProfileModal({
  kind,
  folder,
  source,
}: {
  /** Initial kind; also decides whether config or transform kinds are offered. */
  kind: CreateKind
  /** Folder a created Config joins; transforms are never foldered. */
  folder?: FolderId | null
  source: CreateSource
}) {
  const { open, setOpen } = useModal()

  const { create, patchMetadata } = useProfileMutations()
  const importUrl = useImportUrl()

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

  /** The import dialog decides the kind; resolves false when it is cancelled. */
  const createRemote = async (values: FormValues) => {
    const uid = await importUrl({
      url: values.url,
      // Empty keeps the name derived server-side and synced from the
      // subscription.
      name: values.name.trim() || null,
      option: {
        user_agent: values.option.user_agent || null,
        with_proxy: values.option.with_proxy,
        self_proxy: values.option.self_proxy,
        update_interval_minutes: values.option.update_interval,
      },
      folder: folder ?? null,
    })
    if (uid === null) {
      return false
    }

    // The profile exists once import returns, so a failed desc patch must not
    // be reported as a create failure (retrying would import a duplicate).
    if (values.desc) {
      try {
        await patchMetadata.mutateAsync({
          uid,
          patch: { name: null, desc: values.desc },
        })
      } catch (error) {
        message(
          m.profile_import_rename_failed_message({
            error: formatError(error),
          }),
          { title: 'Warning', kind: 'warning', error },
        )
      }
    }
    return true
  }

  const createManual = async (values: FormValues) => {
    let fileData: string | null = null
    let name = fallbackName(values)

    if (values.source === 'local' && values.kind !== 'composition') {
      if (values.kind === ProfileType.JavaScript && values.useDomainRoute) {
        const result = createDomainRouteScript(
          values.entry,
          values.exit,
          values.domains,
        )
        if ('error' in result) {
          const invalidNodes = result.error === 'nodes'
          form.setError(
            invalidNodes ? 'entry' : 'domains',
            {
              message: invalidNodes
                ? m.profile_domain_route_nodes_error()
                : m.profile_domain_route_domains_error(),
            },
            { shouldFocus: true },
          )
          return false
        }

        fileData = result.source
        name = values.name.trim() || m.profile_domain_route_template()
      } else {
        fileData = values.fileContent || templateOf(values.kind)
      }
    }

    const metadata = { name, desc: values.desc || null }
    let request: NewProfileRequest_Deserialize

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
    }

    await create.mutateAsync({ type: 'manual', data: { request, fileData } })
    return true
  }

  const blockTask = useBlockTask(
    'create-profile',
    form.handleSubmit(async (values) => {
      try {
        if (values.kind !== 'composition' && values.source === 'remote') {
          if (!(await createRemote(values))) {
            return
          }
        } else if (!(await createManual(values))) {
          return
        }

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

  const kinds = isConfig ? CONFIG_KINDS : TRANSFORM_KINDS
  const LocalFields =
    currentKind === ProfileType.JavaScript
      ? LocalJavaScriptFields
      : LocalFileField

  return (
    <ModalContent dismissible={!blockTask.isPending}>
      <Card className="w-96 max-w-[calc(100dvw-1rem)]">
        <CardHeader>
          <ModalTitle>
            {isConfig
              ? m.profile_create_config_title()
              : m.profile_create_transform_title()}
          </ModalTitle>
        </CardHeader>

        <CardContent asChild>
          <ScrollArea className="max-h-[80dvh]">
            <FormProvider {...form}>
              <div className="space-y-4 pt-2">
                {/* A remote kind is confirmed after the download. */}
                {(currentSource !== 'remote' ||
                  currentKind === 'composition') && (
                  <SegmentedButton
                    size="sm"
                    value={currentKind}
                    onValueChange={(value) => {
                      if (value) {
                        form.setValue('kind', value as CreateKind)
                        form.setValue('useDomainRoute', false)
                        // accepted file types follow the kind
                        form.setValue('fileName', null)
                        form.setValue('fileContent', null)
                        form.setValue('externalPath', '')
                      }
                    }}
                  >
                    {kinds.map((item) => (
                      <SegmentedButtonItem key={item} value={item}>
                        {KIND_LABELS[item]()}
                      </SegmentedButtonItem>
                    ))}
                  </SegmentedButton>
                )}

                {currentKind !== 'composition' && (
                  <SegmentedButton
                    size="sm"
                    value={currentSource}
                    onValueChange={(value) => {
                      if (value) {
                        form.setValue('source', value as CreateSource)
                        form.setValue('useDomainRoute', false)
                        form.clearErrors()
                      }
                    }}
                  >
                    {(['remote', 'local', 'external'] as const).map((item) => (
                      <SegmentedButtonItem key={item} value={item}>
                        {SOURCE_LABELS[item]()}
                      </SegmentedButtonItem>
                    ))}
                  </SegmentedButton>
                )}

                <MetadataFields />

                {currentKind === 'composition' ? (
                  <CompositionMembersField />
                ) : currentSource === 'remote' ? (
                  <RemoteFields />
                ) : currentSource === 'local' ? (
                  <LocalFields disabled={blockTask.isPending} />
                ) : (
                  <ExternalFileField disabled={blockTask.isPending} />
                )}
              </div>
            </FormProvider>
          </ScrollArea>
        </CardContent>

        <CardFooter className="gap-1">
          <Button
            onClick={handleSubmit}
            loading={blockTask.isPending}
            disabled={blockTask.isPending}
          >
            {m.common_submit()}
          </Button>

          <ModalClose disabled={blockTask.isPending}>
            {m.common_cancel()}
          </ModalClose>
        </CardFooter>
      </Card>
    </ModalContent>
  )
}
