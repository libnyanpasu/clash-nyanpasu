import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
import {
  lazy,
  Suspense,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Input } from '@nyanpasu/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@nyanpasu/ui/popover'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { cn } from '@nyanpasu/utils'
import { LogsDockLabel } from './logs-chrome'

const DateTimeField = lazy(() => import('@nyanpasu/ui/date-time-field'))

export type LogFileFilter = { target: string; from: string; to: string }

export type LogStreamChannel = 'stderr' | 'stdout'

export const NO_LOG_FILE_FILTER: LogFileFilter = {
  target: '',
  from: '',
  to: '',
}

export function formatFilterSummary({
  isProcess,
  stream,
  applied,
}: {
  isProcess: boolean
  stream?: LogStreamChannel
  applied: LogFileFilter
}) {
  const parts = [
    isProcess && stream ? stream : null,
    applied.target ? applied.target : null,
    applied.from || applied.to
      ? [applied.from, applied.to].filter(Boolean).join(' – ')
      : null,
  ].filter(Boolean)

  return parts.length > 0 ? parts.join(' · ') : m.logs_filter_none()
}

/** The fields of a draft of the log files' target and time range. */
export function LogFilterFields({
  draft,
  onDraftChange,
  twoColumnDates = false,
}: {
  draft: LogFileFilter
  onDraftChange: Dispatch<SetStateAction<LogFileFilter>>
  twoColumnDates?: boolean
}) {
  return (
    <>
      <div className="min-w-0">
        <Input
          variant="outlined"
          label={m.logs_target_label()}
          aria-label={m.logs_target_label()}
          className="text-sm"
          value={draft.target}
          maxLength={4096}
          onChange={(event) =>
            onDraftChange({ ...draft, target: event.target.value })
          }
        />
      </div>

      <Suspense
        fallback={
          <Skeleton
            variant="rounded"
            className="rounded-medium h-24"
            aria-busy="true"
          />
        }
      >
        <div
          className={cn(
            twoColumnDates ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-3.5',
          )}
        >
          <DateTimeField
            locale={getLocale()}
            openCalendarLabel={m.date_time_open_calendar()}
            clearLabel={m.common_clear()}
            label={m.logs_from_label()}
            value={draft.from}
            onChange={(from) => onDraftChange((value) => ({ ...value, from }))}
          />
          <DateTimeField
            locale={getLocale()}
            openCalendarLabel={m.date_time_open_calendar()}
            clearLabel={m.common_clear()}
            label={m.logs_to_label()}
            value={draft.to}
            onChange={(to) => onDraftChange((value) => ({ ...value, to }))}
          />
        </div>
      </Suspense>
    </>
  )
}

export interface LogFilterPopoverProps {
  isProcess: boolean
  stream?: LogStreamChannel
  onStreamChange: (stream: LogStreamChannel | undefined) => void
  applied: LogFileFilter
  onApply: (filter: LogFileFilter) => void
}

export function LogFilterPopover({
  isProcess,
  stream,
  onStreamChange,
  applied,
  onApply,
}: LogFilterPopoverProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(applied)

  const filterCount = [applied.target, applied.from, applied.to].filter(
    Boolean,
  ).length
  const activeStream = isProcess ? stream : undefined
  const active = filterCount > 0 || Boolean(activeStream)

  const handleOpenChange = (next: boolean) => {
    if (next) setDraft(applied)
    setOpen(next)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant={active ? 'tonal' : 'basic'}
          aria-label={active ? m.logs_filters_active() : m.logs_filters()}
          title={m.logs_filters()}
          data-slot="logs-filter-trigger"
          data-active={active ? 'true' : undefined}
          className={cn(
            'focus-visible:ring-primary h-9 min-w-9 shrink-0 gap-0 rounded-full px-2 text-xs font-semibold focus-visible:ring-2',
            !active && 'text-on-surface-variant',
          )}
        >
          <FilterListRounded aria-hidden className="size-5 shrink-0" />
          <LogsDockLabel
            labelKey={activeStream ?? null}
            data-slot="logs-filter-channel-label"
            className="@max-[880px]/dock:hidden"
          >
            <span className="pr-1 pl-1.5">{activeStream}</span>
          </LogsDockLabel>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={10}
        shape="large"
        className="w-80 p-4"
        onEscapeKeyDown={(event) => {
          // The calendar portal stays outside the popover subtree; let its own
          // Escape handler close it before dismissing the filter popover.
          if (document.querySelector('[data-slot="date-picker-popover"]')) {
            event.preventDefault()
          }
        }}
        onInteractOutside={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[data-slot="date-picker-popover"]')
          ) {
            event.preventDefault()
          }
        }}
      >
        <form
          data-slot="logs-filter-popover-form"
          className="flex flex-col gap-3.5"
          onSubmit={(event) => {
            event.preventDefault()
            onApply(draft)
            setOpen(false)
          }}
        >
          {isProcess && (
            <div className="flex flex-col gap-1.5">
              <span className="text-on-surface-variant text-xs font-medium">
                {m.logs_channel()}
              </span>
              <SegmentedButton
                variant="glass"
                size="sm"
                aria-label={m.logs_channel()}
                value={stream ?? 'all'}
                onValueChange={(value) => {
                  if (!value) return
                  const next =
                    value === 'stderr' || value === 'stdout' ? value : undefined
                  onStreamChange(next)
                }}
              >
                <SegmentedButtonItem value="all">
                  {m.logs_channels_all()}
                </SegmentedButtonItem>
                <SegmentedButtonItem value="stderr">stderr</SegmentedButtonItem>
                <SegmentedButtonItem value="stdout">stdout</SegmentedButtonItem>
              </SegmentedButton>
            </div>
          )}

          <LogFilterFields draft={draft} onDraftChange={setDraft} />

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="basic"
              onClick={() => {
                setDraft(NO_LOG_FILE_FILTER)
                onApply(NO_LOG_FILE_FILTER)
                if (isProcess) onStreamChange(undefined)
              }}
            >
              {m.common_reset()}
            </Button>

            <Button type="submit" variant="flat">
              {m.common_apply()}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
