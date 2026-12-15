import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import { UsageNoticeRow } from '@/pages/(main)/main/settings/about/_modules/usage-notice-row'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatDate } from '@/utils/date'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

const backend = vi.hoisted(() => ({ status: vi.fn() }))
vi.mock('@nyanpasu/query', () => ({ useFirstRunStatus: backend.status }))

const acceptedAt = '2026-12-08T08:00:00Z'

test.for([1, 2])(
  'About separates recorded revision %i from the installed notice text',
  async (revision, { onTestFinished }) => {
    backend.status.mockReturnValue({
      data: {
        notice: { kind: 'accepted', revision, accepted_at: acceptedAt },
      },
    })
    const view = await render(
      <CapabilitiesProvider snapshot={DEFAULT_TEST_CAPABILITIES}>
        <UsageNoticeRow />
      </CapabilitiesProvider>,
    )
    onTestFinished(async () => {
      await view.unmount()
      backend.status.mockClear()
    })
    await expect
      .element(
        page.getByText(
          m.settings_about_usage_notice_accepted({
            date: formatDate(acceptedAt, 'PPp', getLocale()),
            revision,
          }),
        ),
      )
      .toBeVisible()
    await page
      .getByRole('button', { name: m.settings_about_usage_notice_view() })
      .click()
    const dialog = page.getByRole('dialog', {
      name: m.settings_about_usage_notice_title(),
    })
    await expect.element(dialog).toBeVisible()
    await expect
      .element(
        dialog.getByRole('heading', {
          name: m.settings_about_usage_notice_current_text(),
        }),
      )
      .toBeVisible()
    await expect
      .element(
        dialog.getByText(
          m.settings_about_usage_notice_accepted({
            date: formatDate(acceptedAt, 'PPp', getLocale()),
            revision,
          }),
        ),
      )
      .toBeVisible()
    await expect
      .element(dialog.getByText(m.first_run_notice_point_open_source()))
      .toBeVisible()
    await expect.element(dialog.getByRole('checkbox')).not.toBeInTheDocument()
    await dialog
      .getByRole('button', { name: m.settings_about_usage_notice_close() })
      .click()
    await expect.element(dialog).not.toBeInTheDocument()
  },
)

test('callers without settings:read do not fetch acceptance metadata', async ({
  onTestFinished,
}) => {
  backend.status.mockClear()
  const view = await render(
    <CapabilitiesProvider
      snapshot={{
        ...DEFAULT_TEST_CAPABILITIES,
        permissions: { proxy: 'read' },
      }}
    >
      <UsageNoticeRow />
    </CapabilitiesProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
  })
  expect(backend.status).not.toHaveBeenCalled()
  await expect
    .element(page.getByText(m.settings_about_usage_notice_title()))
    .not.toBeInTheDocument()
})
