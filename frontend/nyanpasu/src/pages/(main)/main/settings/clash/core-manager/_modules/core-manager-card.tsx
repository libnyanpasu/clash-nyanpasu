import { useEffect, useRef, useState } from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import {
  useCoreDownloadBusy,
  useCoreUpdateTask,
} from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import {
  useBlockTask,
  useBlockTaskContext,
} from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useLockFn } from '@nyanpasu/hooks'
import {
  canUpdateCoreVersion,
  ClashCores,
  useClashCores,
  useCoreView,
  useDeleteClashConnections,
  useSetting,
} from '@nyanpasu/query'
import type { ClashCore_Serialize as ClashCore } from '@nyanpasu/rpc/types'
import { CoreFamilySection } from './core-family-section'
import { CoreVariantDialog } from './core-variants'
import { CurrentCoreCard, type CoreOperationError } from './current-core-card'

// Every core-manager task key starts with this prefix; a pending one locks the page.
const CORE_MANAGER_TASK_PREFIX = 'core-manager-'

export default function CoreManagerCard({
  repair = false,
}: { repair?: boolean } = {}) {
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
  // Controlled dialog shared across all 6 core slots; `variantCore` stays mounted
  // across close so AdaptiveDialog can finish its exit animation cleanly.
  const [variantDialogOpen, setVariantDialogOpen] = useState(false)
  const [variantCore, setVariantCore] = useState<ClashCore | null>(null)
  const openedForRepairRef = useRef(false)

  const currentCore = currentCoreKey
    ? clashCores.data?.[currentCoreKey]
    : undefined

  useEffect(() => {
    if (!repair) {
      openedForRepairRef.current = false
      return
    }

    if (openedForRepairRef.current || !currentCoreKey || !currentCore?.slot) {
      return
    }

    openedForRepairRef.current = true
    setVariantCore(currentCoreKey)
    setVariantError(null)
    setVariantDialogOpen(true)
  }, [repair, currentCoreKey, currentCore?.slot])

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

  const saveVariant = useBlockTask(
    'core-manager-variant',
    async (coreType: ClashCore, tags: string[]) => {
      setVariantError(null)

      try {
        await setVariant.mutateAsync({ coreType, tags })
        toast.show({
          message: m.settings_clash_core_manager_save_success(),
          duration: 'short',
        })
      } catch (error) {
        console.error(error)
        setVariantError(formatError(error))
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

  const blocked = currentCore?.slot?.blocked ?? null
  const mihomo = clashCores.data?.mihomo?.slot
  const canSwitch =
    Boolean(blocked) &&
    currentCoreKey !== 'mihomo' &&
    Boolean(mihomo) &&
    !mihomo?.blocked &&
    canCall('change_clash_core')
  const canRepair =
    Boolean(blocked) && !currentCore?.offer?.blocked && canCall('update_core')
  const updatedAt = currentCore?.catalog?.updated_at
  const canUpdate =
    !blocked &&
    !currentCore?.offer?.blocked &&
    canCall('update_core') &&
    canUpdateCoreVersion(
      currentCoreKey,
      currentCore?.slot?.version,
      currentCore?.offer?.version,
      currentCore?.slot?.source === 'invalid',
    )
  const updateActionLabel =
    currentCore?.slot?.source === 'invalid'
      ? m.settings_clash_core_manager_card_reinstall_core()
      : m.settings_clash_core_manager_card_click_to_update()

  const currentCoreUpdate = useCoreUpdateTask(currentCoreKey, currentCore)

  const activeVariantCore = variantCore ?? currentCoreKey ?? null
  const activeVariantItem = activeVariantCore
    ? (clashCores.data?.[activeVariantCore] ?? {
        name: ClashCores[activeVariantCore],
      })
    : null
  const activeVariantUpdate = useCoreUpdateTask(
    activeVariantCore,
    activeVariantItem,
  )

  const handleOpenVariants = (core: ClashCore) => {
    setVariantCore(core)
    setVariantError(null)
    setVariantDialogOpen(true)
  }

  return (
    <div
      data-slot="core-manager-card"
      aria-busy={isLocked}
      className="flex flex-col gap-4"
    >
      <CurrentCoreCard
        coreKey={currentCoreKey}
        item={currentCore}
        viewKind={coreView.kind}
        blocked={blocked}
        operationError={operationError}
        isLoading={isLoading}
        isLocked={isLocked}
        canUpdate={canUpdate}
        canRestart={canCall('restart_sidecar')}
        canRepair={canRepair}
        canSwitch={canSwitch}
        isRestarting={restartSidecarTask.isPending}
        updateActionLabel={updateActionLabel}
        updateProgress={currentCoreUpdate.progress}
        updateIndeterminate={currentCoreUpdate.indeterminate}
        updateStateLabel={currentCoreUpdate.stateLabel}
        isUpdating={currentCoreUpdate.task.isPending}
        onUpdate={() => currentCoreUpdate.task.execute()}
        onRestart={() => restartSidecarTask.execute()}
        onSwitchMihomo={() => switchCoreTask.execute('mihomo')}
        onOpenVariants={() =>
          currentCoreKey && handleOpenVariants(currentCoreKey)
        }
      />

      <CoreFamilySection
        cores={clashCores.data}
        locked={isLocked}
        isLoading={isLoading}
        canRefreshCatalog={canCall('refresh_core_catalog')}
        isRefreshingCatalog={fetchRemote.isPending}
        refreshCatalogError={fetchRemote.isError}
        updatedAt={updatedAt}
        onFetchRemote={handleFetchRemote}
        onSelect={(core) => switchCoreTask.execute(core)}
        onOpenVariants={handleOpenVariants}
      />

      <CoreVariantDialog
        open={variantDialogOpen}
        onOpenChange={(open) => {
          setVariantDialogOpen(open)
          if (!open) {
            setVariantError(null)
          }
        }}
        item={activeVariantItem}
        locked={isLocked}
        error={variantError}
        onSave={(tags) =>
          activeVariantCore && saveVariant.execute(activeVariantCore, tags)
        }
        onInstall={() => activeVariantUpdate.task.execute()}
      />
    </div>
  )
}
