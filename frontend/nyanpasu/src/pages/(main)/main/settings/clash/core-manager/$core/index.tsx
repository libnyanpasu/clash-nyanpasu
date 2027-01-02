import CheckRounded from '~icons/material-symbols/check-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import VerifiedUserRounded from '~icons/material-symbols/verified-user-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { AnimatedHeight, AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { RadioCard, RadioGroup } from '@nyanpasu/ui/radio-group'
import { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { FloatingSaveDock } from '@/components/floating-save-dock'
import { PageTitle } from '@/components/page-title'
import { UnsavedLeaveGuard } from '@/components/unsaved-leave-guard'
import useCoreIcon from '@/hooks/use-core-icon'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import {
  canUpdateCoreVersion,
  ClashCores,
  type ClashCoresDetail,
} from '@nyanpasu/query'
import type {
  CatalogSlot_Serialize,
  ChecksumKind,
  ClashCore_Serialize as ClashCore,
  ResourceTag_Serialize,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { CoreStateBadge } from '../_modules/core-state-badge'
import { CoreUpdateProgress } from '../_modules/core-update-progress'
import {
  checksumLabel,
  getExtraVariantLabels,
  getInstalledVariant,
  SOURCE_LABELS,
  tagLabel,
  variantKey,
} from '../_modules/core-variants'
import {
  CoreVersion,
  getCorePageTitle,
  isClashCore,
} from '../_modules/core-version'
import { useCoreManager } from '../_modules/use-core-manager'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/core-manager/$core/',
)({
  params: {
    parse: ({ core }) => {
      if (!isClashCore(core)) throw notFound()

      return { core }
    },
    stringify: ({ core }) => ({ core }),
  },
  component: RouteComponent,
  staticData: {
    crumb: {
      title: ({ params }) =>
        isClashCore(params.core) ? getCorePageTitle(params.core) : params.core,
    },
  },
})

function VariantOptionDescription({
  version,
  checksum,
  tags,
  blocked,
}: {
  version: string | null
  checksum: ChecksumKind
  tags: ResourceTag_Serialize[]
  blocked: CatalogSlot_Serialize['variants'][number]['blocked']
}) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
        {version && <span className="font-medium">{version}</span>}
        {version && <span aria-hidden>·</span>}
        <span>{checksumLabel(checksum)}</span>
      </span>

      {tags.map((tag) =>
        tag.description ? (
          <span key={tag.id} className="mt-0.5 block opacity-85">
            {tag.description}
          </span>
        ) : null,
      )}

      {blocked && (
        <span className="text-error mt-1 block font-medium">
          {coreBlockMessage(blocked)}
        </span>
      )}
    </>
  )
}

function StatusItem({
  core,
  item,
  isCurrent,
  isLoading,
}: {
  core: ClashCore
  item: ClashCoresDetail
  isCurrent: boolean
  isLoading: boolean
}) {
  const icon = useCoreIcon(core)
  const { slot, offer } = item
  const source = slot?.source
  const extraVariants = getExtraVariantLabels(item)

  const subtitle = (() => {
    if (source === 'missing') {
      if (offer?.version) {
        return m.settings_clash_core_manager_available_version({
          version: offer.version,
        })
      }

      if (offer?.blocked) {
        return coreBlockMessage(offer.blocked)
      }

      return null
    }

    if (source === 'invalid') {
      return SOURCE_LABELS.invalid()
    }

    if (source) {
      return [SOURCE_LABELS[source](), ...extraVariants].join(' · ')
    }

    return null
  })()

  return (
    <ItemGroup>
      <Item data-slot="core-variant-status" className="py-4">
        <img src={icon} alt="" className="size-10 shrink-0 object-contain" />

        <ItemContent>
          <ItemTitle className="flex flex-wrap items-center">
            <span
              className={cn(
                'min-w-0 wrap-anywhere tabular-nums transition-opacity motion-reduce:transition-none',
                isLoading && 'opacity-60',
              )}
            >
              <CoreVersion
                core={core}
                item={item}
                isLoading={isLoading}
                skeletonClassName="w-24"
              />
            </span>

            <CoreStateBadge visible={isCurrent}>
              <CheckRounded aria-hidden />
              {m.settings_clash_core_manager_card_in_use()}
            </CoreStateBadge>
          </ItemTitle>

          <ItemDescription className="wrap-anywhere tabular-nums">
            <AnimatedHeight>
              <ActionSwap contentKey={subtitle}>{subtitle}</ActionSwap>
            </AnimatedHeight>
          </ItemDescription>
        </ItemContent>
      </Item>
    </ItemGroup>
  )
}

