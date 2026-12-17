import { useEffect, useRef } from 'react'
import { useBlockTaskContext } from '../../providers/block-task-provider'
import { usePublish } from '../activity-provider'
import type { Change, TaskData } from '../types'

const registered = [
  ['core-manager-restart-sidecar', 'core', 'activity_restarting'],
  ['update-remote-profile-', 'profile', 'profile_subscription_update'],
  ['update-proxies-provider-', 'provider', 'providers_proxies_title'],
  ['update-rules-provider-', 'provider', 'providers_rules_title'],
  ['delay-group-test-', 'provider', 'proxies_group_delay_test_title'],
  [
    'healthcheck-proxies-provider-',
    'provider',
    'proxies_group_delay_test_title',
  ],
] as const
export function BlockTasks() {
  const { tasks } = useBlockTaskContext()
  const prev = useRef<typeof tasks>({})
  const publish = usePublish()
  useEffect(() => {
    for (const task of Object.values(tasks)) {
      if (prev.current[task.id] === task) continue
      const row = registered.find(([key]) => task.id.startsWith(key))
      if (!row || task.status === 'idle') continue
      const status = task.status === 'success' ? 'succeeded' : 'failed'
      publish({
        type: 'task',
        task: {
          id: task.id,
          title: { key: row[2] },
          source: row[1],
          status: task.status === 'pending' ? 'running' : status,
          detail: task.error?.message,
        },
      })
    }
    prev.current = tasks
  }, [tasks, publish])
  return null
}
type Kind = 'retryProvider' | 'retryRule'
type Publish = (change: Change) => void
export async function updateChild(
  kind: Kind,
  name: string,
  update: (name: string) => Promise<unknown>,
  publish: Publish,
) {
  const task: TaskData = {
    parentId: 'provider.update_all:' + kind,
    id: 'provider.update:' + kind + ':' + name,
    title: { text: name },
    status: 'running',
    source: 'provider',
  }
  publish({ type: 'task', task })
  try {
    await update(name)
    publish({ type: 'task', task: { ...task, status: 'succeeded' } })
  } catch (error) {
    publish({
      type: 'task',
      task: {
        ...task,
        status: 'failed',
        action: { kind, id: name },
        detail: String(error),
      },
    })
    throw error
  }
}
export async function updateProviders(
  kind: Kind,
  names: string[],
  update: (name: string) => Promise<unknown>,
  publish: Publish,
) {
  if (!names.length) return
  const id = 'provider.update_all:' + kind
  const title =
    kind === 'retryProvider'
      ? 'providers_proxies_title'
      : 'providers_rules_title'
  publish({
    type: 'task',
    task: {
      id,
      title: { key: title },
      source: 'provider',
      status: 'running',
      progress: { done: 0, total: names.length },
    },
  })
  const results = await Promise.allSettled(
    names.map((name) => updateChild(kind, name, update, publish)),
  )
  if (results.some((r) => r.status === 'rejected'))
    publish({
      type: 'upsert',
      notice: {
        key: id,
        source: 'provider',
        severity: 'warning',
        title: { key: 'activity_partial' },
        actions: [{ kind: 'tasks' }],
      },
    })
  else publish({ type: 'remove', key: id })
}
