import { Alert } from '@nyanpasu/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  useAlertDialog,
} from '@nyanpasu/ui/alert-dialog'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import type { SyncDeletionApproval } from '@nyanpasu/rpc/types'

type DeletionNoticeProps = {
  approval: SyncDeletionApproval
  pending: boolean
  onConfirm: (id: string) => Promise<boolean>
}

export default function SyncDeletionNotice(props: DeletionNoticeProps) {
  return (
    <AlertDialog>
      <Alert tone="warning" role="status" className="flex-col">
        <p>{m.settings_sync_deletion_warning()}</p>
        <AlertDialogTrigger asChild>
          <Button variant="stroked" disabled={props.pending}>
            {m.settings_sync_deletion_review()}
          </Button>
        </AlertDialogTrigger>
      </Alert>

      <SyncDeletionDialog {...props} />
    </AlertDialog>
  )
}

function SyncDeletionDialog({
  approval,
  pending,
  onConfirm,
}: DeletionNoticeProps) {
  const { setOpen } = useAlertDialog()

  const confirm = async () => {
    if (await onConfirm(approval.id)) setOpen(false)
  }

  return (
    <AlertDialogContent tone="destructive" dismissible={!pending}>
      <AlertDialogHeader>
        <AlertDialogTitle>{m.settings_sync_deletion_title()}</AlertDialogTitle>
        <AlertDialogDescription>
          {m.settings_sync_deletion_description({
            count: approval.items.length,
            total: approval.total_files,
          })}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <ul className="min-h-0 list-disc space-y-1 overflow-auto pl-5 text-sm wrap-anywhere">
        {approval.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>
          {m.common_cancel()}
        </AlertDialogCancel>
        <AlertDialogAction
          destructive
          loading={pending}
          disabled={pending}
          onClick={async (event) => {
            event.preventDefault()
            await confirm()
          }}
        >
          {m.settings_sync_deletion_confirm()}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
