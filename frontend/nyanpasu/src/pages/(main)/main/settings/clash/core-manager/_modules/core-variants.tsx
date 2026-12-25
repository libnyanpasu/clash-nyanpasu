import CheckRounded from '~icons/material-symbols/check-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import VerifiedUserRounded from '~icons/material-symbols/verified-user-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { useState } from 'react'
import {
  AdaptiveDialog,
  AdaptiveDialogBody,
  AdaptiveDialogClose,
  AdaptiveDialogContent,
  AdaptiveDialogDescription,
  AdaptiveDialogFooter,
  AdaptiveDialogHeader,
  AdaptiveDialogTitle,
} from '@nyanpasu/ui/adaptive-dialog'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { Badge, type BadgeVariant } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { RadioCard, RadioGroup } from '@nyanpasu/ui/radio-group'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import {
  useServiceStatus,
  useSetting,
  type ClashCoresDetail,
} from '@nyanpasu/query'
import type {
  CatalogSlot_Serialize,
  ChecksumKind,
  CoreSource,
  ResourceTag_Serialize,
} from '@nyanpasu/rpc/types'

export const SOURCE_LABELS = {
  bundled: m.settings_clash_core_manager_bundled,
  managed: m.settings_clash_core_manager_managed,
  migrated: m.settings_clash_core_manager_migrated,
  invalid: m.settings_clash_core_manager_invalid,
  missing: m.settings_clash_core_manager_missing,
} satisfies Record<CoreSource, () => string>

export const SOURCE_BADGE_VARIANT = {
  bundled: 'neutral',
  managed: 'primary',
  migrated: 'tertiary',
  invalid: 'error',
  missing: 'outline',
} satisfies Record<CoreSource, BadgeVariant>

const CHECKSUM_LABELS = {
  authoritative: m.settings_clash_core_manager_authoritative,
  parsed: m.settings_clash_core_manager_parsed,
  snapshot: m.settings_clash_core_manager_snapshot,
  none: m.settings_clash_core_manager_unverified,
} satisfies Record<ChecksumKind, () => string>

export function tagLabel(tag: ResourceTag_Serialize) {
  switch (tag.id) {
    case 'channel:stable':
      return m.settings_clash_core_manager_card_channel_stable()
    case 'channel:alpha':
      return m.settings_clash_core_manager_card_channel_alpha()
    default:
      return tag.name
  }
}

export function variantKey(ids: string[]) {
  return JSON.stringify(ids.toSorted())
}

export function getInstalledVariantLabels(item?: ClashCoresDetail | null) {
  if (!item?.installedTags?.length) {
    return []
  }

  const installed = item.catalog?.variants.find(
    (variant) =>
      variantKey(variant.tags.map((tag) => tag.id)) ===
      variantKey(item.installedTags ?? []),
  )

  return installed?.tags.map(tagLabel) ?? item.installedTags
}

function ServiceEnrollment({
  locked,
  onInstall,
}: {
  locked: boolean
  onInstall: (enrollService: boolean) => void
}) {
  const { data: service } = useServiceStatus()

  if (service?.phase !== 'ready' || service.compat.kind !== 'compatible') {
    return null
  }

  return (
    <>
      <Button
        variant="tonal"
        size="sm"
        disabled={locked}
        onClick={() => onInstall(true)}
      >
        <VerifiedUserRounded className="size-4" aria-hidden />
        {m.settings_clash_core_manager_enroll()}
      </Button>

      <div className="hidden flex-1 sm:block" />
    </>
  )
}

function getExtraVariantLabels(item?: ClashCoresDetail | null) {
  if (!item?.installedTags?.length) {
    return []
  }

  const installed = item.catalog?.variants.find(
    (variant) =>
      variantKey(variant.tags.map((tag) => tag.id)) ===
      variantKey(item.installedTags ?? []),
  )

  if (!installed) {
    return item.installedTags.filter((tag) => !tag.startsWith('channel:'))
  }

  return installed.tags
    .filter((tag) => !tag.id.startsWith('channel:'))
    .map(tagLabel)
}

