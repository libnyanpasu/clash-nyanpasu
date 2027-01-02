import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import catNormal from '@root/backend/tauri/icons/tray/cat/normal.png'
import catTun from '@root/backend/tauri/icons/tray/cat/tun.png'
import mascotNormal from '@root/backend/tauri/icons/tray/mascot/normal.png'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  IconArt,
  StoredIconArt,
} from '../src/pages/(main)/main/settings/nyanpasu/_modules/icon-art'

// A saved icon is served under a URL of its own, so the URL says nothing about
// the art.
const saved = vi.hoisted(() => ({ icons: {} as Record<string, string> }))

vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useTrayIcon: (mode: string) => saved.icons[mode],
}))
vi.mock('@/components/ui/image', () => ({
  TrayImage: ({ mode, className }: { mode: string; className?: string }) => (
    <img src={saved.icons[mode]} alt={mode} className={className} />
  ),
}))
vi.mock('@/services/rpc', () => ({
  queries: { isTrayIconSet: () => ({}) },
  mutations: { setTrayIconFromBytes: () => ({}), setTrayIcon: () => ({}) },
}))

test('only the bundled cats are centered optically', async ({
  onTestFinished,
}) => {
  saved.icons = {
    normal: `${mascotNormal}?saved`,
    tun: `${catTun}?saved`,
  }
  const client = new QueryClient()
  const view = await render(
    <QueryClientProvider client={client}>
      <IconArt src={catNormal} className="size-6" />
      <IconArt src={mascotNormal} className="size-6" />
      <StoredIconArt mode="normal" className="size-6" />
      <StoredIconArt mode="tun" className="size-6" />
    </QueryClientProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
  })

  const images = [...view.container.querySelectorAll('img')]
  const shifted = () =>
    images.map((image) => getComputedStyle(image).translate !== 'none')

  await expect.poll(shifted).toEqual([true, false, false, true])
})
