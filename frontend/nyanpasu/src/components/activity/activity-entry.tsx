import { useEffect, useState } from 'react'
import { ctrlButtonVariants } from '@/components/window/window-control'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import {
  ActivityEntryButton,
  Drawer,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { ActivityPanel } from './activity-panel'
import { useActivity, usePublish } from './activity-provider'
import {
  pending,
  selectAttentionCount,
  selectPanelTasks,
  selectRunningTasks,
} from './activity-reducer'

export function useRunningTasks() {
  const state = useActivity()
  const [, tick] = useState(0)
  useEffect(() => {
    const now = Date.now()
    const deadlines = state.tasks
      .flatMap((t) => [t.startedAt + 1000, t.updatedAt + 2000])
      .filter((time) => time > now)
    if (!deadlines.length) return
    const timer = setTimeout(
      () => tick((n) => n + 1),
      Math.min(...deadlines) - now,
    )
    return () => clearTimeout(timer)
  })
  return selectRunningTasks(state, Date.now())
}

export function ActivityEntry() {
  const state = useActivity()
  const publish = usePublish()
  const mobile = useIsMobile()
  const running = useRunningTasks()
  const progress = running.length === 1 ? running[0].progress : undefined
  const count = selectAttentionCount(state)
  const unread =
    state.notices.some((n) => n.seenRevision < n.revision) ||
    state.tasks.some((t) => !pending(t) && !t.seen)
  const setOpen = (open: boolean) => publish({ type: 'panel', open })
  const entry = (
    <ActivityEntryButton
      label={m.activity_entry({ attention: count, running: running.length })}
      expanded={state.open}
      count={count}
      unread={unread}
      running={running.length > 0}
      value={
        progress?.total ? (100 * progress.done) / progress.total : undefined
      }
      className={cn(
        ctrlButtonVariants(),
        state.open &&
          'bg-on-primary-container/20 text-on-primary-container hover:bg-on-primary-container/20',
      )}
      onClick={mobile ? () => setOpen(true) : undefined}
    />
  )
  const panel = <ActivityPanel running={selectPanelTasks(state, Date.now())} />
  if (mobile)
    return (
      <>
        {entry}
        <Drawer open={state.open} onOpenChange={setOpen}>
          <DrawerContent
            aria-describedby={undefined}
            className="bg-surface-container-low dark:bg-surface-container max-h-[82dvh]"
          >
            <DrawerHandle aria-label={m.common_close()} />
            <DrawerTitle className="sr-only">{m.activity_title()}</DrawerTitle>
            {panel}
          </DrawerContent>
        </Drawer>
      </>
    )
  return (
    <Popover open={state.open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{entry}</PopoverTrigger>
      <PopoverContent
        surface="solid"
        shape="largeIncreased"
        align="end"
        className="bg-surface-container h-[min(640px,100dvh-56px)] w-100"
        aria-label={m.activity_title()}
      >
        {panel}
      </PopoverContent>
    </Popover>
  )
}
