import type { PropsWithChildren } from 'react'
import { expect, test } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import { useSystemAccentColor } from '../src/ipc/use-system-accent-color'
import { useThemes } from '../src/ipc/use-themes'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

const PLATFORM = { surface: 'desktop', clientOs: 'linux' } as const

test('an offline desktop still asks its backend for the theme', async ({
  onTestFinished,
}) => {
  const theme = { schemes: {} }
  const testRpc = createTestRpc({
    get_system_accent_color: () => '#ff0000',
    generate_themes: () => [theme],
  })
  const client = new QueryClient()
  const Rpc = rpcWrapper(testRpc.rpc, client)
  onlineManager.setOnline(false)

  const hook = await renderHook(
    () => ({
      accent: useSystemAccentColor().systemAccentColor,
      themes: useThemes([
        { variant: 'tonal_spot', contrastLevel: 0, specVersion: '2025' },
      ]),
    }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <PlatformProvider platform={PLATFORM} bridge="tauri" window={null}>
          <Rpc>{children}</Rpc>
        </PlatformProvider>
      ),
    },
  )
  onTestFinished(async () => {
    await hook.unmount()
    client.clear()
    testRpc.rpc.dispose()
    onlineManager.setOnline(true)
  })

  await expect.poll(() => hook.result.current.accent).toBe('#ff0000')
  await expect.poll(() => hook.result.current.themes).toEqual([theme])
})
