import { ComponentProps } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { FieldError } from '@nyanpasu/ui/field'
import { Input } from '@nyanpasu/ui/input'
import { Modal, ModalTrigger, useModal } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import ProfileFieldDialog from './profile-field-dialog'
import {
  MAX_PREFIX_CHARS,
  prefixErrorOf,
} from './use-composition-members-draft'

/** Edits the text a composition member puts before the names it contributes. */
export default function MemberPrefixEditor(
  props: ComponentProps<typeof MemberPrefixEditorForm>,
) {
  return (
    <Modal>
      <MemberPrefixEditorForm {...props} />
    </Modal>
  )
}

function MemberPrefixEditorForm({
  name,
  prefix,
  onSave,
  ...props
}: ComponentProps<typeof ModalTrigger> & {
  /** The member profile's name. */
  name: string
  prefix: string
  onSave: (prefix: string) => void
}) {
  const { setOpen } = useModal()

  const form = useForm({ defaultValues: { prefix } })

  const handleSave = form.handleSubmit(({ prefix: next }) => {
    onSave(next)
    setOpen(false)
  })

  return (
    <ProfileFieldDialog
      {...props}
      title={m.profile_members_prefix_editor_title({ name })}
      onOpen={() => form.reset({ prefix })}
      onSave={handleSave}
      saving={false}
      field={
        <Controller
          control={form.control}
          name="prefix"
          rules={{ validate: prefixErrorOf }}
          render={({ field, fieldState }) => (
            <div className="space-y-2">
              <Input label={m.profile_members_prefix_label()} {...field} />

              <p className="text-on-surface-variant px-1 text-xs">
                {m.profile_members_prefix_editor_hint({
                  max: MAX_PREFIX_CHARS,
                })}
              </p>

              <FieldError message={fieldState.error?.message} />
            </div>
          )}
        />
      }
    />
  )
}
