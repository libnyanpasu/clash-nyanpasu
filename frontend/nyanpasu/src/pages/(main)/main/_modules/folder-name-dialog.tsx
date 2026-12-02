import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import {
  FormDialogContent,
  FormDialogError,
  useDialog,
} from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import { m } from '@/paraglide/messages'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLockFn } from '@nyanpasu/hooks'

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: () => m.profile_folder_name_required() }),
})

type FormValues = z.infer<typeof formSchema>

/** Asks for a folder name; `onSubmit` receives the trimmed, non-empty name. */
export default function FolderNameDialog({
  title,
  initialName = '',
  onSubmit,
}: {
  title: string
  initialName?: string
  onSubmit: (name: string) => Promise<void>
}) {
  const { open } = useDialog()

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: initialName },
  })

  useEffect(() => {
    if (open) {
      form.reset({ name: initialName })
    }
  }, [open, initialName, form])

  const handleSubmit = useLockFn(
    form.handleSubmit(async ({ name }) => {
      await onSubmit(name)
    }),
  )

  return (
    <FormDialogContent
      title={title}
      submitLabel={m.common_save()}
      cancelLabel={m.common_cancel()}
      submitting={form.formState.isSubmitting}
      surfaceClassName="w-96"
      onSubmit={handleSubmit}
    >
      <div data-slot="folder-name-dialog">
        <Controller
          control={form.control}
          name="name"
          render={({ field }) => (
            <div className="space-y-2">
              <Input
                label={m.profile_folder_name_label()}
                aria-label={m.profile_folder_name_label()}
                variant="outlined"
                autoFocus
                {...field}
              />

              <FormDialogError message={form.formState.errors.name?.message} />
            </div>
          )}
        />
      </div>
    </FormDialogContent>
  )
}
