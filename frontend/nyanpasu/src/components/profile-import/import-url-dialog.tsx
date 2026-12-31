import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import { useBlockTaskContext } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useProfileUrlProbe } from '@nyanpasu/query'
import type {
  FolderId,
  ProfileId,
  RemoteProfileOptionsPatch_Deserialize,
} from '@nyanpasu/rpc/types'
import { IMPORT_TASK, ImportUrlConfirm } from './import-url-confirm'
import {
  ImportUrlProbing,
  ImportUrlProblem,
  ImportUrlProxyRetry,
} from './import-url-download'
import { ImportUrlEditor, ImportUrlLink } from './import-url-link'
import { importUrlPhase } from './import-url-phase'

export type ImportUrlRequest = {
  url: string
  /** A name the user gave; `null` keeps the name the import derives. */
  name: string | null
  option: RemoteProfileOptionsPatch_Deserialize | null
  /** Folder a Config joins; transforms are never foldered. */
  folder?: FolderId | null
}

/**
 * Downloads `entry.request.url`, suggests what it is, and imports it the way
 * the user confirms: kept as a remote subscription or imported once as a local
 * profile. The link may be changed and downloaded again on the way. The
 * provider controls this request/promise lifecycle for deep links and other
 * external entries; keep the root mounted through exit. Closing resolves the
 * request with the new profile, or `null` when cancelled.
 */
export default function ImportUrlDialog({
  open,
  entry,
  nextAttempt,
  onClose,
  onExitComplete,
}: {
  open: boolean
  /** The request shown, kept while the dialog closes. */
  entry: { id: number; request: ImportUrlRequest } | undefined
  /** A number no other download has had, request ids included. */
  nextAttempt: () => number
  onClose: (id: number, uid: ProfileId | null) => void
  onExitComplete: () => void
}) {
  // Closing mid-import would report a cancel for a profile being created.
  const importing =
    useBlockTaskContext().getTask(IMPORT_TASK)?.status === 'pending'

  return (
    <Dialog
      open={open}
      onOpenChange={(value) =>
        !value && !importing && entry && onClose(entry.id, null)
      }
    >
      <DialogContent
        surfaceClassName="w-[min(28rem,calc(100vw-2rem))]"
        dismissible={!importing}
        onExitComplete={onExitComplete}
      >
        <div
          className="flex min-h-0 flex-1 flex-col"
          data-slot="import-url-dialog"
        >
          <DialogHeader>
            <DialogTitle>{m.profile_import_url_title()}</DialogTitle>
          </DialogHeader>

          {entry && (
            <ImportUrlSession
              key={entry.id}
              id={entry.id}
              request={entry.request}
              importing={importing}
              nextAttempt={nextAttempt}
              onClose={onClose}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** One request: the link it now points at, and that link's download. */
function ImportUrlSession({
  id,
  request,
  importing,
  nextAttempt,
  onClose,
}: {
  id: number
  request: ImportUrlRequest
  importing: boolean
  nextAttempt: () => number
  onClose: (id: number, uid: ProfileId | null) => void
}) {
  const [session, setSession] = useState({
    url: request.url,
    option: request.option,
    attempt: id,
    // A request with no link yet starts by asking for one.
    isEditing: !request.url,
  })
  const { url, option, attempt, isEditing } = session

  // Nothing downloads while the link is being typed.
  const probe = useProfileUrlProbe(isEditing ? null : { url, option, attempt })
  const phase = importUrlPhase({
    isEditing,
    isFetching: probe.isFetching,
    data: probe.data,
    error: probe.error,
    importing,
  })

  const download = (url: string, option: ImportUrlRequest['option']) => {
    setSession({ url, option, attempt: nextAttempt(), isEditing: false })
  }

  if (phase.type === 'editing') {
    return <ImportUrlEditor url={url} option={option} onSubmit={download} />
  }

  const link = (
    <ImportUrlLink
      url={url}
      disabled={importing}
      onEdit={() => setSession({ ...session, isEditing: true })}
    />
  )

  if (phase.type === 'ready') {
    return (
      <ImportUrlConfirm
        key={attempt}
        url={url}
        option={option}
        givenName={request.name}
        folder={request.folder ?? null}
        probe={phase.probe}
        importing={phase.importing}
        onImported={(uid) => onClose(id, uid)}
        // Whoever typed the link here goes back to it rather than cancelling.
        onBack={
          request.url
            ? undefined
            : () => setSession({ ...session, isEditing: true })
        }
      >
        {link}
      </ImportUrlConfirm>
    )
  }

  return (
    <>
      <DialogBody className="gap-3">
        {link}

        {phase.type === 'probing' && <ImportUrlProbing />}

        {phase.type === 'failed' && (
          <ImportUrlProblem
            data-slot="import-url-dialog-error"
            title={m.profile_import_url_probe_failed_title()}
            description={formatError(phase.error)}
          >
            {!option?.with_proxy && (
              <ImportUrlProxyRetry
                onClick={() =>
                  download(url, {
                    ...option,
                    with_proxy: true,
                    self_proxy: false,
                  })
                }
              />
            )}
          </ImportUrlProblem>
        )}

        {phase.type === 'unsupported' && (
          <ImportUrlProblem
            data-slot="import-url-dialog-unsupported"
            title={m.profile_import_url_unsupported()}
            description={m.profile_import_url_unsupported_hint()}
          />
        )}
      </DialogBody>

      <DialogFooter>
        <DialogClose type="button">{m.common_cancel()}</DialogClose>

        {phase.type !== 'probing' && (
          <Button variant="flat" onClick={() => download(url, option)}>
            {m.profile_import_url_retry()}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
