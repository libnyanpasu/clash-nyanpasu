import { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
import { m } from '@/paraglide/messages'
import { canUpdateCoreVersion } from '@nyanpasu/query'
import { CoreFamilySection } from './core-family-section'
import { CurrentCoreCard } from './current-core-card'
import { useCoreManager } from './use-core-manager'

export default function CoreManagerCard() {
  const {
    canCall,
    clashCores,
    currentCoreKey,
    currentCore,
    coreView,
    operationError,
    switchCoreTask,
    restartSidecarTask,
    handleFetchRemote,
    isRefreshingCatalog,
    refreshCatalogError,
    isLoading,
    isLocked,
  } = useCoreManager()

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
        update={currentCoreUpdate}
        onRestart={() => restartSidecarTask.execute()}
        onSwitchMihomo={() => switchCoreTask.execute('mihomo')}
      />

      <CoreFamilySection
        cores={clashCores.data}
        locked={isLocked}
        isLoading={isLoading}
        canRefreshCatalog={canCall('refresh_core_catalog')}
        isRefreshingCatalog={isRefreshingCatalog}
        refreshCatalogError={refreshCatalogError}
        updatedAt={updatedAt}
        onFetchRemote={handleFetchRemote}
        onSelect={(core) => switchCoreTask.execute(core)}
      />
    </div>
  )
}
