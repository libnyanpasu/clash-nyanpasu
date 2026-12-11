import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import type { LogoEasterEgg } from '@nyanpasu/rpc/types'
import AnimatedLogo from '../src/components/logo/animated-logo'

const easterEgg = vi.hoisted(() => ({
  current: null as LogoEasterEgg | null,
  enabled: [] as boolean[],
}))

vi.mock('@nyanpasu/platform/react', () => ({
  useMatchesPlatform: () => true,
}))
vi.mock('@nyanpasu/query', () => ({
  useLogoEasterEgg: ({ enabled }: { enabled: boolean }) => {
    easterEgg.enabled.push(enabled)
    return { query: { data: easterEgg.current } }
  },
}))

test('the logo wears no accessory on an ordinary day', async () => {
  easterEgg.current = null
  const view = await render(<AnimatedLogo className="size-32" />)

  expect(easterEgg.enabled).toContain(true)
  expect(
    view.container.querySelector('[data-slot="app-logo-easter-egg"]'),
  ).toBeNull()
})

test("the logo wears the day's accessory over itself", async () => {
  easterEgg.current = 'witch_hat'
  const view = await render(<AnimatedLogo className="size-32" />)

  const accessory = view.container.querySelector(
    '[data-slot="app-logo-easter-egg"]',
  )
  expect(accessory).not.toBeNull()
  expect(accessory?.getAttribute('aria-hidden')).toBe('true')
  expect(accessory?.classList).toContain('pointer-events-none')
})

test("the logo wears Teto's baguette over itself", async () => {
  easterEgg.current = 'baguette'
  const view = await render(<AnimatedLogo className="size-32" />)

  const accessory = view.container.querySelector(
    '[data-slot="app-logo-easter-egg"]',
  )
  expect(accessory).not.toBeNull()
  expect(accessory?.getAttribute('aria-hidden')).toBe('true')
  expect(accessory?.classList).toContain('pointer-events-none')
})
