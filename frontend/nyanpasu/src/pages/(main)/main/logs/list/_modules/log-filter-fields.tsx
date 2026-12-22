import {
  lazy,
  Suspense,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Input } from '@nyanpasu/ui/input'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { FilterSection } from '../../../_modules/filter-drawer'

const DateTimeField = lazy(() => import('@nyanpasu/ui/date-time-field'))

export type LogFileFilter = { target: string; from: string; to: string }

export const NO_LOG_FILE_FILTER: LogFileFilter = {
  target: '',
  from: '',
  to: '',
}

/** The fields of a draft of the log files' target and time range. */
export function LogFilterFields({
  draft,
  onDraftChange,
}: {
  draft: LogFileFilter
  onDraftChange: Dispatch<SetStateAction<LogFileFilter>>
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
            className="rounded-medium h-40"
            aria-busy="true"
          />
        }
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
      </Suspense>
    </>
  )
}

/**
 * The same fields in the filter drawer. A date is typed segment by segment, so
 * they apply together on request rather than at once.
 */
export function LogFilterSection({
  applied,
  onApply,
}: {
  applied: LogFileFilter
  onApply: (filter: LogFileFilter) => void
}) {
  const [draft, setDraft] = useState(applied)

  return (
    <FilterSection heading={m.logs_filters()}>
      <form
        className="flex flex-col gap-5 px-4"
        data-slot="logs-file-filter-form"
        onSubmit={(event) => {
          event.preventDefault()
          onApply(draft)
        }}
      >
        <LogFilterFields draft={draft} onDraftChange={setDraft} />

        <div className="flex justify-end gap-2">
          <Button type="button" onClick={() => setDraft(NO_LOG_FILE_FILTER)}>
            {m.common_reset()}
          </Button>

          <Button type="submit" variant="flat">
            {m.common_apply()}
          </Button>
        </div>
      </form>
    </FilterSection>
  )
}
