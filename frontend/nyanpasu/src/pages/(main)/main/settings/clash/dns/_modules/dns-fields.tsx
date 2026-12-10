import { useState } from 'react'
import {
  Dialog,
  DialogTrigger,
  FormDialogContent,
  useDialog,
} from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import { ItemAction, ItemSwitch } from '@nyanpasu/ui/item-group'
import type { DnsValues } from '@/hooks/use-dns-settings'
import { m } from '@/paraglide/messages'
import { useDnsDraft } from './dns-draft'

type BooleanKey = {
  [K in keyof DnsValues]: DnsValues[K] extends boolean ? K : never
}[keyof DnsValues]

/** A `dns` switch, shown only when the selected core reads its key. */
export function DnsSwitch({
  field,
  label,
  description,
  locked,
}: {
  field: BooleanKey
  label: string
  description?: string
  /** Shown on and not editable, such as `enable` while TUN is on. */
  locked?: boolean
}) {
  const { draft, updateDns, reads } = useDnsDraft()

  if (!reads(field)) {
    return null
  }

  return (
    <ItemSwitch
      data-slot="dns-switch-card"
      title={label}
      description={description}
      checked={locked || draft.dns[field]}
      disabled={locked}
      onCheckedChange={(checked) => updateDns({ [field]: checked })}
    />
  )
}

function DnsTextFieldDialog({
  field,
  label,
  placeholder,
}: {
  field: 'listen' | 'fake-ip-range' | 'fake-ip-range6'
  label: string
  placeholder: string
}) {
  const { setOpen } = useDialog()
  const { draft, updateDns } = useDnsDraft()
  const current = draft.dns[field] ?? ''
  const [value, setValue] = useState(current)

  const handleSubmit = () => {
    updateDns({ [field]: value.trim() || null })
    setOpen(false)
  }

  return (
    <>
      <DialogTrigger asChild>
        <ItemAction
          data-slot="dns-text-field-card"
          title={label}
          description={current || placeholder}
        />
      </DialogTrigger>

      <FormDialogContent
        title={label}
        submitLabel={m.common_apply()}
        cancelLabel={m.common_cancel()}
        onOpen={() => setValue(draft.dns[field] ?? '')}
        onSubmit={handleSubmit}
      >
        <Input
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoFocus
        />
      </FormDialogContent>
    </>
  )
}

/** A text `dns` key edited in an A17 FormDialog and left unset when empty. */
export function DnsTextField({
  field,
  label,
  placeholder,
}: {
  field: 'listen' | 'fake-ip-range' | 'fake-ip-range6'
  label: string
  placeholder: string
}) {
  const { reads } = useDnsDraft()

  if (!reads(field)) {
    return null
  }

  return (
    <Dialog>
      <DnsTextFieldDialog
        field={field}
        label={label}
        placeholder={placeholder}
      />
    </Dialog>
  )
}
