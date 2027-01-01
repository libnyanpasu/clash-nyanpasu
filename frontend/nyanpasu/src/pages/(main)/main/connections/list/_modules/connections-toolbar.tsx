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
  closeAction,
}: {
  /** Rendered before every control, such as the way back after a jump. */
  start?: ReactNode
  tabs?: ReactNode
  selection: ConnectionsSelection
  onSelectionChange: (selection: ConnectionsSelection) => void
  search: string
  onSearchChange: (search: string) => void
  /** Closes the listed connections; absent while no live one is listed. */
  closeAction?: ReactNode
}) {
  const filtered = isFiltered(selection)

  // Cards have no columns to arrange, and their choices are in the filter
  // drawer, so below the desktop layout the search shares a row with closing
  // all.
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
          isCompact ? 'basis-0' : 'basis-48',
        )}
        data-slot="connections-search"
        placeholder={m.connections_search_placeholder()}
        value={search}
        onValueChange={onSearchChange}
        clearLabel={m.common_clear()}
      />

      {tabs && (
        <GlassControlGroup
          className="max-w-full overflow-x-auto"
          data-slot="data-page-controls"
        >
          {tabs}
        </GlassControlGroup>
      )}

      {!isCompact && (
        <GlassControlGroup
          className="ml-auto shrink-0"
          data-slot="connections-actions"
        >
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
        </GlassControlGroup>
      )}

      {closeAction}
    </DataPageToolbar>
  )
}
