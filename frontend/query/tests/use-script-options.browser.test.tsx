import { expect, test } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import type {
  ProfileDocument_Serialize,
  ScriptManifest_Serialize,
  ScriptTransformOptionsSnapshot_Serialize,
  Value,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { useProfile } from '../src/ipc/use-profile'
import { useScriptOptions } from '../src/ipc/use-script-options'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

const sampleManifest: ScriptManifest_Serialize = {
  meta: {
    name: 'Smart Routing',
    version: '1.0.0',
  },
  options: [
    {
      key: 'enableIpv6',
      label: 'Enable IPv6',
      required: false,
      type: 'boolean',
      default: true,
    },
    {
      key: 'mode',
      label: 'Mode',
      required: false,
      type: 'select',
      default: 'balanced',
      options: [
        { label: 'Balanced', value: 'balanced' },
        { label: 'Strict', value: 'strict' },
      ],
    },
  ],
}

test('useScriptOptions respects enabled=false without invoking the backend', async ({
  onTestFinished,
}) => {
  const testRpc = createTestRpc({})
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrapper = rpcWrapper(testRpc.rpc, client)

  const hook = await renderHook(
    () => useScriptOptions('script_1', { enabled: false }),
    { wrapper },
  )
  onTestFinished(async () => {
    await hook.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  expect(hook.result.current.query.fetchStatus).toBe('idle')
  expect(testRpc.invoke).not.toHaveBeenCalled()
})

test('useScriptOptions fetches, saves, and resets options while invalidating getProfiles', async ({
  onTestFinished,
}) => {
  let savedValues: Record<string, Value> = {}
  let getProfilesCount = 0

  const buildSnapshot = (): ScriptTransformOptionsSnapshot_Serialize => ({
    manifest: sampleManifest,
    saved_values: { ...savedValues },
    effective_values: {
      enableIpv6:
        typeof savedValues.enableIpv6 === 'boolean'
          ? savedValues.enableIpv6
          : true,
      mode:
        typeof savedValues.mode === 'string' ? savedValues.mode : 'balanced',
    },
  })

  const testRpc = createTestRpc({
    get_profiles: () => {
      getProfilesCount += 1
      return {
        current: null,
        global_transforms: [],
        valid: [],
        items: [],
      } satisfies ProfileDocument_Serialize
    },
    get_script_transform_options: () => buildSnapshot(),
    set_script_transform_options: (params) => {
      savedValues = { ...(params?.options as Record<string, Value>) }
      return buildSnapshot()
    },
    reset_script_transform_options: () => {
      savedValues = {}
      return buildSnapshot()
    },
  })

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const wrapper = rpcWrapper(testRpc.rpc, client)

  const hook = await renderHook(
    () => ({
      profiles: useProfile(),
      options: useScriptOptions('script_1'),
    }),
    { wrapper },
  )
  onTestFinished(async () => {
    await hook.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  await expect
    .poll(() => hook.result.current.options.query.data?.effective_values.mode)
    .toBe('balanced')
  await expect.poll(() => getProfilesCount).toBe(1)

  await hook.result.current.options.setOptions.mutateAsync({
    enableIpv6: false,
    mode: 'strict',
  })

  await expect
    .poll(() => hook.result.current.options.query.data?.effective_values.mode)
    .toBe('strict')
  expect(hook.result.current.options.query.data?.saved_values).toEqual({
    enableIpv6: false,
    mode: 'strict',
  })
  await expect.poll(() => getProfilesCount).toBeGreaterThanOrEqual(2)

  const countBeforeReset = getProfilesCount
  await hook.result.current.options.resetOptions.mutateAsync()

  await expect
    .poll(() => hook.result.current.options.query.data?.effective_values.mode)
    .toBe('balanced')
  expect(hook.result.current.options.query.data?.saved_values).toEqual({})
  await expect.poll(() => getProfilesCount).toBeGreaterThan(countBeforeReset)
})
