import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import { limitAsync } from 'es-toolkit'
import { useImperativeHandle, useState, type Ref } from 'react'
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
} from '@nyanpasu/ui/alert-dialog'
import { Button } from '@nyanpasu/ui/button'
import { GlassControlGroup } from '@nyanpasu/ui/glass-control-group'
import { SwitchItem } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useDeleteClashConnections } from '@nyanpasu/query'
import type { SearchFilter } from '../../../_modules/traffic-filters'
import { useActiveConnectionRows } from './use-connection-rows'

// The core closes one connection per call.
const CLOSE_CONCURRENCY = 8

export type CloseConnectionsHandle = {
  /** Asks before closing, as the button does. */
  ask: () => void
}

/**
 * Closes the listed live connections, or every one while nothing narrows the
 * list, after asking. It reads the rows on its own, so each sample re-renders
 * it alone and not the page around it.
 */
export default function CloseConnections({
  ref,
  search,
  proxy,
  filters,
}: {
  ref?: Ref<CloseConnectionsHandle>
  search: string
  proxy?: string | null
  filters: SearchFilter[]
}) {
  const { rows, total } = useActiveConnectionRows({ search, proxy, filters })

  const filtered = Boolean(search || proxy || filters.length > 0)

  const count = filtered ? rows.length : total

  const deleteConnections = useDeleteClashConnections()

  const [open, setOpen] = useState(false)

  // What was listed when asking: the list keeps changing behind the dialog.
  const [asked, setAsked] = useState({
    ids: [] as string[],
    total: 0,
    filtered: false,
  })

  const [closeEvery, setCloseEvery] = useState(false)

  const ask = () => {
    if (count === 0) {
      return
    }

    setAsked({ ids: rows.map((row) => row.id), total, filtered })
    setCloseEvery(false)
    setOpen(true)
  }

  useImperativeHandle(ref, () => ({ ask }))

  const everything = !asked.filtered || closeEvery

  const askedCount = everything ? asked.total : asked.ids.length

  const handleConfirm = useLockFn(async () => {
    const close = limitAsync(
      (id: string | null) => deleteConnections.mutateAsync(id),
      CLOSE_CONCURRENCY,
    )

    const targets = everything ? [null] : asked.ids

    const failures = (await Promise.allSettled(targets.map(close))).filter(
      (result) => result.status === 'rejected',
    )

    if (failures.length > 0) {
      message(
        everything
          ? m.connections_close_all_failed()
          : m.connections_close_failed({
              failed: String(failures.length),
              total: String(targets.length),
            }),
        { kind: 'error', error: failures[0].reason },
      )
    }
  })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => (next ? ask() : setOpen(false))}
    >
      <GlassControlGroup
        className="ml-auto shrink-0"
        data-slot="connections-close"
      >
        <AlertDialogTrigger asChild>
          <Button
            variant="glass"
            className="flex items-center gap-2 whitespace-nowrap"
            disabled={count === 0}
          >
            <PowerSettingsNewRounded className="size-5" />

            <span>
              {filtered
                ? m.connections_close_count({ count: String(count) })
                : m.connections_close_all()}
            </span>
          </Button>
        </AlertDialogTrigger>
      </GlassControlGroup>

      <AlertDialogContent size="sm" tone="destructive">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m.connections_close_confirm_title({ count: askedCount })}
          </AlertDialogTitle>

          <AlertDialogDescription>
            {everything
              ? m.connections_close_confirm_all()
              : m.connections_close_confirm_filtered()}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {asked.filtered && (
          <div className="px-4 py-2">
            <SwitchItem
              className="text-sm"
              checked={closeEvery}
              onCheckedChange={setCloseEvery}
              aria-label={m.connections_close_confirm_instead({
                count: String(asked.total),
              })}
            >
              <span>
                {m.connections_close_confirm_instead({
                  count: String(asked.total),
                })}
              </span>
            </SwitchItem>
          </div>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

          <AlertDialogAction onClick={handleConfirm}>
            {m.common_close()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
