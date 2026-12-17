import { use, useState } from 'react'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { commands } from '@/services/rpc'
import { message } from '@/utils/notification'
import {
  useProfileMutations,
  useUpdateClashProxiesProvider,
  useUpdateClashRulesProvider,
} from '@nyanpasu/query'
import { Button } from '@nyanpasu/ui'
import { Link } from '@tanstack/react-router'
import { useBlockTask } from '../providers/block-task-provider'
import { useNyanpasuUpdate } from '../providers/nyanpasu-update-provider'
import { translate } from './activity-messages'
import { usePublish } from './activity-provider'
import { updateChild } from './bridges/block-tasks'
import { ActivityCancellation } from './bridges/updates'
import { ErrorDetailsDialog } from './error-details-dialog'
import type { Action, Notice } from './types'

function UpdateAction({
  kind,
}: {
  kind: 'install' | 'retryUpdate' | 'cancelUpdate'
}) {
  const update = useNyanpasuUpdate()
  const cancellation = use(ActivityCancellation)
  const [run, label] = (
    {
      install: [update.install, m.settings_about_update_install],
      cancelUpdate: [
        update.cancelDownload,
        m.settings_about_update_cancel_download,
      ],
      retryUpdate: [
        update.snapshot?.release ? update.download : update.check,
        m.settings_about_update_retry_download,
      ],
    } as const
  )[kind]
  return (
    <Button
      variant={kind === 'install' ? 'flat' : 'tonal'}
      size="xs"
      onClick={async () => {
        if (kind === 'cancelUpdate' && cancellation) {
          if (cancellation.current) return
          cancellation.current = true
        }
        try {
          await run()
        } catch (error) {
          if (kind === 'cancelUpdate' && cancellation)
            cancellation.current = false
          await message(m.settings_about_update_failed(), {
            kind: 'error',
            error,
          })
        }
      }}
    >
      {label()}
    </Button>
  )
}
function Activate({ uid }: { uid: string }) {
  const { activate } = useProfileMutations()
  return (
    <Button
      size="xs"
      variant="tonal"
      loading={activate.isPending}
      onClick={() =>
        activate
          .mutateAsync(uid)
          .catch((error) =>
            message(m.activity_failed(), { kind: 'error', error }),
          )
      }
    >
      {m.profile_active_title()}
    </Button>
  )
}
function RetryProvider({
  kind,
  id,
}: {
  kind: 'retryRule' | 'retryProvider'
  id: string
}) {
  const rules = useUpdateClashRulesProvider()
  const proxies = useUpdateClashProxiesProvider()
  const update = kind === 'retryRule' ? rules : proxies
  const publish = usePublish()

  const retry = async () => {
    try {
      await updateChild(kind, id, (name) => update.mutateAsync(name), publish)
    } catch (error) {
      await message(m.activity_failed(), { kind: 'error', error })
    }
  }
  return (
    <Button
      size="xs"
      variant="basic"
      loading={update.isPending}
      onClick={retry}
    >
      {m.activity_retry()}
    </Button>
  )
}
function Restart() {
  const task = useBlockTask('core-manager-restart-sidecar', () =>
    commands.restartSidecar(),
  )
  return (
    <Button
      size="xs"
      variant="flat"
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
    case 'sync':
      return hasPermission('settings:read') ? (
        <Button {...props} asChild>
          <Link onClick={close} to="/main/settings/sync">
            {m.activity_sync()}
          </Link>
        </Button>
      ) : null
    case 'update':
      return (
        <Button {...props} asChild>
          <Link onClick={close} to="/main/settings/about/updates">
            {m.settings_about_update_changelog()}
          </Link>
        </Button>
      )
    case 'install':
    case 'retryUpdate':
    case 'cancelUpdate': {
      const command = {
        install: 'install_app_update',
        retryUpdate: 'download_app_update',
        cancelUpdate: 'cancel_app_update_download',
      }[action.kind]
      return canCall(command) ? <UpdateAction kind={action.kind} /> : null
    }
    case 'profile':
      return hasPermission('profile:read') ? (
        <Button {...props} asChild>
          <Link
            onClick={close}
            to="/main/profiles/$type/detail/$uid"
            params={{ type: 'profile', uid: action.id }}
          >
            {m.common_open()}
          </Link>
        </Button>
      ) : null
    case 'settings':
      return hasPermission('settings:read') ? (
        <Button {...props} asChild>
          <Link onClick={close} to="/main/settings/system/proxy">
            {m.header_settings_action_title()}
          </Link>
        </Button>
      ) : null
    case 'activate':
      return hasPermission('profile:write') ? (
        <Activate uid={action.id} />
      ) : null
    case 'candidate':
      return canCall('open_candidate_config_window') ? (
        <Button
          size="xs"
          variant="tonal"
          onClick={() => commands.openCandidateConfigWindow(action.id)}
        >
          {m.inspect_candidate_view()}
        </Button>
      ) : null
    case 'retryRule':
    case 'retryProvider':
      return hasPermission('proxy:write') ? (
        <RetryProvider kind={action.kind} id={action.id} />
      ) : null
    case 'tasks':
      return (
        <Button
          {...props}
          onClick={() =>
            publish({
              type: 'panel',
              open: true,
              target: notice?.groupKey ?? notice?.key,
            })
          }
        >
          {m.activity_view()}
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
