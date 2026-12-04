import CloseRounded from '~icons/material-symbols/close-rounded'
import ViewColumnRounded from '~icons/material-symbols/view-column-rounded'
import type { ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  GlassControlGroup,
  glassControlGroupVariants,
} from '@nyanpasu/ui/glass-control-group'
import { ModalTrigger } from '@nyanpasu/ui/modal'
import { SearchField } from '@nyanpasu/ui/search-field'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { DataPageToolbar } from '../../../_modules/data-page'
import ConnectionsFilters from './connections-filters'
import { isFiltered, type ConnectionsSelection } from './use-connection-rows'

export default function ConnectionsToolbar({
  start,
  tabs,
  selection,
  onSelectionChange,
  search,
  onSearchChange,
  onCloseAll,
}: {
  /** Rendered before every control, such as the way back after a jump. */
  start?: ReactNode
  tabs?: ReactNode
  selection: ConnectionsSelection
  onSelectionChange: (selection: ConnectionsSelection) => void
  search: string
  onSearchChange: (search: string) => void
  /** Absent while no live connection is listed. */
  onCloseAll?: () => void
}) {
  const filtered = isFiltered(selection)

  // Cards have no columns to arrange. A narrow window gives the search its
  // own row, and the tabs fill the row below beside closing all.
  const isCompact = useIsMobile()

  // Removable filters have their own floating row beneath the controls.
  return (
    <DataPageToolbar className="@container" data-slot="connections-toolbar">
      {start}

      {filtered && (
        <ConnectionsFilters
          className={cn(glassControlGroupVariants(), 'order-last basis-full')}
          selection={selection}
          onSelectionChange={onSelectionChange}
        />
      )}

      <SearchField
        variant="glass"
        // Too narrow to read a term, it wraps instead of squeezing.
        className={cn(
          'min-w-[min(12rem,100%)] flex-1',
          isCompact ? 'basis-full' : 'basis-48',
        )}
        data-slot="connections-search"
        placeholder={m.connections_search_placeholder()}
        value={search}
        onValueChange={onSearchChange}
        clearLabel={m.common_clear()}
      />

      {tabs && (
        <GlassControlGroup
          className={cn('max-w-full overflow-x-auto', isCompact && 'flex-1')}
          data-slot="data-page-controls"
        >
          {tabs}
        </GlassControlGroup>
      )}

      {(!isCompact || onCloseAll) && (
        <GlassControlGroup
          className="ml-auto shrink-0"
          data-slot="connections-actions"
        >
          {!isCompact && (
            <Tooltip>
              <TooltipTrigger asChild>
                <ModalTrigger asChild>
                  <Button
                    variant="glass"
                    aria-label={m.connections_column_settings()}
                    icon
                  >
                    <ViewColumnRounded />
                  </Button>
                </ModalTrigger>
              </TooltipTrigger>

              <TooltipContent>{m.connections_column_settings()}</TooltipContent>
            </Tooltip>
          )}

          {onCloseAll && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="glass"
                  onClick={onCloseAll}
                  aria-label={m.connections_close_all_connections()}
                  icon
                >
                  <CloseRounded />
                </Button>
              </TooltipTrigger>

              <TooltipContent>
                {m.connections_close_all_connections()}
              </TooltipContent>
            </Tooltip>
          )}
        </GlassControlGroup>
      )}
    </DataPageToolbar>
  )
}
