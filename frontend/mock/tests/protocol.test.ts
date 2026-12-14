import { expect, test, vi } from 'vitest'
import {
  createDemoBridgeClient,
  DEMO_BRIDGE_CHANNEL,
  serveDemoBridge,
} from '../src/protocol'

const DEMO = 'https://demo.example'
const STUDIO = 'https://studio.example'

type Message = { data: unknown; origin: string; source: unknown }

/** A window stand-in whose `receive` delivers a message to its listeners. */
function fakeWindow() {
  const listeners = new Set<(message: Message) => void>()
  return {
    addEventListener: (_: 'message', listener: (message: Message) => void) =>
      listeners.add(listener),
    removeEventListener: (_: 'message', listener: (message: Message) => void) =>
      listeners.delete(listener),
    postMessage: (_data: unknown, _origin: string) => {},
    receive: (message: Message) =>
      queueMicrotask(() => listeners.forEach((listener) => listener(message))),
  }
}

/** Two windows that deliver posted messages to each other with their origins. */
function connectWindows() {
  const demo = fakeWindow()
  const studio = fakeWindow()
  // Only the demo posts to the studio, and only the studio to the demo.
  studio.postMessage = (data) =>
    studio.receive({ data, origin: DEMO, source: demo })
  demo.postMessage = (data) =>
    demo.receive({ data, origin: STUDIO, source: studio })
  return { demoWindow: demo, studioWindow: studio } as never as {
    demoWindow: Window
    studioWindow: Window
  }
}

test('the studio calls an allowed demo operation and gets its result', async () => {
  const { demoWindow, studioWindow } = connectWindows()
  const setCss = vi.fn(async (source: string) => `applied ${source}`)
  const client = createDemoBridgeClient(studioWindow, () => demoWindow, DEMO)
  const ready = vi.fn()
  client.onReady(ready)

  serveDemoBridge(
    { theme: { setCss } },
    { host: demoWindow, parent: studioWindow, allowedOrigins: [STUDIO] },
  )
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce())

  await expect(client.call('theme.setCss', 'a {}')).resolves.toBe(
    'applied a {}',
  )
  expect(setCss).toHaveBeenCalledWith('a {}')
})

test('a failing operation rejects with its message', async () => {
  const { demoWindow, studioWindow } = connectWindows()
  const client = createDemoBridgeClient(studioWindow, () => demoWindow, DEMO)
  serveDemoBridge(
    {
      theme: {
        setCss: () => {
          throw new Error('Unrecognised input')
        },
      },
    },
    { host: demoWindow, parent: studioWindow, allowedOrigins: [STUDIO] },
  )
  await expect(client.call('theme.setCss', '{')).rejects.toThrow(
    'Unrecognised input',
  )
})

test('only listed operations resolve', async () => {
  const { demoWindow, studioWindow } = connectWindows()
  const client = createDemoBridgeClient(studioWindow, () => demoWindow, DEMO)
  const state = vi.fn()
  serveDemoBridge(
    { mock: { state } },
    { host: demoWindow, parent: studioWindow, allowedOrigins: [STUDIO] },
  )
  await expect(client.call('mock.state' as never)).rejects.toThrow(
    'unknown demo operation mock.state',
  )
  expect(state).not.toHaveBeenCalled()
})

test('requests from other origins are ignored', async () => {
  const demo = fakeWindow()
  const call = vi.fn()
  serveDemoBridge(
    { theme: { setCss: call } },
    { host: demo as never, parent: fakeWindow(), allowedOrigins: [STUDIO] },
  )
  const reply = vi.fn()
  demo.receive({
    origin: 'https://evil.example',
    source: { postMessage: reply },
    data: {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'call',
      id: 1,
      path: 'theme.setCss',
      args: ['*{}'],
    },
  })
  await new Promise((resolve) => setTimeout(resolve))
  expect(call).not.toHaveBeenCalled()
  expect(reply).not.toHaveBeenCalled()
})
