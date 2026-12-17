import Check from '~icons/material-symbols/check-circle-outline-rounded'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import Info from '~icons/material-symbols/info-outline-rounded'
import Warning from '~icons/material-symbols/warning-outline-rounded'
import { useEffect, useState } from 'react'
import { m } from '@/paraglide/messages'
import { useBreakpoint } from '@nyanpasu/hooks'
import { Button, LinearProgress, NoticeCard, NoticeStack } from '@nyanpasu/ui'
import { ActivityAction } from './activity-action'
import { useRunningTasks } from './activity-entry'
import { translate } from './activity-messages'
import { useActivity, usePublish } from './activity-provider'
import { attention, selectOverlay } from './activity-reducer'
import type { Notice } from './types'

const icons = { error: ErrorIcon, warning: Warning, success: Check, info: Info }

function FloatingNotice({
  group,
  hidden,
}: {
  group: Notice[]
  hidden: boolean
}) {
  const n = group[0]
  const Icon = icons[n.severity]
  const publish = usePublish()
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [blur, setBlur] = useState(() => !document.hasFocus())
  const dismiss = () =>
    group.forEach(({ key }) => publish({ type: 'dismiss', key }))
  useEffect(() => {
    const pause = () => setBlur(true)
    const resume = () => setBlur(false)
    window.addEventListener('blur', pause)
    window.addEventListener('focus', resume)
    return () => {
      window.removeEventListener('blur', pause)
      window.removeEventListener('focus', resume)
    }
  }, [])
  const paused = hover || focus || blur || hidden
  const [clock] = useState(() => ({ revision: 0, left: 0 }))
  useEffect(() => {
    if (paused || attention(n) || n.persistent) return
    if (clock.revision !== n.revision) {
      clock.revision = n.revision
      clock.left = n.state === 'resolved' ? 4000 : 6000
    }
    const start = performance.now()
    const timer = setTimeout(
      () => publish({ type: 'dismiss', key: n.key }),
      clock.left,
    )
    return () => {
      clearTimeout(timer)
      clock.left -= performance.now() - start
    }
  }, [clock, n, paused, publish])
  const actions =
    group.length > 1 ? [{ kind: 'tasks' } as const] : (n.actions ?? [])
  const action = (index: number) =>
    actions[index] && <ActivityAction action={actions[index]} notice={n} />
  return (
    <div
      className="pointer-events-auto"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(event) =>
        setFocus(event.currentTarget.contains(event.relatedTarget))
      }
    >
      <NoticeCard
        tone={n.severity}
        icon={<Icon className="size-5" />}
        title={
          group.length > 1
            ? m.activity_group({ count: group.length })
            : translate(n.title)
        }
        count={group.length === 1 && !n.busy ? n.count : undefined}
        body={n.body && translate(n.body)}
        progress={n.busy && <LinearProgress indeterminate />}
        closeLabel={m.common_close()}
        onClose={dismiss}
        secondaryAction={actions.length === 2 && action(0)}
        primaryAction={action(actions.length - 1)}
      />
    </div>
  )
}
export function NoticeOverlay() {
  const state = useActivity()
  const publish = usePublish()
  const narrow = useBreakpoint() === 'xs'
  const running = useRunningTasks()
  const [hidden, setHidden] = useState(document.hidden)
  useEffect(() => {
    const change = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  const { cards, overflow } = selectOverlay(state, narrow ? 1 : 3)
  if (!cards.length) return null
  const summary = overflow > 0 && (
    <Button
      className="pointer-events-auto self-center"
      variant="tonal"
      onClick={() => publish({ type: 'panel', open: true })}
    >
      {narrow
        ? m.activity_more_compact({ count: overflow, running: running.length })
        : m.activity_more({ count: overflow })}
    </Button>
  )
  return (
    <aside
      data-slot="notice-overlay"
      hidden={hidden}
      aria-label={m.activity_title()}
      className="pointer-events-none fixed inset-x-1 top-10 z-40 max-h-[calc(100dvh-56px)] overflow-y-auto p-2 sm:left-auto sm:w-94 md:top-22 md:right-2 md:max-h-[calc(100dvh-104px)]"
    >
      <NoticeStack summary={summary}>
        {cards.map((group) => (
          <FloatingNotice
            key={group[0].groupKey ?? group[0].key}
            group={group}
            hidden={hidden}
          />
        ))}
      </NoticeStack>
    </aside>
  )
}