export { getExtraVariantLabels }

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
        <span>{CHECKSUM_LABELS[checksum]()}</span>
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

function VariantFooterAction({
  changed,
  disabled,
  canSave,
  canInstall,
  onSave,
  onInstall,
}: {
  changed: boolean
  disabled: boolean
  canSave: boolean
  canInstall: boolean
  onSave: () => void
  onInstall: () => void
}) {
  if (changed && canSave) {
    return (
      <Button
        variant="flat"
        size="sm"
        disabled={disabled}
        onClick={onSave}
        data-slot="core-variant-save"
      >
        <CheckRounded className="size-4" aria-hidden />
        {m.settings_clash_core_manager_save()}
      </Button>
    )
  }

  if (!changed && canInstall) {
    return (
      <Button
        data-slot="core-install"
        variant="flat"
        size="sm"
        disabled={disabled}
        onClick={onInstall}
      >
        <DownloadRounded className="size-4" aria-hidden />
        {m.settings_clash_core_manager_install()}
      </Button>
    )
  }

  return null
}

function formatVariantDescription(
  installedLabels: string[],
  versionSummary?: string | null,
): string {
  if (installedLabels.length > 0) {
    const parts = [
      m.settings_clash_core_manager_installed(),
      installedLabels.join(' · '),
    ]

    if (versionSummary) {
      parts.push(versionSummary)
    }

    return parts.join(' · ')
  }

  return versionSummary || m.settings_clash_core_manager_variants()
}

