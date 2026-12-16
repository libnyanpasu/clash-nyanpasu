import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { useSnackbar, type SnackbarEnqueueOptions } from '@nyanpasu/ui/snackbar'
import { translate } from '@/components/activity/activity-messages'
import { usePublish } from '@/components/activity/activity-provider'
import { SIMULATION_PREFIX } from '@/components/activity/activity-reducer'
import { coreNotices } from '@/components/activity/derive/runtime'
import { ErrorDetailsDialog } from '@/components/activity/error-details-dialog'
import type { TaskData } from '@/components/activity/types'
import type { Feedback } from '@/components/providers/feedback-provider'
import { m } from '@/paraglide/messages'

const sample = (name: string) => m.activity_debug_sample({ name })
const coreKey = SIMULATION_PREFIX + 'core'
const batchId = SIMULATION_PREFIX + 'batch'

export default function ActivityDebug() {
  const publish = usePublish()
  const { enqueue, dismiss } = useSnackbar()
  const [details, setDetails] = useState<Feedback>()
  const snackbar = useRef<string | undefined>(undefined)
  const timers = useRef(new Map<string, number>())

  const reset = useCallback(() => {
    for (const timer of timers.current.values()) window.clearInterval(timer)
    timers.current.clear()
    if (snackbar.current) dismiss(snackbar.current)
    publish({ type: 'resetSimulation' })
  }, [dismiss, publish])
  useEffect(() => reset, [reset])

  function sequence(
    name: string,
    steps: number,
    delay: number,
    run: (step: number) => void,
  ) {
    const active = timers.current
    window.clearInterval(active.get(name))
    let step = 0
    run(step)
    const timer = window.setInterval(() => {
      run(++step)
      if (step === steps) {
        window.clearInterval(timer)
        active.delete(name)
      }
    }, delay)
    active.set(name, timer)
  }

  function show(options: SnackbarEnqueueOptions) {
    window.clearInterval(timers.current.get('burst'))
    timers.current.delete('burst')
    snackbar.current = enqueue(options)
  }

  function error() {
    const feedback: Feedback = {
      kind: 'error',
      message: sample(m.activity_save_failed()),
      details: 'EACCES: debug/settings.yaml',
    }
    show({
      message: feedback.message,
      tone: 'error',
      actionLabel: m.common_details(),
      onAction: () => setDetails(feedback),
    })
  }

  function crash(recover: boolean) {
    const running = {
      kind: 'running',
      networkAtRisk: null,
      controller: null,
      restartAttempt: null,
    } as const
    let previous: Parameters<typeof coreNotices>[1] = running
    sequence('core', 4, 1500, (step) => {
      let next: typeof previous = { ...running, kind: 'stopped_error' }
      if (step > 0 && step < 4)
        next = { ...running, kind: 'restarting', restartAttempt: step }
      if (step === 4 && recover) next = running
      for (const change of coreNotices(previous, next)) {
        // Keep production state transitions, but never expose real restart actions.
        if (change.type === 'upsert') {
          const notice = change.notice
          publish({
            type: 'upsert',
            notice: {
              ...notice,
              key: coreKey,
              count: next.restartAttempt ?? previous.restartAttempt ?? 1,
              title: { text: sample(translate(notice.title)) },
              actions: [],
            },
          })
        } else if (change.type === 'resolve') {
          publish({
            ...change,
            key: coreKey,
            title: { text: sample(translate(change.title)) },
          })
        }
      }
      previous = next
    })
  }

  function overflow() {
    const labels = [
      m.activity_proxy(),
      m.activity_tun(),
      m.activity_service_failed(),
      m.activity_service_update(),
      m.activity_fallback(),
    ]
    labels.forEach((name, index) =>
      publish({
        type: 'upsert',
        notice: {
          key: SIMULATION_PREFIX + index,
          source: 'service',
          severity: 'warning',
          title: { text: sample(name) },
        },
      }),
    )
  }

  function task(data: TaskData) {
    publish({ type: 'task', task: data })
  }

  function download() {
    sequence('download', 20, 500, (step) =>
      task({
        id: SIMULATION_PREFIX + 'download',
        source: 'core',
        title: { text: sample(m.activity_core_download({ name: 'Mihomo' })) },
        status: step === 20 ? 'succeeded' : 'running',
        progress: {
          done: step * 1048576,
          total: 20 * 1048576,
          bytes: true,
          rate: 2097152,
        },
      }),
    )
  }

  function batch() {
    function child(index: number, status: TaskData['status']) {
      task({
        id: batchId + '.' + index,
        parentId: batchId,
        source: 'provider',
        title: {
          text: sample(
            m.dashboard_widget_config_proxy_providers() + ' ' + index,
          ),
        },
        status,
      })
    }
    sequence('batch', 5, 900, (step) => {
      if (step === 0) {
        task({
          id: batchId,
          source: 'provider',
          title: { text: sample(m.activity_debug_batch()) },
          status: 'running',
          progress: { done: 0, total: 5 },
        })
        for (let i = 1; i <= 5; i++) child(i, 'queued')
        return
      }
      child(step, step === 5 ? 'failed' : 'succeeded')
    })
  }

  function burst() {
    sequence('burst', 2, 450, (index) => {
      snackbar.current = enqueue({
        message: sample(String(index + 1) + ' / 3'),
      })
    })
  }

  const info = () => show({ message: sample(m.activity_applied()) })
  return (
    <ItemSection data-slot="activity-debug-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.activity_debug_title()}</ItemSectionTitle>
      </ItemSectionHeader>
      <ItemSectionDescription>{m.activity_debug_hint()}</ItemSectionDescription>
      <ItemGroup>
        <ItemAction title={m.activity_debug_info()} onClick={info} />
        <ItemAction
          title={m.activity_debug_action()}
          onClick={() =>
            show({
              message: sample(m.activity_refresh()),
              actionLabel: m.activity_title(),
              onAction: () => publish({ type: 'panel', open: true }),
            })
          }
        />
        <ItemAction title={m.activity_debug_burst()} onClick={burst} />
        <ItemAction title={m.activity_debug_error()} onClick={error} />
      </ItemGroup>
      <ItemGroup>
        <ItemAction
          title={m.activity_debug_recover()}
          onClick={() => crash(true)}
        />
        <ItemAction
          title={m.activity_debug_stop()}
          onClick={() => crash(false)}
        />
        <ItemAction title={m.activity_debug_overflow()} onClick={overflow} />
      </ItemGroup>
      <ItemGroup>
        <ItemAction title={m.activity_debug_download()} onClick={download} />
        <ItemAction
          title={m.activity_debug_pending()}
          onClick={() =>
            task({
              id: SIMULATION_PREFIX + 'pending',
              source: 'service',
              title: { text: sample(m.activity_service_busy()) },
              status: 'running',
            })
          }
        />
        <ItemAction title={m.activity_debug_batch()} onClick={batch} />
      </ItemGroup>
      <ItemGroup>
        <ItemAction
          title={m.activity_debug_reset()}
          onClick={() => {
            setDetails(undefined)
            reset()
          }}
        />
      </ItemGroup>
      <ErrorDetailsDialog
        feedback={details}
        onClose={() => setDetails(undefined)}
      />
    </ItemSection>
  )
}
