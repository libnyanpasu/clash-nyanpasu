import { cva } from 'class-variance-authority'
import { useEffect, useState } from 'react'
import { ctrlButtonVariants } from '@/components/window/window-control'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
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

/** Transparent outer shell matching `menuContentVariants({ variant: 'launcher' })` — no enclosing shade card. */
const shadeShellVariants = cva([
  'overflow-visible rounded-none border-0 bg-transparent shadow-none backdrop-blur-none',
  'supports-[backdrop-filter]:bg-transparent supports-[backdrop-filter]:backdrop-blur-none',
  '[@media(prefers-reduced-transparency:reduce)]:bg-transparent',
  'contrast-more:border-0 contrast-more:bg-transparent',
])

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

export function useActivityAttention() {
  const state = useActivity()
  const count = selectAttentionCount(state)
  const unread =
    state.notices.some((n) => n.seenRevision < n.revision) ||
    state.tasks.some((t) => !pending(t) && !t.seen)
  return { count, unread }
}

/** The panel as a bottom sheet, opened through the activity state. */
export function ActivityDrawer() {
  const state = useActivity()
  const publish = usePublish()

  return (
    <Drawer
      open={state.open}
      onOpenChange={(open) => publish({ type: 'panel', open })}
    >
      <DrawerContent
        aria-describedby={undefined}
        className="bg-surface-container-low dark:bg-surface-container max-h-[82dvh]"
      >
        <DrawerHandle aria-label={m.common_close()} />
        <DrawerTitle className="sr-only">{m.activity_title()}</DrawerTitle>
        <ActivityPanel
          running={selectPanelTasks(state, Date.now())}
          surface="solid"
        />
      </DrawerContent>
    </Drawer>
  )
}

export function ActivityEntry() {
  const state = useActivity()
  const publish = usePublish()
  const mobile = useIsMobile()
  // The mobile app's layout owns the drawer: a notice can open the panel on a
  // page that shows no entry.
  const isMobileApp = useMatchesPlatform('mobile')
  const running = useRunningTasks()
  const progress = running.length === 1 ? running[0].progress : undefined
  const { count, unread } = useActivityAttention()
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
      onClick={mobile || isMobileApp ? () => setOpen(true) : undefined}
    />
  )
  if (isMobileApp) return entry
  if (mobile)
    return (
      <>
        {entry}
        <ActivityDrawer />
      </>
    )
  return (
    <Popover open={state.open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{entry}</PopoverTrigger>
      <PopoverContent
        surface="solid"
        shape="largeIncreased"
        unframed
        align="end"
        className={cn(
          'h-auto max-h-[min(640px,calc(100dvh-56px))] w-100 p-0',
          shadeShellVariants(),
        )}
        aria-label={m.activity_title()}
      >
        <ActivityPanel
          running={selectPanelTasks(state, Date.now())}
          surface="glass"
        />
      </PopoverContent>
    </Popover>
  )
}
