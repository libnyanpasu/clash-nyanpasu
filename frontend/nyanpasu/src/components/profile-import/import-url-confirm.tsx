import { useState, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogFooter,
  FormDialogError,
} from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSwitch,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { LinearProgress } from '@nyanpasu/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { useBlockTask } from '@/components/providers/block-task-provider'
import {
  calculateSubscriptionQuota,
  subscriptionExpiryTimestamp,
} from '@/components/widgets/dashboard-daily-utils'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatDate } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { useLockFn } from '@nyanpasu/hooks'
import { useProfileMutations } from '@nyanpasu/query'
import type {
  FolderId,
  ProfileId,
  ProfileImportKind,
  ProfileUrlProbe,
  RemoteProfileOptionsPatch_Deserialize,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import {
  definitionOf,
  IMPORT_KIND_LABELS,
  IMPORT_KINDS,
  IMPORT_SIGNAL_LABELS,
  transformOf,
} from './import-kind'
import { importUrlRowVariants } from './import-url-row'

// Materialization rewrites the managed path to `{uid}.{ext}` on add.
const PENDING_FILE = 'pending.yaml'

export const IMPORT_TASK = 'import-url'

// A chip `Select` shows nothing for an empty value, so "not chosen" is a value.
const NO_KIND = 'none'

/** The user's choices for one download, and the import that applies them. */
export function ImportUrlConfirm({
  url,
  option,
  givenName,
  folder,
  probe,
  importing,
  onImported,
  onBack,
  children,
}: {
  url: string
  option: RemoteProfileOptionsPatch_Deserialize | null
  /** A name the user gave; `null` keeps the name the import derives. */
  givenName: string | null
  folder: FolderId | null
  probe: ProfileUrlProbe
  importing: boolean
  onImported: (uid: ProfileId) => void
  /** Returns to the link; without it the footer cancels instead. */
  onBack?: () => void
  /** Rows above the choices. */
  children: ReactNode
}) {
  const { create } = useProfileMutations()

  const suggested =
    probe.classification.suggested &&
    probe.accepted.includes(probe.classification.suggested)
      ? probe.classification.suggested
      : null
  const [kind, setKind] = useState<ProfileImportKind | null>(suggested)
  const [follow, setFollow] = useState(true)
  const [name, setName] = useState(givenName ?? probe.suggested_name)
  const [error, setError] = useState<string>()

  const reasons = probe.classification.evidence
    .filter((evidence) => evidence.kind === suggested)
    .map((evidence) => IMPORT_SIGNAL_LABELS[evidence.signal]())
  const detection =
    kind == null
      ? m.profile_import_url_no_suggestion()
      : kind === suggested && reasons.length > 0
        ? m.profile_import_url_detected_by({
            reasons: reasons.join(' · '),
          })
        : null

  const interval = probe.suggested_update_interval_minutes
  const followHint = !follow
    ? m.profile_import_url_mode_local_hint()
    : interval != null && option?.update_interval_minutes == null
      ? m.profile_import_url_update_interval({ minutes: interval })
      : m.profile_import_url_mode_remote_hint()

  const commit = async (kind: ProfileImportKind) => {
    const target = kind === 'config' ? folder : null

    if (follow) {
      const outcome = await create.mutateAsync({
        type: 'url',
        data: {
          url,
          // The prefilled name stays unpinned, so it keeps following the
          // subscription; only a name the user gave is pinned.
          name:
            givenName == null && name.trim() === probe.suggested_name
              ? null
              : name.trim() || null,
          option,
          transform: transformOf(kind),
          folder: target,
        },
      })
      return outcome.value
    }

    const outcome = await create.mutateAsync({
      type: 'manual',
      data: {
        request: {
          metadata: { name: name.trim() || probe.suggested_name, desc: null },
          definition: definitionOf(kind, {
            type: 'local',
            binding: { type: 'managed', file: PENDING_FILE },
          }),
          folder: target,
        },
        fileData: probe.content,
      },
    })
    return outcome.value
  }

  const blockTask = useBlockTask(IMPORT_TASK, async () => {
    if (!kind) {
      return
    }

    setError(undefined)

    try {
      onImported(await commit(kind))
    } catch (error) {
      setError(m.profile_create_failed_message({ error: formatError(error) }))
    }
  })

  const handleImport = useLockFn(blockTask.execute)

  /** A changed choice makes the last failure stale. */
  const edit = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      setError(undefined)
      set(value)
    }
  }

  return (
    <>
      <DialogBody className="gap-3">
        {children}

        {/* A direct child of the scrolling body must not be squashed. */}
        <ItemGroup className="shrink-0">
          <ImportUrlSubscription probe={probe} />

          <Item
            className={cn(importUrlRowVariants(), 'py-2')}
            data-slot="import-url-dialog-name"
          >
            {/* Underlined: an outline does not fit in a dense row. */}
            <Input
              variant="underlined"
              label={m.profile_form_name_label()}
              aria-label={m.profile_form_name_label()}
              value={name}
              disabled={importing}
              onChange={(event) => edit(setName)(event.target.value)}
            />
          </Item>

          <Item
            className={importUrlRowVariants()}
            data-slot="import-url-dialog-kind"
          >
            <ItemContent>
              <ItemTitle>{m.profile_import_url_kind_label()}</ItemTitle>

              {detection && (
                <ItemDescription data-slot="import-url-dialog-detection">
                  {detection}
                </ItemDescription>
              )}
            </ItemContent>

            <ItemTrailing>
              <Select
                variant="chip"
                value={kind ?? NO_KIND}
                onValueChange={(value) =>
                  edit(setKind)(value as ProfileImportKind)
                }
                disabled={importing}
              >
                <SelectTrigger aria-label={m.profile_import_url_kind_label()}>
                  <SelectValue>
                    {kind
                      ? IMPORT_KIND_LABELS[kind]()
                      : m.profile_import_url_kind_placeholder()}
                  </SelectValue>
                </SelectTrigger>

                <SelectContent>
                  {IMPORT_KINDS.map((item) => (
                    <SelectItem
                      key={item}
                      value={item}
                      disabled={!probe.accepted.includes(item)}
                    >
                      {IMPORT_KIND_LABELS[item]()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ItemTrailing>
          </Item>

          <ItemSwitch
            // The row's padding belongs to the label inside it.
            className="min-h-16 [&>label]:min-h-16 [&>label]:px-4 [&>label]:py-3"
            data-slot="import-url-dialog-mode"
            title={m.profile_import_url_follow_label()}
            description={followHint}
            checked={follow}
            onCheckedChange={edit(setFollow)}
            disabled={importing}
          />
        </ItemGroup>
      </DialogBody>

      <FormDialogError className="px-4 py-1 wrap-break-word" message={error} />

      <DialogFooter>
        {onBack ? (
          <Button type="button" disabled={importing} onClick={onBack}>
            {m.profile_back()}
          </Button>
        ) : (
          <DialogClose type="button" disabled={importing}>
            {m.common_cancel()}
          </DialogClose>
        )}

        <Button
          variant="flat"
          onClick={handleImport}
          loading={importing}
          disabled={!kind}
        >
          {m.profile_import_url_confirm()}
        </Button>
      </DialogFooter>
    </>
  )
}

/** The quota and expiry the server sent, when it sent any. */
function ImportUrlSubscription({ probe }: { probe: ProfileUrlProbe }) {
  const quota = calculateSubscriptionQuota(probe.subscription)
  const expiry = subscriptionExpiryTimestamp(probe.subscription.expire)

  if (!quota && !expiry) {
    return null
  }

  return (
    <Item
      className={cn(
        importUrlRowVariants(),
        'flex-col items-stretch justify-center gap-1 text-sm',
      )}
      data-slot="import-url-dialog-subscription"
    >
      {quota && (
        <>
          <p className="flex items-baseline justify-between gap-2">
            <span className="text-on-surface-variant">
              {m.profile_card_remaining()}
            </span>

            <span className="font-medium tabular-nums">
              {formatBytes(quota.remaining)}{' '}
              <span className="text-on-surface-variant font-normal">
                {m.profile_card_total({
                  total: formatBytes(quota.total),
                })}
              </span>
            </span>
          </p>

          <LinearProgress
            className="h-1.5"
            value={quota.remainingPercent}
            role="meter"
            aria-label={m.profile_card_remaining()}
          />
        </>
      )}

      {expiry && (
        <p className="text-on-surface-variant text-xs">
          {m.profile_subscription_expires_in({
            expires: formatDate(expiry, 'yyyy-MM-dd'),
          })}
        </p>
      )}
    </Item>
  )
}
