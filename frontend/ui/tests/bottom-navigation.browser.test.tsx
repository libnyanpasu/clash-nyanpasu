import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  BottomNavigationBar,
  BottomNavigationItem,
} from '@nyanpasu/ui/bottom-navigation'

test('BottomNavigationBar switches active pill, swaps icons, renders badges, and meets 48px touch targets', async () => {
  function Demo() {
    const [tab, setTab] = useState('home')

    return (
      <BottomNavigationBar value={tab} onValueChange={setTab}>
        <BottomNavigationItem
          value="home"
          icon={<span data-testid="home-inactive">H0</span>}
          activeIcon={<span data-testid="home-active">H1</span>}
        >
          Home
        </BottomNavigationItem>
        <BottomNavigationItem value="proxies" icon={<span>P</span>} badge={128}>
          Proxies
        </BottomNavigationItem>
        <BottomNavigationItem value="logs" icon={<span>L</span>} badge>
          Logs
        </BottomNavigationItem>
      </BottomNavigationBar>
    )
  }

  await render(<Demo />)

  const nav = page.getByRole('navigation', { name: 'Bottom navigation' })
  await expect.element(nav).toBeVisible()
  const navEl = nav.element()
  expect(navEl.className).toContain('box-border')
  expect(navEl.className).toContain('bg-surface-container')
  expect(navEl.className).toContain('pb-[env(safe-area-inset-bottom)]')
  expect(navEl.getBoundingClientRect().height).toBe(80)
  expect(navEl.scrollWidth).toBeLessThanOrEqual(navEl.clientWidth)

  const homeBtn = page.getByRole('button', { name: /Home/ })
  expect(homeBtn.element().getAttribute('aria-current')).toBe('page')
  expect(homeBtn.element().getAttribute('data-active')).toBe('true')
  expect(
    homeBtn.element().querySelector('[data-testid="home-active"]'),
  ).not.toBeNull()
  expect(
    homeBtn.element().querySelector('[data-slot="bottom-navigation-indicator"]')
      ?.className,
  ).toContain('bg-secondary-container')

  // Touch target >= 48x48px.
  const homeRect = homeBtn.element().getBoundingClientRect()
  expect(homeRect.height).toBeGreaterThanOrEqual(48)
  expect(homeRect.width).toBeGreaterThanOrEqual(48)

  // Badges: count capped at 99+ and dot badge.
  const proxiesBtn = page.getByRole('button', { name: /Proxies/ })
  const countBadge = proxiesBtn
    .element()
    .querySelector('[data-slot="bottom-navigation-badge"]')
  expect(countBadge?.getAttribute('data-badge-kind')).toBe('count')
  expect(countBadge?.textContent).toBe('99+')

  const logsBtn = page.getByRole('button', { name: /Logs/ })
  const dotBadge = logsBtn
    .element()
    .querySelector('[data-slot="bottom-navigation-badge"]')
  expect(dotBadge?.getAttribute('data-badge-kind')).toBe('dot')
  expect(dotBadge?.getAttribute('aria-hidden')).toBe('true')

  // Switch active tab.
  await proxiesBtn.click()
  expect(proxiesBtn.element().getAttribute('aria-current')).toBe('page')
  expect(homeBtn.element().getAttribute('aria-current')).toBeNull()
  expect(
    homeBtn.element().querySelector('[data-testid="home-inactive"]'),
  ).not.toBeNull()
  expect(
    proxiesBtn
      .element()
      .querySelector('[data-slot="bottom-navigation-indicator"]'),
  ).not.toBeNull()
})
