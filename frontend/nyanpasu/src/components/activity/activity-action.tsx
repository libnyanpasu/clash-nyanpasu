import { useState } from 'react'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { commands } from '@/services/rpc'
import { message } from '@/utils/notification'
import { Button } from '@nyanpasu/ui'
import { Link } from '@tanstack/react-router'
import { useBlockTask } from '../providers/block-task-provider'
import { translate } from './activity-messages'
import { usePublish } from './activity-provider'
import { ErrorDetailsDialog } from './error-details-dialog'
import type { Action, Notice } from './types'

function Restart() {
  const task = useBlockTask('core-manager-restart-sidecar', () =>
    commands.restartSidecar(),
  )
  return (
    <Button
      size="xs"
      variant="tonal"
      loading={task.isPending}
      onClick={() =>
        task
          .execute()
          .catch((error) =>
            message(m.activity_failed(), { kind: 'error', error }),
          )
      }
    >
      {m.dashboard_widget_core_action_restart_again()}
    </Button>
  )
}

export function ActivityAction({
  action,
  notice,
}: {
  action: Action
  notice?: Notice
}) {
  const { hasPermission, canCall } = useCapabilities()
  const publish = usePublish()
  const [open, setOpen] = useState(false)
  const close = () => publish({ type: 'panel', open: false })
  const props = { size: 'xs', variant: 'basic' } as const
  switch (action.kind) {
    case 'tasks':
      return (
        <Button
          {...props}
          onClick={() => publish({ type: 'panel', open: true })}
        >
          {m.activity_title()}
        </Button>
      )
    case 'details':
      if (!notice) return null
      return (
        <>
          <Button {...props} onClick={() => setOpen(true)}>
            {m.common_details()}
          </Button>
          <ErrorDetailsDialog
            feedback={
              open
                ? {
                    message: translate(notice.title),
                    kind: 'error',
                    candidate: notice.candidate,
                    details: notice.detail,
                  }
                : undefined
            }
            onClose={() => setOpen(false)}
          />
        </>
      )
    case 'logs': {
      if (!hasPermission('logs:read')) return null
      const service = notice?.source === 'service'
      return (
        <Button {...props} asChild>
          <Link
            onClick={close}
            to="/main/logs/list"
            search={{ source: service ? 'service' : 'core' }}
          >
            {service
              ? m.dashboard_widget_core_action_service_logs()
              : m.dashboard_widget_core_action_logs()}
          </Link>
        </Button>
      )
    }
    case 'restart':
      return canCall('restart_sidecar') ? <Restart /> : null
    case 'channel':
      return hasPermission('settings:read') ? (
        <Button {...props} asChild>
          <Link onClick={close} to="/main/settings/clash/control">
            {m.dashboard_widget_core_action_channel_settings()}
          </Link>
        </Button>
      ) : null
    case 'service':
      return hasPermission('settings:read') ? (
        <Button {...props} asChild>
          <Link onClick={close} to="/main/settings/system/service">
            {m.dashboard_widget_core_action_service_settings()}
          </Link>
        </Button>
      ) : null
    default:
      return null
  }
}