type InstallMode = 'install' | 'reinstall' | 'update'

export function CoreVariantView({ core }: { core: ClashCore }) {
  const {
    canCall,
    clashCores,
    currentCoreKey,
    variantError,
    setVariantError,
    saveVariantTask,
    isLoading,
    isLocked,
  } = useCoreManager()

  const item: ClashCoresDetail = clashCores.data?.[core] ?? {
    name: ClashCores[core],
  }
  const { slot, catalog, offer } = item
  const savedKey = catalog ? variantKey(catalog.selected_tags) : ''

  // `null` mirrors the saved variant until the user picks a different choice.
  // Keeping it outside catalog props preserves the draft across background refetches.
  const [draftKey, setDraftKey] = useState<string | null>(null)

  const activeKey = draftKey ?? savedKey
  const installed = getInstalledVariant(item)
  const options =
    catalog?.variants.map((variant) => ({
      ...variant,
      isInstalled: variant === installed,
      key: variantKey(variant.tags.map((tag) => tag.id)),
    })) ?? []
  const choice = options.find((option) => option.key === activeKey)
  const savedChoice = options.find((option) => option.key === savedKey)
  const unavailable =
    Boolean(catalog) && !options.some((option) => option.key === savedKey)
  const changed = Boolean(catalog) && draftKey !== null && draftKey !== savedKey

  const canSave = Boolean(catalog) && canCall('set_core_variant')
  const canInstall =
    Boolean(catalog) && options.length > 0 && canCall('update_core')

  const coreUpdate = useCoreUpdateTask(core, item)

  // Install acts on the saved variant; an unsaved draft disables the action
  // without pretending the draft is already the target to install.
  const installTarget = savedChoice ?? choice
  let installMode: InstallMode = 'install'
  if (installTarget?.isInstalled) {
    installMode = canUpdateCoreVersion(
      slot?.core,
      slot?.version,
      installTarget.version,
    )
      ? 'update'
      : 'reinstall'
  }

  const installTitle =
    installMode === 'update'
      ? m.settings_clash_core_manager_update_variant()
      : installMode === 'reinstall'
        ? m.settings_clash_core_manager_reinstall()
        : m.settings_clash_core_manager_install()

  const installButtonLabel =
    installMode === 'update'
      ? m.settings_clash_core_manager_card_update_action()
      : installMode === 'reinstall'
        ? m.settings_clash_core_manager_reinstall_action()
        : m.settings_clash_core_manager_card_download_action()

  const installDescription = changed
    ? m.settings_clash_core_manager_save_before_install()
    : installMode === 'update'
      ? m.settings_clash_core_manager_update_description()
      : installMode === 'reinstall'
        ? m.settings_clash_core_manager_reinstall_description()
        : m.settings_clash_core_manager_install_description()

  const installDisabled =
    isLocked || changed || !choice || Boolean(choice.blocked)

  const handleSave = async (): Promise<boolean> => {
    if (!choice) {
      return false
    }

    const saved = await saveVariantTask.execute(
      core,
      choice.tags.map((tag) => tag.id),
    )

    if (saved) {
      setDraftKey(null)
    }

    return Boolean(saved)
  }

  const handleDiscard = () => {
    setDraftKey(null)
    setVariantError(null)
  }

  const handleSelectVariant = (nextKey: string) => {
    setVariantError(null)
    setDraftKey(nextKey === savedKey ? null : nextKey)
  }

  return (
    <>
      <div
        data-slot="core-variant-details"
        aria-busy={isLocked}
        className="flex flex-col px-4 pb-20 [overflow-wrap:anywhere]"
      >
        <StatusItem
          core={core}
          item={item}
          isCurrent={core === currentCoreKey}
          isLoading={isLoading}
        />

        <AnimatePresence initial={false}>
          {variantError && (
            <AnimatedItem key={`error:${variantError}`}>
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="error"
                  icon={<ErrorRounded />}
                  data-slot="core-variant-error"
                >
                  <AlertContent>
                    <AlertDescription className="wrap-anywhere">
                      {variantError}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {slot?.unanchored && (
            <AnimatedItem key="service-notice">
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="warning"
                  icon={<VerifiedUserRounded />}
                  data-slot="core-variant-service-notice"
                >
                  <AlertContent>
                    <AlertDescription>
                      {m.settings_clash_core_manager_service()}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {unavailable && catalog && (
            <AnimatedItem key="unavailable-notice">
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="warning"
                  icon={<WarningRounded />}
                  data-slot="core-variant-unavailable-notice"
                >
                  <AlertContent>
                    <AlertDescription className="wrap-anywhere">
                      {m.settings_clash_core_manager_unavailable()}{' '}
                      {catalog.selected_tags.join(' · ')}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {catalog && options.length === 0 && (
            <AnimatedItem key="unsupported-slot">
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="neutral"
                  icon={<InfoOutlineRounded />}
                >
                  <AlertContent>
                    <AlertDescription>
                      {coreBlockMessage('unsupported_slot')}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {!catalog && offer?.blocked && (
            <AnimatedItem key={`offer-blocked:${offer.blocked}`}>
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="neutral"
                  icon={<InfoOutlineRounded />}
                >
                  <AlertContent>
                    <AlertDescription>
                      {coreBlockMessage(offer.blocked)}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {!offer && canCall('refresh_core_catalog') && (
            <AnimatedItem key="refresh-hint">
              <div className="pt-4">
                <p className="text-on-surface-variant px-4 text-xs leading-relaxed">
                  {m.settings_clash_core_manager_refresh_hint()}
                </p>
              </div>
            </AnimatedItem>
          )}

          {!canCall('update_core') && (
            <AnimatedItem key="desktop-notice">
              <div className="pt-4">
                <Alert
                  variant="tonal"
                  tone="neutral"
                  icon={<InfoOutlineRounded />}
                  data-slot="core-variant-desktop-notice"
                >
                  <AlertContent>
                    <AlertDescription>
                      {m.settings_clash_core_manager_desktop()}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </div>
            </AnimatedItem>
          )}

          {catalog && options.length > 0 && (
            // The bleed keeps the focus outline of the cards out of the clip.
            <AnimatedItem key="choices" className="-mx-1 px-1">
              <div className="pt-4 pb-1">
                <ItemSection data-slot="core-variant-choices">
                  <ItemSectionHeader>
                    <ItemSectionTitle>
                      {m.settings_clash_core_manager_variants()}
                    </ItemSectionTitle>
                  </ItemSectionHeader>

                  <RadioGroup
                    orientation="vertical"
                    aria-label={m.settings_clash_core_manager_variants()}
                    value={activeKey}
                    disabled={isLocked || !canCall('set_core_variant')}
                    onValueChange={handleSelectVariant}
                  >
                    {options.map(
                      ({
                        key,
                        tags,
                        version,
                        checksum,
                        blocked,
                        isInstalled,
                      }) => (
                        <RadioCard
                          key={key}
                          value={key}
                          disabled={Boolean(blocked)}
                          title={
                            <span className="flex flex-wrap items-center">
                              {tags.map(tagLabel).join(' · ')}
                              <CoreStateBadge visible={isInstalled}>
                                {m.settings_clash_core_manager_installed()}
                              </CoreStateBadge>
                            </span>
                          }
                          description={
                            <VariantOptionDescription
                              version={version}
                              checksum={checksum}
                              tags={tags}
                              blocked={blocked}
                            />
                          }
                        />
                      ),
                    )}
                  </RadioGroup>
                </ItemSection>
              </div>
            </AnimatedItem>
          )}

          {canInstall && (
            <AnimatedItem key="install-section">
              <div className="pt-3">
                <ItemGroup>
                  <Item
                    data-slot="core-variant-install-card"
                    className="flex-col items-stretch gap-0 p-0"
                  >
                    <div className="flex min-h-18 w-full min-w-0 items-center gap-4 px-5 py-4">
                      <ItemContent>
                        <ItemTitle>
                          <ActionSwap contentKey={installMode}>
                            {installTitle}
                          </ActionSwap>
                        </ItemTitle>

                        <ItemDescription>
                          <AnimatedHeight>
                            {' '}
                            <ActionSwap
                              contentKey={changed ? 'save-first' : installMode}
                            >
                              {installDescription}
                            </ActionSwap>
                          </AnimatedHeight>
                        </ItemDescription>
                      </ItemContent>

                      <ItemTrailing>
                        <Button
                          data-slot="core-install"
                          variant={
                            installMode === 'reinstall' ? 'tonal' : 'flat'
                          }
                          size="sm"
                          className="min-w-24"
                          disabled={installDisabled}
                          loading={coreUpdate.task.isPending}
                          onClick={() => coreUpdate.task.execute()}
                        >
                          <ActionSwap contentKey={installMode}>
                            <span className="inline-flex items-center justify-center gap-1.5">
                              {installMode === 'update' ? (
                                <DeployedCodeUpdateOutlineRounded
                                  className="size-4"
                                  aria-hidden
                                />
                              ) : (
                                <DownloadRounded
                                  className="size-4"
                                  aria-hidden
                                />
                              )}
                              {installButtonLabel}
                            </span>
                          </ActionSwap>
                        </Button>
                      </ItemTrailing>
                    </div>

                    <AnimatePresence initial={false}>
                      {coreUpdate.task.isPending && (
                        <AnimatedItem
                          key="progress"
                          data-slot="core-variant-progress"
                        >
                          <div className="px-5 pb-4">
                            <CoreUpdateProgress update={coreUpdate} />
                          </div>
                        </AnimatedItem>
                      )}
                    </AnimatePresence>
                  </Item>
                </ItemGroup>
              </div>
            </AnimatedItem>
          )}
        </AnimatePresence>
      </div>

      <FloatingSaveDock
        slot="core-variant-save-dock"
        visible={(changed || saveVariantTask.isPending) && canSave}
        dirty={changed}
        saving={saveVariantTask.isPending}
        saveDisabled={!choice || Boolean(choice.blocked)}
        discardLabel={m.settings_clash_core_manager_discard()}
        saveLabel={m.settings_clash_core_manager_save()}
        onDiscard={handleDiscard}
        onSave={handleSave}
      />

      <UnsavedLeaveGuard
        dirty={changed && canSave}
        saving={saveVariantTask.isPending}
        saveDisabled={!choice || Boolean(choice.blocked)}
        title={m.settings_clash_core_manager_leave_title()}
        description={m.settings_clash_core_manager_leave_description()}
        saveLabel={m.settings_clash_core_manager_save()}
        onSave={handleSave}
      />
    </>
  )
}

function RouteComponent() {
  const { core } = Route.useParams()
  const { canCall } = useCapabilities()
  const canManage =
    canCall('change_clash_core') || canCall('list_core_slots_summary')

  if (!canManage) {
    return (
      <>
        <PageTitle />
        <RestrictedContent />
      </>
    )
  }

  return (
    <>
      <PageTitle />

      <ReadOnlyScope
        permissions={['system:write']}
        commands={['change_clash_core']}
      >
        <CoreVariantView key={core} core={core} />
      </ReadOnlyScope>
    </>
  )
}
