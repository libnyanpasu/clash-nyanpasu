import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  AppBar,
  AppBarActions,
  AppBarExpandedTitle,
  AppBarLeading,
  AppBarTitle,
} from '@nyanpasu/ui/app-bar'

test('AppBar transitions between expanded and scrolled compact title with solid and glass surfaces', async () => {
  function Demo() {
    const [scrolled, setScrolled] = useState(false)
    const [surface, setSurface] = useState<'solid' | 'glass'>('solid')

    return (
      <div>
        <button type="button" onClick={() => setScrolled((prev) => !prev)}>
          Toggle Scrolled
        </button>
        <button
          type="button"
          onClick={() =>
            setSurface((prev) => (prev === 'solid' ? 'glass' : 'solid'))
          }
        >
          Toggle Surface
        </button>

        <AppBar variant="large" scrolled={scrolled} surface={surface}>
          <AppBarLeading>
            <button type="button" aria-label="Back">
              Back
            </button>
          </AppBarLeading>
          <AppBarTitle>Connections</AppBarTitle>
          <AppBarActions>
            <button type="button" aria-label="Search">
              Search
            </button>
          </AppBarActions>
          <AppBarExpandedTitle>Connections</AppBarExpandedTitle>
        </AppBar>
      </div>
    )
  }

  await render(<Demo />)

  const header = document.querySelector('[data-slot="app-bar"]')!
  expect(header.getAttribute('data-variant')).toBe('large')
  expect(header.getAttribute('data-scrolled')).toBe('false')
  expect(header.className).toContain('bg-surface')

  // Unscrolled large variant shows expanded title and hides compact title.
  expect(
    header.querySelector('[data-slot="app-bar-expanded-title"]'),
  ).not.toBeNull()
  expect(
    header
      .querySelector('[data-slot="app-bar-title"]')
      ?.getAttribute('data-visible'),
  ).toBe('false')

  // Scrolled solid shifts to surface-container and promotes compact title.
  await page.getByRole('button', { name: 'Toggle Scrolled' }).click()
  expect(header.getAttribute('data-scrolled')).toBe('true')
  expect(header.className).toContain('bg-surface-container')
  expect(
    header
      .querySelector('[data-slot="app-bar-title"]')
      ?.getAttribute('data-visible'),
  ).toBe('true')
  await expect
    .poll(() => header.querySelector('[data-slot="app-bar-expanded-title"]'))
    .toBeNull()

  // Glass surface applies frosted translucency classes when scrolled.
  await page.getByRole('button', { name: 'Toggle Surface' }).click()
  expect(header.getAttribute('data-surface')).toBe('glass')
  expect(header.className).toContain('backdrop-blur-xl')
})

test('Small AppBar always displays its compact title and omits expanded title', async () => {
  await render(
    <AppBar variant="small">
      <AppBarTitle>Dashboard</AppBarTitle>
      <AppBarExpandedTitle>Ignored Expanded</AppBarExpandedTitle>
    </AppBar>,
  )

  const header = document.querySelector('[data-slot="app-bar"]')!
  expect(
    header
      .querySelector('[data-slot="app-bar-title"]')
      ?.getAttribute('data-visible'),
  ).toBe('true')
  expect(
    header.querySelector('[data-slot="app-bar-expanded-title"]'),
  ).toBeNull()
  await expect.element(page.getByText('Dashboard')).toBeVisible()
})
