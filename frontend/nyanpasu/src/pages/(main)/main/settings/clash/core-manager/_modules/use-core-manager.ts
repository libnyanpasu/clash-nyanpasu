import { useState } from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { useCoreDownloadBusy } from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import {
  useBlockTask,
  useBlockTaskContext,
} from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useClashCores,
  useCoreView,
  useDeleteClashConnections,
  useSetting,
} from '@nyanpasu/query'
import type { ClashCore_Serialize as ClashCore } from '@nyanpasu/rpc/types'

export interface CoreOperationError {
  title: string
  detail: string
  failedAt: number
}

// Every core-manager task key starts with this prefix; a pending one locks the page.
const CORE_MANAGER_TASK_PREFIX = 'core-manager-'

export function useCoreManager() {
  const { canCall } = useCapabilities()
  const {
    query: clashCores,
    upsert: switchCore,
    restartSidecar,
    fetchRemote,
    setVariant,
  } = useClashCores({
    details: canCall('list_core_slots') && canCall('inspect_core_catalog'),
  })

  const deleteConnections = useDeleteClashConnections()
  const { value: currentCoreKey } = useSetting('core')
  const { view: coreView } = useCoreView()
  const toast = useToast()

  const [operationError, setOperationError] =
    useState<CoreOperationError | null>(null)
  const [variantError, setVariantError] = useState<string | null>(null)

  const currentCore = currentCoreKey
    ? clashCores.data?.[currentCoreKey]
    : undefined

  const switchCoreTask = useBlockTask(
    'core-manager-switch',
    async (core: ClashCore) => {
      setOperationError(null)

      try {
        if (!currentCore?.slot?.blocked && coreView.kind === 'running') {
          await deleteConnections.mutateAsync(null)
        }

        await switchCore.mutateAsync(core)

        toast.show({
          message: m.settings_clash_core_manager_card_loading_success(),
          duration: 'short',
        })
      } catch (error) {
        console.error(error)
        setOperationError({
          title: m.settings_clash_core_manager_card_loading_error(),
          detail: formatError(error),
          failedAt: Date.now(),
        })
      }
    },
  )

  const restartSidecarTask = useBlockTask(
    'core-manager-restart-sidecar',
    async () => {
      setOperationError(null)

      try {
        await restartSidecar()

        toast.show({
          message: m.settings_clash_core_manager_card_restart_sidecar_success(),
          duration: 'short',
        })
      } catch (error) {
        console.error(error)
        setOperationError({
          title: m.settings_clash_core_manager_card_restart_sidecar_error(),
          detail: formatError(error),
          failedAt: Date.now(),
        })
      }
    },
  )

  const saveVariantTask = useBlockTask(
    'core-manager-variant',
    async (coreType: ClashCore, tags: string[]) => {
      setVariantError(null)

      try {
        await setVariant.mutateAsync({ coreType, tags })
        toast.show({
          message: m.settings_clash_core_manager_save_success(),
          duration: 'short',
        })

        return true
      } catch (error) {
        console.error(error)
        setVariantError(formatError(error))

        return false
      }
    },
  )

  const handleFetchRemote = useLockFn(async () => {
    try {
      await fetchRemote.mutateAsync()
    } catch (error) {
      console.error(error)
    }
  })

  const { tasks } = useBlockTaskContext()
  const downloading = useCoreDownloadBusy()
  const isOperating =
    downloading ||
    Object.values(tasks).some(
      (task) =>
        task.status === 'pending' &&
        task.id.startsWith(CORE_MANAGER_TASK_PREFIX),
    )

  const isLoading =
    clashCores.isPending ||
    clashCores.isFetching ||
    switchCoreTask.isPending ||
    fetchRemote.isPending

  const isLocked = isOperating || clashCores.isPending || fetchRemote.isPending

  return {
    canCall,
    clashCores,
    currentCoreKey,
    currentCore,
    coreView,
    operationError,
    variantError,
    setVariantError,
    switchCoreTask,
    restartSidecarTask,
    saveVariantTask,
    handleFetchRemote,
    isRefreshingCatalog: fetchRemote.isPending,
    refreshCatalogError: fetchRemote.isError,
    isLoading,
    isLocked,
  }
}
