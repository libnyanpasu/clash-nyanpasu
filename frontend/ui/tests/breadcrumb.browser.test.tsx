import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@nyanpasu/ui/breadcrumb'

test('Breadcrumb renders semantic nav/ol hierarchy, asChild links, separators, ellipsis, and current page', async () => {
  await render(
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink href="#home">Home</BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbEllipsis />
        </BreadcrumbItem>
        <BreadcrumbSeparator>/</BreadcrumbSeparator>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <button type="button">Settings</button>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage>Network</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>,
  )

  const nav = page.getByRole('navigation', { name: 'Breadcrumb' })
  await expect.element(nav).toBeVisible()
  expect(
    nav.element().querySelector('ol[data-slot="breadcrumb-list"]'),
  ).not.toBeNull()

  const homeLink = page.getByRole('link', { name: 'Home' })
  await expect.element(homeLink).toHaveAttribute('href', '#home')

  const settingsButton = page.getByRole('button', { name: 'Settings' })
  await expect.element(settingsButton).toBeVisible()
  expect(settingsButton.element().getAttribute('data-slot')).toBe(
    'breadcrumb-link',
  )

  const currentPage = document.querySelector('[data-slot="breadcrumb-page"]')
  expect(currentPage?.getAttribute('aria-current')).toBe('page')
  expect(currentPage?.getAttribute('aria-disabled')).toBe('true')
  expect(currentPage?.textContent).toBe('Network')

  const separators = document.querySelectorAll(
    '[data-slot="breadcrumb-separator"]',
  )
  expect(separators).toHaveLength(3)
  for (const sep of separators) {
    expect(sep.getAttribute('aria-hidden')).toBe('true')
    expect(sep.getAttribute('role')).toBe('presentation')
  }
  expect(separators[1]?.textContent).toBe('/')

  const ellipsis = document.querySelector('[data-slot="breadcrumb-ellipsis"]')
  expect(ellipsis).not.toBeNull()
})
