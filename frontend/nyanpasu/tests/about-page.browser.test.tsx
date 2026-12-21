import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { Route } from '../src/pages/(main)/main/settings/about/index'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

vi.hoisted(() => {
  Object.assign(globalThis, { isTauri: true })
})

const rpc = vi.hoisted(() => ({
  openThat: vi.fn(),
  reportIssue: vi.fn(),
}))

vi.mock('@/services/rpc', () => ({ rpc }))
vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useFirstRunStatus: () => ({
    data: {
      notice: {
        kind: 'accepted',
        revision: 1,
        accepted_at: '2026-12-08T08:00:00Z',
      },
    },
  }),
}))
vi.mock('@/components/page-title', () => ({
  PageTitle: ({ children }: { children: string }) => <h1>{children}</h1>,
}))
vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ currentVersion: '2.0.0' }),
}))
vi.mock('@/components/logo/animated-logo', () => ({
  default: ({ className }: { className?: string }) => (
    <div className={className} data-slot="animated-logo" />
  ),
}))

const AboutPage = Route.options.component ?? (() => null)

test('About shows the version and opens the help links', async () => {
  const view = await render(
    <ToastProvider>
      <CapabilitiesProvider snapshot={DEFAULT_TEST_CAPABILITIES}>
        <AboutPage />
      </CapabilitiesProvider>
    </ToastProvider>,
  )

  await expect
    .element(
      view.getByText(m.settings_label_about_version({ version: '2.0.0' })),
    )
    .toBeInTheDocument()

  await expect
    .element(view.getByText(m.settings_about_usage_notice_title()))
    .toBeInTheDocument()

  await view
    .getByRole('button', { name: m.header_help_action_wiki(), exact: false })
    .click()
  await expect
    .poll(() => rpc.openThat)
    .toHaveBeenCalledWith('https://nyanpasu.org')

  await view.getByRole('button', { name: 'GitHub', exact: false }).click()
  await expect
    .poll(() => rpc.openThat)
    .toHaveBeenCalledWith('https://github.com/libnyanpasu/clash-nyanpasu')

  rpc.reportIssue.mockResolvedValue(null)
  await view
    .getByRole('button', { name: m.header_help_action_issues(), exact: false })
    .click()
  await expect
    .poll(() => rpc.reportIssue)
    .toHaveBeenCalledWith(
      expect.objectContaining({ userAgent: expect.any(String) }),
    )
})
