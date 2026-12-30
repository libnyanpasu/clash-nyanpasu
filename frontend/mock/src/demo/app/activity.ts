import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { commitConfig } from './outcome'

export const activityHandlers: MockHandlers<DemoWorld> = {
  getActivity: ({ world }) => world.app.activity,
  getActivitySummary: ({ world }) => ({
    epoch: world.app.activity.epoch,
    revision: world.app.activity.revision,
    notices: [],
    history: [],
  }),
  markActivityRead: ({ world }, request) => {
    const changed = world.app.activity.read_through !== request.through
    world.app.activity.read_through = request.through
    return {
      epoch: world.app.activity.epoch,
      revision: world.app.activity.revision,
      changed,
    }
  },
  dismissNotice: ({ world }, notice) => {
    world.app.activity.dismissed.push(notice)
    const nextRev = String(Number(world.app.activity.revision) + 1)
    world.app.activity.revision = nextRev
    return {
      epoch: world.app.activity.epoch,
      revision: nextRev,
      changed: true,
    }
  },
  clearActivityHistory: ({ world }) => {
    const removed = world.app.activity.history.map((entry) => entry.id)
    world.app.activity.history = []
    const nextRev = String(Number(world.app.activity.revision) + 1)
    world.app.activity.revision = nextRev
    return {
      epoch: world.app.activity.epoch,
      revision: nextRev,
      removed_ids: removed,
      skipped: 0,
      undo_id: null,
      expires_at: null,
    }
  },
  restoreActivityHistory: ({ world }) => ({
    epoch: world.app.activity.epoch,
    revision: world.app.activity.revision,
    restored_ids: [],
    skipped: 0,
    evicted_ids: [],
  }),
  setActivityNotifications: (context, enabled) => {
    context.world.app.config.enable_activity_notifications = enabled
    context.world.app.activity.notifications_enabled = enabled
    return commitConfig(context, 'application')
  },
  cancelTask: ({ world }, request) => ({
    epoch: world.app.activity.epoch,
    task_id: request.task_id,
    accepted_run:
      request.expected_run.kind === 'core_download'
        ? {
            ...request.expected_run,
            core:
              request.expected_run.core === 'clash-meta'
                ? 'mihomo'
                : request.expected_run.core,
          }
        : request.expected_run,
  }),
  retryTask: ({ world }, request) => ({
    epoch: world.app.activity.epoch,
    task_id: request.task_id,
    accepted_run:
      request.expected_run.kind === 'core_download'
        ? {
            ...request.expected_run,
            core:
              request.expected_run.core === 'clash-meta'
                ? 'mihomo'
                : request.expected_run.core,
          }
        : request.expected_run,
  }),
}
