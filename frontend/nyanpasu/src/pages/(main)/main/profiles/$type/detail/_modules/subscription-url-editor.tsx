import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import { ComponentProps, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { FormDialogError } from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import { Modal, ModalTrigger, useModal } from '@nyanpasu/ui/modal'
import { subscriptionUrlSchema } from '@/components/profile-import/subscription-url-schema'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLockFn } from '@nyanpasu/hooks'
import {
  getRemoteSource,
  MutationUnconfirmedError,
  useProfileMutations,
} from '@nyanpasu/query'
import {
  type ProfileDefinition_Deserialize,
  type ProfileItem_Serialize,
} from '@nyanpasu/rpc/types'
import ProfileFieldDialog from './profile-field-dialog'

const formSchema = z.object({
  url: subscriptionUrlSchema,
})

/** The definition with its remote source pointed at `url`. */
const withRemoteUrl = (
  profile: ProfileItem_Serialize,
  url: string,
): ProfileDefinition_Deserialize | undefined => {
  const remote = getRemoteSource(profile)
  if (!remote) return undefined
  const source = { ...remote, url }
  if (profile.type === 'transform') {
    return { type: 'transform', transform: { ...profile.transform, source } }
  }
  if (profile.config.type !== 'file') return undefined
  return { type: 'config', config: { ...profile.config, source } }
}

export default function SubscriptionUrlEditor(
  props: ComponentProps<typeof SubscriptionUrlEditorForm>,
) {
  return (
    <Modal>
      <SubscriptionUrlEditorForm {...props} />
    </Modal>
  )
}

function SubscriptionUrlEditorForm({
  profile,
  ...props
}: ComponentProps<typeof ModalTrigger> & {
  profile: ProfileItem_Serialize
}) {
  const { replaceDefinition } = useProfileMutations()

  const { setOpen } = useModal()

  const currentUrl = getRemoteSource(profile)?.url ?? ''

  // Why the last link could not replace the saved one.
  const [failure, setFailure] = useState<{
    reason: string
    /** Whether the backend answered that nothing changed. */
    refused: boolean
  }>()

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      url: currentUrl,
    },
  })

  const blockTask = useBlockTask(
    `update-remote-profile-url-${profile.uid}`,
    form.handleSubmit(
      async ({ url }) => {
        setFailure(undefined)

        try {
          const definition = withRemoteUrl(profile, url)
          if (definition && url !== currentUrl) {
            // A changed link is downloaded before it replaces the saved one.
            await replaceDefinition.mutateAsync({
              uid: profile.uid,
              definition,
            })
          }

          setOpen(false)
        } catch (error) {
          setFailure({
            reason: formatError(error),
            refused: !(error instanceof MutationUnconfirmedError),
          })
        }
      },
      (error) => {
        console.error(error)
        message(formatError(error.url?.message ?? ''), {
          title: m.profile_error_title(),
          kind: 'error',
        })
      },
    ),
  )

  const handleSubmit = useLockFn(blockTask.execute)

  return (
    <ProfileFieldDialog
      {...props}
      title={m.profile_subscription_url_editor_label()}
      submitLabel={
        failure
          ? m.profile_import_url_retry()
          : m.profile_subscription_url_save()
      }
      onOpen={() => {
        form.reset({ url: currentUrl })
        setFailure(undefined)
      }}
      onSave={handleSubmit}
      saving={blockTask.isPending}
      field={
        <Controller
          control={form.control}
          name="url"
          render={({ field }) => (
            <div className="space-y-2">
              <Input label={m.profile_subscription_url_label()} {...field} />

              <FormDialogError message={form.formState.errors.url?.message} />

              {failure && (
                <Alert tone="error" icon={<ErrorOutlineRounded />}>
                  <AlertContent>
                    <AlertTitle>
                      {m.profile_subscription_url_failed_title()}
                    </AlertTitle>

                    <AlertDescription className="wrap-break-word">
                      {failure.reason}
                    </AlertDescription>

                    {failure.refused && (
                      <AlertDescription>
                        {m.profile_subscription_url_unchanged()}
                      </AlertDescription>
                    )}
                  </AlertContent>
                </Alert>
              )}
            </div>
          )}
        />
      }
    />
  )
}
