import CloseRounded from '~icons/material-symbols/close-rounded'
import ViewColumnRounded from '~icons/material-symbols/view-column-rounded'
import { Button } from '@nyanpasu/ui/button'
import { ModalTrigger } from '@nyanpasu/ui/modal'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'

/** The page actions in the connections list header. */
export default function ConnectionsActions({
  onCloseAll,
}: {
  /** Absent while no live connection is listed. */
  onCloseAll?: () => void
}) {
  // Cards have no columns to arrange.
  const isCompact = useIsMobile()

  return (
    <>
      {!isCompact && (
        <Tooltip>
          <TooltipTrigger asChild>
            <ModalTrigger asChild>
              <Button aria-label={m.connections_column_settings()} icon>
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
    </>
  )
}
