import CheckRounded from '~icons/material-symbols/check-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import VerifiedUserRounded from '~icons/material-symbols/verified-user-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { cva } from 'class-variance-authority'
import { useEffect, useRef, useState } from 'react'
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
import { cn } from '@nyanpasu/utils'

const SOURCE = {
  bundled: m.settings_clash_core_manager_bundled,
  managed: m.settings_clash_core_manager_managed,
  migrated: m.settings_clash_core_manager_migrated,
  invalid: m.settings_clash_core_manager_invalid,
  missing: m.settings_clash_core_manager_missing,
} satisfies Record<CoreSource, () => string>

const SOURCE_BADGE_VARIANT = {
  bundled: 'neutral',
  managed: 'primary',
  migrated: 'tertiary',
  invalid: 'error',
  missing: 'outline',
} satisfies Record<CoreSource, BadgeVariant>

const CHECKSUM = {
  authoritative: m.settings_clash_core_manager_authoritative,
  parsed: m.settings_clash_core_manager_parsed,
  snapshot: m.settings_clash_core_manager_snapshot,
  none: m.settings_clash_core_manager_unverified,
} satisfies Record<ChecksumKind, () => string>

const variantNoticeVariants = cva(
  [
    'rounded-medium flex items-start gap-2 px-3 py-2 text-xs leading-relaxed',
    '[&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
  ],
  {
    variants: {
      tone: {
        neutral: 'bg-surface-container-highest text-on-surface-variant',
        warning: 'bg-tertiary-container text-on-tertiary-container',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

function tagLabel(tag: ResourceTag_Serialize) {
  switch (tag.id) {
    case 'channel:stable':
      return m.settings_clash_core_manager_card_channel_stable()
    case 'channel:alpha':
      return m.settings_clash_core_manager_card_channel_alpha()
    default:
      return tag.name
  }
}

function variantKey(ids: string[]) {
  return JSON.stringify(ids.toSorted())
}

type VariantActions = {
  locked: boolean
  onSave: (tags: string[]) => void
  onInstall: (enrollService: boolean) => void
}

function ServiceEnrollment({
  locked,
  onInstall,
}: Pick<VariantActions, 'locked' | 'onInstall'>) {
  const { data: service } = useServiceStatus()
  if (service?.phase !== 'ready' || service.compat.kind !== 'compatible')
    return null
  return (
    <Button
      variant="tonal"
      className="h-auto min-h-10 w-full py-2.5 whitespace-normal"
      disabled={locked}
      onClick={() => onInstall(true)}
    >
      <VerifiedUserRounded className="size-4" aria-hidden />
      {m.settings_clash_core_manager_enroll()}
    </Button>
  )
}

function VariantChoices({
  catalog,
  locked,
  onSave,
  onInstall,
}: VariantActions & { catalog: CatalogSlot_Serialize }) {
  const { canCall } = useCapabilities()
  const { value: serviceMode } = useSetting('enable_service_mode')
  const selected = variantKey(catalog.selected_tags)
  const [draft, setDraft] = useState(selected)
  const options = catalog.variants.map((variant) => ({
    ...variant,
    key: variantKey(variant.tags.map((tag) => tag.id)),
  }))
  const choice = options.find((option) => option.key === draft)
  const unavailable = !options.some((option) => option.key === selected)
  const changed = draft !== selected
  const disabled = locked || !choice || !!choice.blocked

  if (!options.length) {
    return (
      <p className="text-on-surface-variant text-xs leading-relaxed">
        {coreBlockMessage('unsupported_slot')}
      </p>
    )
  }

  return (
    <div data-slot="core-variant-choices" className="flex flex-col gap-3">
      {unavailable && (
        <div
          role="status"
          className={variantNoticeVariants({ tone: 'warning' })}
        >
          <WarningRounded aria-hidden />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {m.settings_clash_core_manager_unavailable()}{' '}
            {catalog.selected_tags.join(' · ')}
          </span>
        </div>
      )}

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
            disabled={!!blocked}
            className="rounded-medium data-[state=checked]:border-primary/40 border-transparent px-3 py-2.5"
            title={tags.map(tagLabel).join(' · ')}
            description={
              <>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                  {version && <span className="font-medium">{version}</span>}
                  {version && <span aria-hidden>·</span>}
                  <span>{CHECKSUM[checksum]()}</span>
                </span>

                {tags.map(
                  (tag) =>
                    tag.description && (
                      <span key={tag.id} className="mt-0.5 block opacity-85">
                        {tag.description}
                      </span>
                    ),
                )}

                {blocked && (
                  <span className="text-error mt-1 block font-medium">
                    {coreBlockMessage(blocked)}
                  </span>
                )}
              </>
            }
          />
        ))}
      </RadioGroup>

      {changed && (
        <p className="text-on-surface-variant flex items-start gap-2 text-xs leading-relaxed">
          <InfoOutlineRounded className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {m.settings_clash_core_manager_save_hint()}
          </span>
        </p>
      )}

      {changed && canCall('set_core_variant') && (
        <Button
          disabled={disabled}
          variant="flat"
          className="h-auto min-h-10 w-full py-2.5 whitespace-normal"
          onClick={() => choice && onSave(choice.tags.map((tag) => tag.id))}
        >
          <CheckRounded className="size-4" aria-hidden />
          {m.settings_clash_core_manager_save()}
        </Button>
      )}

      {!changed && canCall('update_core') && (
        <div className="flex flex-col gap-2 pt-0.5">
          <Button
            data-slot="core-install"
            variant="flat"
            className="h-auto min-h-10 w-full py-2.5 whitespace-normal"
            disabled={disabled}
            onClick={() => onInstall(false)}
          >
            <DownloadRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_install()}
          </Button>

          {serviceMode === false &&
            choice?.checksum === 'authoritative' &&
            canCall('get_service_status_summary') && (
              <ServiceEnrollment locked={disabled} onInstall={onInstall} />
            )}
        </div>
      )}
    </div>
  )
}

