import type {
  ActivityDelta_Serialize,
  ActivitySnapshot_Serialize,
  ActivitySummary,
  ActivitySummaryDelta,
} from '@nyanpasu/rpc/types'

type Cursor = { epoch: string; revision: string }
type Batch = Cursor & { base_revision: string }
type Row = { id: string }

function put<T extends Row>(rows: T[], value: T) {
  const index = rows.findIndex((row) => row.id === value.id)
  if (index < 0) return [...rows, value]
  return rows.with(index, value)
}

function archive<T extends Row & { revision: string }>(rows: T[], value: T) {
  return [...rows.filter((row) => row.id !== value.id), value].sort((a, b) =>
    Number(BigInt(a.revision) - BigInt(b.revision)),
  )
}

export function applyDesktop(
  snapshot: ActivitySnapshot_Serialize,
  batch: ActivityDelta_Serialize,
) {
  const next = { ...snapshot, revision: batch.revision }
  for (const change of batch.changes) {
    switch (change.kind) {
      case 'put_notice':
        next.notices = put(next.notices, change.value)
        break
      case 'put_task':
        next.tasks = put(next.tasks, change.value)
        break
      case 'put_history':
        next.history = archive(next.history, change.value)
        break
      case 'remove_notice':
        next.notices = next.notices.filter((row) => row.id !== change.id)
        break
      case 'remove_task':
        next.tasks = next.tasks.filter((row) => row.id !== change.id)
        break
      case 'remove_history':
        next.history = next.history.filter((row) => row.id !== change.id)
        break
      case 'view':
        next.read_through = change.read_through
        next.dismissed = change.dismissed
        break
      case 'settings':
        next.notifications_enabled = change.notifications_enabled
        break
      default:
        return null
    }
  }
  return next
}

export function applySummary(
  snapshot: ActivitySummary,
  batch: ActivitySummaryDelta,
) {
  const next = { ...snapshot, revision: batch.revision }
  for (const change of batch.changes) {
    switch (change.kind) {
      case 'put_notice':
        next.notices = put(next.notices, change.value)
        break
      case 'put_history':
        next.history = archive(next.history, change.value)
        break
      case 'remove_notice':
        next.notices = next.notices.filter((row) => row.id !== change.id)
        break
      case 'remove_history':
        next.history = next.history.filter((row) => row.id !== change.id)
        break
      default:
        return null
    }
  }
  return next
}

type Stop = () => void
type Stream<S, D> = {
  listenResync: (refresh: Stop) => Stop
  listen: (receive: (batch: D) => void) => Promise<Stop>
  read: () => Promise<S>
  apply: (snapshot: S, batch: D) => S | null
  publish: (snapshot: S | null, stale: boolean, live?: D) => void
}

const BUFFER_LIMIT = 128
const RETRY_DELAYS = [1000, 3000, 10000] as const

/** One subscription, buffer, and cursor per authenticated surface. Only direct,
 * contiguous delivery is live. Bootstrap and repair never announce old rows. */
export function openActivityStream<S extends Cursor, D extends Batch>(
  stream: Stream<S, D>,
) {
  let current: S | null = null
  let stopListening: Stop | undefined
  let closed = false
  let busy = false
  let dirty = false
  let stale = true
  let retry = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: D[] = []

  function advance(snapshot: S, batch: D) {
    if (snapshot.epoch !== batch.epoch || !/^\d+$/.test(batch.revision))
      return null
    if (BigInt(batch.revision) <= BigInt(snapshot.revision)) return snapshot
    if (
      snapshot.revision !== batch.base_revision ||
      BigInt(batch.revision) !== BigInt(snapshot.revision) + 1n
    )
      return null
    try {
      return stream.apply(snapshot, batch)
    } catch {
      // Malformed payloads cannot advance a trusted cursor.
      return null
    }
  }

  function receive(batch: D) {
    if (closed) return
    if (busy) {
      if (pending.length >= BUFFER_LIMIT) {
        dirty = true
        pending = []
      } else if (!dirty) pending.push(batch)
      return
    }
    if (!current || stale) {
      if (timer === undefined) refresh()
      return
    }
    const next = advance(current, batch)
    if (!next) {
      stale = true
      stream.publish(current, true)
      refresh()
    } else if (next !== current) {
      current = next
      stream.publish(current, false, batch)
    }
  }

  async function synchronize() {
    timer = undefined
    busy = true
    dirty = false
    pending = []
    try {
      if (!stopListening) {
        try {
          const stop = await stream.listen(receive)
          if (closed) {
            stop()
            return
          }
          stopListening = stop
        } catch {
          if (closed) return
          // Still offer a read-only snapshot while subscriptions are unavailable.
        }
      }
      let next = await stream.read()
      if (!/^\d+$/.test(next.revision))
        throw new Error('Invalid activity cursor')
      if (closed) return
      if (
        current &&
        current.epoch === next.epoch &&
        BigInt(next.revision) < BigInt(current.revision)
      )
        next = current
      for (const batch of pending) {
        const updated = advance(next, batch)
        if (!updated) {
          dirty = true
          break
        }
        next = updated
      }
      current = next
      stale = !stopListening || dirty
      stream.publish(next, stale)
      if (!stale) retry = 0
    } catch {
      if (closed) return
      stale = true
      stream.publish(current, true)
    } finally {
      busy = false
      pending = []
      if (!closed && stale) {
        const delay = RETRY_DELAYS[retry]
        if (delay !== undefined) {
          timer = setTimeout(
            () => synchronize(),
            dirty && retry === 0 ? 0 : delay,
          )
          retry++
        }
      }
    }
  }

  function refresh() {
    if (closed) return
    if (busy) {
      dirty = true
      return
    }
    clearTimeout(timer)
    retry = 0
    synchronize()
  }

  const stopResync = stream.listenResync(refresh)
  refresh()
  return {
    refresh,
    reconcile(receipt: Cursor) {
      if (
        !current ||
        receipt.epoch !== current.epoch ||
        BigInt(receipt.revision) > BigInt(current.revision)
      )
        refresh()
    },
    stop() {
      closed = true
      clearTimeout(timer)
      stopResync()
      stopListening?.()
      pending = []
    },
  }
}
