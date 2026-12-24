import Check from '~icons/material-symbols/check-circle-outline-rounded'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import Info from '~icons/material-symbols/info-outline-rounded'
import Warning from '~icons/material-symbols/warning-outline-rounded'
import { useEffect, useRef } from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'
import { groupNames, sourceName, translate } from './activity-messages'
import { useActivity, usePublish } from './activity-provider'
import { selectOverlay } from './activity-reducer'

const icons = {
  error: ErrorIcon,
  warning: Warning,
  success: Check,
  info: Info,
} as const

/**
 * Headless bridge forwarding active activity notices into the single unified
 * Android-pill `Toast` host instead of floating top-right `NoticeCard` stacks.
 * Persistent details and actions remain available inside the Activity Center.
 */
export function NoticeOverlay() {
  const state = useActivity()
  const publish = usePublish()
  const { snackbar } = useToast()
  const seenRef = useRef(new Map<string, number>())

  useEffect(() => {
    const activeIds = new Set(state.notices.map((n) => n.key))
    for (const id of seenRef.current.keys()) {
      if (!activeIds.has(id)) seenRef.current.delete(id)
    }

    if (state.open || document.hidden) {
      for (const notice of state.notices) {
        seenRef.current.set(notice.key, notice.revision)
      }
      return
    }

    const { cards } = selectOverlay(state, 1)
    const topGroup = cards[0]
    if (!topGroup?.length) return

    const unseen = topGroup.some(
      (notice) =>
        !notice.silent &&
        (seenRef.current.get(notice.key) ?? 0) < notice.revision,
    )

    for (const notice of state.notices) {
      seenRef.current.set(notice.key, notice.revision)
    }

    if (!unseen) return

    const lead = topGroup[0]
    const Icon = icons[lead.severity]
    const grouped = topGroup.length > 1
    const groupKey = lead.groupKey ?? lead.key
    const title = grouped
      ? m.activity_group({ count: topGroup.length })
      : translate(lead.title)
    const message = grouped
      ? groupNames(topGroup)
      : lead.body
        ? translate(lead.body)
        : sourceName(lead.source)

    snackbar({
      key: groupKey,
      tone: lead.severity === 'error' ? 'error' : 'default',
      icon: <Icon className="size-4" />,
      title,
      message,
      duration: lead.severity === 'error' ? 5000 : 3500,
      actionLabel: m.activity_view(),
      onAction: () => publish({ type: 'panel', open: true, target: groupKey }),
    })
  }, [state, publish, snackbar])

  return null
}