function CoreVariantDialogContent({
  item,
  locked,
  error,
  onSave,
  onInstall,
  onClose,
}: {
  item: ClashCoresDetail
  locked: boolean
  error: string | null
  onSave: (tags: string[]) => void
  onInstall: (enrollService: boolean) => void
  onClose: () => void
}) {
  const { canCall } = useCapabilities()
  const { value: serviceMode } = useSetting('enable_service_mode')
  const { slot, catalog, offer } = item
  const selected = catalog ? variantKey(catalog.selected_tags) : ''
  const [draft, setDraft] = useState(selected)

  const options =
    catalog?.variants.map((variant) => ({
      ...variant,
      key: variantKey(variant.tags.map((tag) => tag.id)),
    })) ?? []
  const choice = options.find((option) => option.key === draft)
  const unavailable =
    Boolean(catalog) && !options.some((option) => option.key === selected)
  const changed = Boolean(catalog) && draft !== selected
  const actionDisabled = locked || !choice || Boolean(choice.blocked)
  const installedLabels = getInstalledVariantLabels(item)
  const showServiceNotice = Boolean(
    slot && (slot.unanchored || slot.source === 'migrated'),
  )
  const versionSummary = item.slot?.version ?? item.currentVersion
  const canInstall =
    Boolean(catalog) && options.length > 0 && canCall('update_core')
  const showServiceEnrollment =
    !changed &&
    canInstall &&
    serviceMode === false &&
    choice?.checksum === 'authoritative' &&
    canCall('get_service_status_summary')

  return (
    <>
      <AdaptiveDialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <AdaptiveDialogTitle>{item.name}</AdaptiveDialogTitle>

          {slot && (
            <Badge variant={SOURCE_BADGE_VARIANT[slot.source]} size="sm">
              {SOURCE_LABELS[slot.source]()}
            </Badge>
          )}
        </div>

        <AdaptiveDialogDescription className="wrap-anywhere tabular-nums">
          {formatVariantDescription(installedLabels, versionSummary)}
        </AdaptiveDialogDescription>
      </AdaptiveDialogHeader>

      <AdaptiveDialogBody
        data-slot="core-variant-details"
        className="gap-3 [overflow-wrap:anywhere]"
      >
        {error && (
          <Alert
            variant="tonal"
            tone="error"
            icon={<ErrorRounded />}
            data-slot="core-variant-error"
          >
            <AlertContent>
              <AlertDescription className="wrap-anywhere">
                {error}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}

        {item.ignoredLooseCopy && (
          <Alert
            variant="tonal"
            tone="neutral"
            icon={<InfoOutlineRounded />}
            data-slot="core-variant-ignored-notice"
          >
            <AlertContent>
              <AlertDescription>
                {m.settings_clash_core_manager_ignored()}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}

        {showServiceNotice && (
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
        )}

        {unavailable && catalog && (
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
        )}

        {catalog && options.length === 0 && (
          <Alert variant="tonal" tone="neutral" icon={<InfoOutlineRounded />}>
            <AlertContent>
              <AlertDescription>
                {coreBlockMessage('unsupported_slot')}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}

        {catalog && options.length > 0 && (
          <div data-slot="core-variant-choices" className="flex flex-col gap-3">
            <RadioGroup
              orientation="vertical"
              aria-label={m.settings_clash_core_manager_variants()}
              value={draft}
              disabled={locked || !canCall('set_core_variant')}
              onValueChange={setDraft}
            >
              {options.map(({ key, tags, version, checksum, blocked }) => (
                <RadioCard
                  key={key}
                  value={key}
                  disabled={Boolean(blocked)}
                  title={tags.map(tagLabel).join(' · ')}
                  description={
                    <VariantOptionDescription
                      version={version}
                      checksum={checksum}
                      tags={tags}
                      blocked={blocked}
                    />
                  }
                />
              ))}
            </RadioGroup>

            {changed && (
              <p className="text-on-surface-variant flex items-start gap-2 text-xs leading-relaxed">
                <InfoOutlineRounded
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  {m.settings_clash_core_manager_save_hint()}
                </span>
              </p>
            )}
          </div>
        )}

        {!catalog && offer?.blocked && (
          <Alert variant="tonal" tone="neutral" icon={<InfoOutlineRounded />}>
            <AlertContent>
              <AlertDescription>
                {coreBlockMessage(offer.blocked)}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}

        {!offer && canCall('refresh_core_catalog') && (
          <p className="text-on-surface-variant text-xs leading-relaxed">
            {m.settings_clash_core_manager_refresh_hint()}
          </p>
        )}

        {!canCall('update_core') && (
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
        )}
      </AdaptiveDialogBody>

      <AdaptiveDialogFooter className="flex-wrap">
        {showServiceEnrollment && (
          <ServiceEnrollment
            locked={actionDisabled}
            onInstall={(enrollService) => {
              onInstall(enrollService)
              onClose()
            }}
          />
        )}

        <AdaptiveDialogClose variant="basic" size="sm" disabled={locked}>
          {m.common_close()}
        </AdaptiveDialogClose>

        <VariantFooterAction
          changed={changed}
          disabled={actionDisabled}
          canSave={Boolean(catalog) && canCall('set_core_variant')}
          canInstall={canInstall}
          onSave={() => choice && onSave(choice.tags.map((tag) => tag.id))}
          onInstall={() => {
            onInstall(false)
            onClose()
          }}
        />
      </AdaptiveDialogFooter>
    </>
  )
}

export function CoreVariantDialog({
  open,
  onOpenChange,
  item,
  locked,
  error,
  onSave,
  onInstall,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: ClashCoresDetail | null
  locked: boolean
  error: string | null
  onSave: (tags: string[]) => void
  onInstall: (enrollService: boolean) => void
}) {
  const contentKey = item
    ? JSON.stringify([
        item.slot?.core ?? item.name,
        item.catalog?.updated_at ?? null,
        item.catalog?.selected_tags ?? [],
      ])
    : 'empty'

  return (
    <AdaptiveDialog open={open} onOpenChange={onOpenChange}>
      <AdaptiveDialogContent
        size="lg"
        dismissible={!locked}
        data-slot="core-variants-dialog"
      >
        {item && (
          <CoreVariantDialogContent
            key={contentKey}
            item={item}
            locked={locked}
            error={error}
            onSave={onSave}
            onInstall={onInstall}
            onClose={() => onOpenChange(false)}
          />
        )}
      </AdaptiveDialogContent>
    </AdaptiveDialog>
  )
}
