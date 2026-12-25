import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useClashCores, type ClashCoresDetail } from '@nyanpasu/query'
import type { ClashCore, Task_Serialize } from '@nyanpasu/rpc/types'
import { useBlockTask } from '../../providers/block-task-provider'
import { useActivityControls } from '../activity-controls'

type Download = {
  core: ClashCore
  enrollService: boolean
  item?: ClashCoresDetail | null
  api: ReturnType<typeof useClashCores>
}
type Ticket = Download & {
  run?: string
  early: Map<string, { task: Task_Serialize; live: boolean }>
}
const Downloads = createContext<{
  run: (download: Download) => Promise<void>
  viewers: Set<symbol>
} | null>(null)

export function CoreDownloads({ children }: PropsWithChildren) {
  const toast = useToast()
  const [viewers] = useState(() => new Set<symbol>())
  const { report, snackbar } = useActivityControls() ?? {}
  const tickets = useRef(new Map<ClashCore, Ticket>())
  const alive = useRef(false)

  useEffect(() => {
    alive.current = true
    const pending = tickets.current
    return () => {
      alive.current = false
      pending.clear()
    }
  }, [])

  const finish = useCallback(
    (ticket: Ticket, task: Task_Serialize, live: boolean) => {
      if (tickets.current.get(ticket.core) !== ticket) return
      tickets.current.delete(ticket.core)
      ticket.api.refetchVersions()
      if (!live || document.hidden) return
      const name = ticket.item?.name ?? ticket.core
      const success = task.status === 'succeeded'
      const title = success
        ? m.activity_core_updated_name({ name })
        : m.activity_core_download_failed({ name })
      if (viewers.size && success) {
        toast.show({
          message: title,
          duration: 'short',
        })
        return
      }
      snackbar?.({ message: title, tone: success ? 'default' : 'error' })
    },
    [viewers, snackbar, toast],
  )

  useEffect(() => {
    const snapshot = report?.snapshot
    if (!snapshot || !('tasks' in snapshot)) return
    const live = new Set(
      report.live?.changes.flatMap((c) =>
        c.kind === 'put_history' ? [c.value.id] : [],
      ),
    )
    for (const row of snapshot.history) {
      if (row.item.kind !== 'task') continue
      const { task } = row.item
      if (task.run_ref.kind !== 'core_download') continue
      const ticket = tickets.current.get(task.run_ref.core)
      if (!ticket) continue
      const id = task.run_ref.updater_id
      if (!ticket.run) {
        if (!ticket.early.has(id))
          ticket.early.set(id, { task, live: live.has(row.id) })
      } else if (ticket.run === id) finish(ticket, task, live.has(row.id))
    }
  }, [report, finish])

  const run = async (download: Download) => {
    const { core, api } = download
    if (tickets.current.has(core)) return
    const ticket: Ticket = { ...download, early: new Map() }
    tickets.current.set(core, ticket)
    try {
      const id = await api.updateCore.mutateAsync({
        coreType: core,
        enrollService: download.enrollService,
      })
      if (id == null) throw Error(m.settings_about_update_failed())
      if (!alive.current) return
      ticket.run = String(id)
      const early = ticket.early.get(ticket.run)
      if (early) finish(ticket, early.task, early.live)
    } catch (error) {
      tickets.current.delete(core)
      if (alive.current && viewers.size)
        await message(m.settings_about_update_failed(), {
          kind: 'error',
          error,
        })
    }
  }
  return <Downloads value={{ run, viewers }}>{children}</Downloads>
}

export function useCoreDownloadBusy() {
  const controls = useActivityControls()
  const snapshot = controls?.report?.snapshot
  if (!controls || controls.readOnly) return false
  if (controls.state !== 'ready') return true
  return Boolean(
    snapshot &&
    'tasks' in snapshot &&
    snapshot.tasks.some((t) => t.run_ref.kind === 'core_download'),
  )
}

export function useCoreUpdateTask(
  core?: ClashCore | null,
  item?: ClashCoresDetail | null,
) {
  const downloads = useContext(Downloads)
  if (!downloads) throw Error('CoreDownloads missing')
  const { viewers } = downloads
  useEffect(() => {
    const token = Symbol('core manager')
    viewers.add(token)
    return () => {
      viewers.delete(token)
    }
  }, [viewers])
  const api = useClashCores({ enabled: false })
  const snapshot = useActivityControls()?.report?.snapshot
  const tasks = snapshot && 'tasks' in snapshot ? snapshot.tasks : []
  const active = tasks.find(
    (task) =>
      task.run_ref.kind === 'core_download' && task.run_ref.core === core,
  )
  const task = useBlockTask(
    'core-manager-update-' + core,
    async (enrollService?: boolean) => {
      if (core && !active)
        await downloads.run({
          core,
          item,
          api,
          enrollService: enrollService ?? false,
        })
    },
  )
  let progress = 0
  let hasDeterminateProgress = false
  let stateLabel: string | null = null
  const bytes = active?.progress
  if (active?.step === 'downloading' && bytes?.kind === 'bytes') {
    const done = Number(bytes.done)
    const total = Number(bytes.total)
    if (total > 0) {
      progress = Math.min(100, (done / total) * 100)
      hasDeterminateProgress = true
    }
    stateLabel = `${formatBytes(done)} / ${formatBytes(total)} · ${formatBytes(Number(bytes.per_second ?? 0))}/s`
  }
  if (active?.step === 'decompressing')
    stateLabel = m.settings_clash_core_manager_card_decompressing()
  if (active?.step === 'replacing')
    stateLabel = m.settings_clash_core_manager_card_replacing()
  if (active?.step === 'restarting')
    stateLabel = m.settings_clash_core_manager_card_restarting()
  return {
    task: { ...task, isPending: task.isPending || Boolean(active) },
    progress,
    indeterminate: !hasDeterminateProgress,
    stateLabel,
  }
}
