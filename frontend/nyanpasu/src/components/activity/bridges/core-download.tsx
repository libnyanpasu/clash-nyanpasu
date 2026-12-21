import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useClashCores, type ClashCoresDetail } from '@nyanpasu/query'
import type { ClashCore, UpdaterProgressSummary } from '@nyanpasu/rpc/types'
import { useBlockTask } from '../../providers/block-task-provider'
import { usePublish } from '../activity-provider'

type Download = {
  core: ClashCore
  item?: ClashCoresDetail | null
  api: ReturnType<typeof useClashCores>
}
const Downloads = createContext<{
  run: (download: Download) => Promise<void>
  progress: Partial<Record<ClashCore, UpdaterProgressSummary>>
  viewers: Set<symbol>
} | null>(null)

export function CoreDownloads({ children }: PropsWithChildren) {
  const publish = usePublish()
  const toast = useToast()
  const [progress, setProgress] = useState<
    Partial<Record<ClashCore, UpdaterProgressSummary>>
  >({})
  const [viewers] = useState(() => new Set<symbol>())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const run = async ({ core, item, api }: Download) => {
    const id = 'core.download:' + core
    const name = item?.name ?? core
    const task = {
      id,
      source: 'core',
      title: { key: 'activity_core_download', params: { name } },
      status: 'running',
    } as const
    publish({ type: 'task', task })
    setProgress((old) => ({ ...old, [core]: undefined }))
    try {
      const updaterId = await api.updateCore.mutateAsync(core)
      if (!updaterId) throw Error(m.settings_about_update_failed())
      while (alive.current) {
        const result = await api.inspectUpdaterSummary(updaterId)
        const { downloaded, total, speed, state } = result.downloader
        if (result.state === 'failed' || state === 'failed')
          throw Error(m.settings_about_update_failed())
        setProgress((old) => ({ ...old, [core]: result }))
        publish({
          type: 'task',
          task: {
            ...task,
            progress: total
              ? {
                  done: downloaded,
                  total,
                  rate: speed ?? undefined,
                  bytes: true,
                }
              : undefined,
          },
        })
        if (result.state === 'done') break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!alive.current) return
      await api.refetchVersions()
      publish({ type: 'finish', id, status: 'succeeded' })
      const params = { name, version: item?.latestVersion ?? '' }
      if (viewers.size)
        toast.show({
          message: m.activity_core_updated(params),
          duration: 'short',
        })
      else
        publish({
          type: 'upsert',
          notice: {
            key: id,
            source: 'core',
            severity: 'success',
            title: { key: 'activity_core_updated', params },
          },
        })
    } catch (error) {
      publish({ type: 'finish', id, status: 'failed' })
      if (viewers.size)
        await message(m.settings_about_update_failed(), {
          kind: 'error',
          error,
        })
      else
        publish({
          type: 'upsert',
          notice: {
            key: id,
            source: 'core',
            severity: 'error',
            title: { key: 'settings_about_update_failed' },
            detail: formatError(error),
            actions: [{ kind: 'details' }],
          },
        })
    }
  }
  return <Downloads value={{ progress, run, viewers }}>{children}</Downloads>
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
  const api = useClashCores()
  const updater = core ? downloads.progress[core] : undefined
  const task = useBlockTask('core-manager-update-' + core, async () => {
    if (core) await downloads.run({ core, item, api })
  })
  const progress = useMemo(() => {
    if (!updater || !task.isPending) {
      return 0
    }

    const { downloaded, total } = updater.downloader

    if (total <= 0) {
      return 0
    }
    return Math.min((downloaded / total) * 100, 100)
  }, [updater, task.isPending])

  const stateLabel = useMemo(() => {
    if (!updater || !task.isPending) {
      return null
    }

    const state = updater.state

    if (state === 'downloading') {
      const { downloaded, total, speed } = updater.downloader
      return `${formatBytes(downloaded)} / ${formatBytes(total)} · ${formatBytes(speed ?? 0)}/s`
    }

    if (state === 'decompressing') {
      return m.settings_clash_core_manager_card_decompressing()
    }

    if (state === 'replacing') {
      return m.settings_clash_core_manager_card_replacing()
    }

    if (state === 'restarting') {
      return m.settings_clash_core_manager_card_restarting()
    }

    if (state === 'done') {
      return m.settings_clash_core_manager_card_done()
    }

    return null
  }, [updater, task.isPending])

  return { task, progress, stateLabel }
}
