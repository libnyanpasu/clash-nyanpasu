import { afterEach, expect, test, vi } from 'vitest'
import { openActivityStream } from '../src/provider/activity-stream'

type Cursor = { epoch: string; revision: string }
type Batch = Cursor & { base_revision: string; invalid?: boolean }

const cursor = (revision: number, epoch = 'a') => ({
  revision: String(revision),
  epoch,
})
const frame = (revision: number, epoch = 'a') => ({
  ...cursor(revision, epoch),
  base_revision: String(revision - 1),
})
const setup = async () => {
  vi.useFakeTimers()
  const reads: ReturnType<typeof Promise.withResolvers<Cursor>>[] = []
  let send: (batch: Batch) => void = () => {}
  const publish = vi.fn()
  const unlisten = vi.fn()
  const stream = openActivityStream<Cursor, Batch>({
    listenResync: () => vi.fn(),
    listen: async (cb) => {
      send = cb
      return unlisten
    },
    read: () => {
      const read = Promise.withResolvers<Cursor>()
      reads.push(read)
      return read.promise
    },
    apply: (_, batch) =>
      batch.invalid ? null : { epoch: batch.epoch, revision: batch.revision },
    publish,
  })
  async function resolve(snapshot: Cursor) {
    const next = reads.shift()!
    next.resolve(snapshot)
    await next.promise
  }
  await Promise.resolve()
  return { stream, send, publish, unlisten, reads, resolve }
}
afterEach(() => vi.useRealTimers())

test('subscribe first, replay without announcements and repair gaps, stale snapshots and unknown epochs', async () => {
  const { stream, send, publish, resolve, reads } = await setup()
  send(frame(42))
  await resolve(cursor(41))
  expect(publish).toHaveBeenLastCalledWith(cursor(42), false)
  send(frame(42))
  expect(publish).toHaveBeenCalledTimes(1)
  send(frame(44))
  expect(publish).toHaveBeenLastCalledWith(cursor(42), true)
  send(frame(45))
  await resolve(cursor(44))
  expect(publish).toHaveBeenLastCalledWith(cursor(45), false)
  send(frame(46))
  expect(publish).toHaveBeenLastCalledWith(cursor(46), false, frame(46))
  stream.reconcile(cursor(46))
  expect(reads).toHaveLength(0)
  stream.reconcile(cursor(47))
  await resolve(cursor(41))
  expect(publish).toHaveBeenLastCalledWith(cursor(46), false)
  send(frame(46, 'b'))
  await resolve(cursor(46, 'b'))
  expect(publish).toHaveBeenLastCalledWith(cursor(46, 'b'), false)
  send({ ...frame(47, 'b'), invalid: true })
  expect(publish).toHaveBeenLastCalledWith(cursor(46, 'b'), true)
  stream.stop()
  await resolve(cursor(48, 'b'))
  expect(publish).toHaveBeenLastCalledWith(cursor(46, 'b'), true)
})

test('overflow discards the suffix and coalesces repair', async () => {
  const { stream, send, publish, resolve, reads } = await setup()
  for (let n = 1; n <= 129; n++) send(frame(n))
  await resolve(cursor(0))
  expect(publish).toHaveBeenLastCalledWith(cursor(0), true)
  await vi.advanceTimersByTimeAsync(0)
  expect(reads).toHaveLength(1)
  await resolve(cursor(129))
  expect(publish).toHaveBeenLastCalledWith(cursor(129), false)
  stream.stop()
})

test('unmount before listener registration releases the late stop without reading', async () => {
  const pending = Promise.withResolvers<() => void>()
  const unlisten = vi.fn()
  const read = vi.fn()
  const stream = openActivityStream({
    listenResync: () => vi.fn(),
    listen: () => pending.promise,
    read,
    apply: () => null,
    publish: vi.fn(),
  })
  stream.stop()
  pending.resolve(unlisten)
  await pending.promise
  expect(unlisten).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
})

test('failed listen stays read-only and retries before replacing the snapshot', async () => {
  vi.useFakeTimers()
  const publish = vi.fn()
  const listen = vi
    .fn()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(vi.fn())
  const read = vi
    .fn()
    .mockResolvedValueOnce(cursor(41))
    .mockResolvedValueOnce(cursor(42))
  const stream = openActivityStream({
    listenResync: () => vi.fn(),
    listen,
    read,
    apply: () => null,
    publish,
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(publish).toHaveBeenLastCalledWith(cursor(41), true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(publish).toHaveBeenLastCalledWith(cursor(42), false)
  stream.stop()
})
