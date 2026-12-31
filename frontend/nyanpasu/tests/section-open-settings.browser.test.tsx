import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import type { SectionOpenSettings } from '@nyanpasu/rpc/types'
import SectionOpenBehaviorItems, {
  SectionOpenPagesEntry,
} from '../src/pages/(main)/main/settings/nyanpasu/tray/_modules/section-open-behavior'

const backend = vi.hoisted(() => ({
  value: undefined as SectionOpenSettings | undefined,
  upsert: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: (props: React.ComponentProps<'a'>) => <a {...props} />,
}))
vi.mock('@nyanpasu/query', () => ({
  useSetting: () => ({ value: backend.value, upsert: backend.upsert }),
}))

beforeEach(() => {
  backend.value = undefined
  backend.upsert.mockReset().mockResolvedValue(undefined)
})

test('a page is saved without touching the other pages', async () => {
  const screen = await render(<SectionOpenBehaviorItems />)

  await screen
    .getByRole('combobox', { name: m.navbar_label_settings() })
    .click()
  await screen.getByRole('option', { name: m.section_open_window() }).click()

  expect(backend.upsert).toHaveBeenCalledExactlyOnceWith({ settings: 'window' })
})

test('pages that follow the default name what it is', async () => {
  backend.value = { global: 'last', logs: 'main' }
  const screen = await render(<SectionOpenBehaviorItems />)

  await expect
    .element(screen.getByRole('combobox', { name: m.navbar_label_rules() }))
    .toHaveTextContent(
      m.section_open_inherit({ behavior: m.section_open_last() }),
    )
  await expect
    .element(screen.getByRole('combobox', { name: m.navbar_label_logs() }))
    .toHaveTextContent(m.section_open_main())
})

test('the entry counts the pages that differ from the default', async () => {
  backend.value = { global: 'main', logs: 'window', rules: 'main' }
  const screen = await render(<SectionOpenPagesEntry />)

  await expect
    .element(screen.getByText(m.section_open_pages_differ({ count: 1 })))
    .toBeVisible()

  backend.value = undefined
  await screen.rerender(<SectionOpenPagesEntry />)

  await expect
    .element(screen.getByText(m.section_open_pages_default()))
    .toBeVisible()
})