export function CoreVariants({
  item,
  repair,
  ...actions
}: VariantActions & { item: ClashCoresDetail; repair: boolean }) {
  const { slot, catalog, offer, installedTags } = item
  const { canCall } = useCapabilities()
  const details = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    if (!repair || !details.current) return
    details.current.open = true
    details.current.querySelector('summary')?.focus({ preventScroll: true })
    details.current.scrollIntoView({ block: 'nearest' })
  }, [repair, slot?.core])

  if (!slot) return null

  const installed = catalog?.variants.find(
    (variant) =>
      variantKey(variant.tags.map((tag) => tag.id)) ===
      variantKey(installedTags ?? []),
  )
  const labels = installed?.tags.map(tagLabel) ?? installedTags

  return (
    <details
      name="core-variants"
      ref={details}
      data-slot="core-variants"
      className="group/variants border-outline-variant/35 border-t text-sm [overflow-wrap:anywhere]"
    >
      <summary
        className={cn(
          'flex! min-h-11 w-full cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 select-none',
          'hover:bg-on-surface/8 transition-colors duration-150 motion-reduce:transition-none',
          'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:-outline-offset-2',
          '[&::-webkit-details-marker]:hidden',
        )}
      >
        <span className="sr-only">{item.name} </span>

        <span className="flex w-full items-center justify-between gap-2">
          <Badge variant={SOURCE_BADGE_VARIANT[slot.source]} size="sm">
            {SOURCE[slot.source]()}
          </Badge>

          <span className="text-on-surface-variant inline-flex shrink-0 items-center gap-1 text-xs font-medium">
            <span>{m.settings_clash_core_manager_variants()}</span>
            <ExpandMoreRounded
              aria-hidden
              className="size-4 transition-transform duration-200 group-open/variants:rotate-180 motion-reduce:transition-none"
            />
          </span>
        </span>
      </summary>

      <div
        data-slot="core-variant-details"
        className="flex flex-col gap-3 px-3.5 pt-1 pb-3.5"
      >
        {!!labels?.length && (
          <div className="text-on-surface-variant flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
            <span>{m.settings_clash_core_manager_installed()}</span>
            <span aria-hidden className="opacity-50">
              ·
            </span>
            <span className="text-on-surface font-medium">
              {labels.join(' · ')}
            </span>
          </div>
        )}

        {item.ignoredLooseCopy && (
          <div className={variantNoticeVariants({ tone: 'neutral' })}>
            <InfoOutlineRounded aria-hidden />
            <span className="min-w-0 flex-1">
              {m.settings_clash_core_manager_ignored()}
            </span>
          </div>
        )}

        {(slot.unanchored || slot.source === 'migrated') && (
          <div className={variantNoticeVariants({ tone: 'warning' })}>
            <VerifiedUserRounded aria-hidden />
            <span className="min-w-0 flex-1">
              {m.settings_clash_core_manager_service()}
            </span>
          </div>
        )}

        {catalog && (
          <VariantChoices
            key={JSON.stringify([catalog.updated_at, catalog.selected_tags])}
            catalog={catalog}
            {...actions}
          />
        )}

        {!catalog && offer?.blocked && (
          <p className="text-on-surface-variant text-xs leading-relaxed">
            {coreBlockMessage(offer.blocked)}
          </p>
        )}

        {!offer && canCall('refresh_core_catalog') && (
          <p className="text-on-surface-variant text-xs leading-relaxed">
            {m.settings_clash_core_manager_refresh_hint()}
          </p>
        )}

        {!canCall('update_core') && (
          <div className={variantNoticeVariants({ tone: 'neutral' })}>
            <InfoOutlineRounded aria-hidden />
            <span className="min-w-0 flex-1">
              {m.settings_clash_core_manager_desktop()}
            </span>
          </div>
        )}
      </div>
    </details>
  )
}
