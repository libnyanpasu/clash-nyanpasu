import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import { message } from '@/utils/notification'
import { openEditorWindow } from '@/utils/open-editor'
import type { DnsFeatures, DnsKey } from '@nyanpasu/rpc/types'
import type { DnsDraft } from '../src/hooks/use-dns-settings'
import { DnsDraftProvider } from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-draft'
import {
  DnsSwitch,
  DnsTextField,
} from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-fields'
import DnsSaveDock from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-save-dock'
import DnsYamlEntry from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-yaml-entry'
import HostsSection from '../src/pages/(main)/main/settings/clash/dns/hosts/_modules/hosts-section'

const backend = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  save: vi.fn(),
}))
vi.mock('@nyanpasu/query', () => ({
  useClashSystemSettings: () => ({
    upsert: { mutateAsync: backend.save, isPending: false },
  }),
  useClashSetting: (key: string) => ({ value: backend.settings[key] }),
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@/utils/open-editor', () => ({ openEditorWindow: vi.fn() }))

const ALL_KEYS: DnsKey[] = [
  'enable',
  'listen',
  'ipv6',
  'enhanced-mode',
  'fake-ip-range',
  'fake-ip-range6',
  'fake-ip-filter-mode',
  'fake-ip-filter',
  'use-hosts',
  'use-system-hosts',
  'respect-rules',
  'prefer-h3',
  'default-nameserver',
  'nameserver',
  'fallback',
  'proxy-server-nameserver',
  'direct-nameserver',
  'direct-nameserver-follow-policy',
  'nameserver-policy',
  'fallback-filter',
]

const MIHOMO: DnsFeatures = {
  keys: { kind: 'values', value: ALL_KEYS },
  enhanced_mode: { kind: 'values', value: ['normal', 'fake-ip', 'redir-host'] },
  fake_ip_filter_mode: {
    kind: 'values',
    value: ['blacklist', 'whitelist', 'rule'],
  },
  list_values: true,
  fallback_filter_geosite: true,
}

const CLASH_RS: DnsFeatures = {
  ...MIHOMO,
  keys: {
    kind: 'values',
    value: ALL_KEYS.filter(
      (key) =>
        !['use-system-hosts', 'prefer-h3', 'fake-ip-filter-mode'].includes(key),
    ),
  },
  fake_ip_filter_mode: { kind: 'ignored' },
  list_values: false,
}

const SAVED: DnsDraft = {
  dns: {
    enable: true,
    listen: null,
    ipv6: false,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/16',
    'fake-ip-range6': null,
    'fake-ip-filter-mode': 'blacklist',
    'fake-ip-filter': ['+.lan'],
    'use-hosts': false,
    'use-system-hosts': false,
    'respect-rules': false,
    'prefer-h3': false,
    'default-nameserver': ['tls://223.5.5.5'],
    nameserver: ['https://doh.pub/dns-query'],
    fallback: [],
    'proxy-server-nameserver': [],
    'direct-nameserver': [],
    'direct-nameserver-follow-policy': false,
    'nameserver-policy': {},
    'fallback-filter': {
      geoip: true,
      'geoip-code': 'CN',
      ipcidr: [],
      domain: [],
      geosite: [],
    },
    extra: {},
  },
  hosts: {},
}

function setup(
  features: DnsFeatures,
  settings: Record<string, unknown>,
  onTestFinished: (fn: () => Promise<void>) => void,
) {
  backend.settings = settings
  backend.save.mockResolvedValue(undefined)
  onTestFinished(async () => {
    vi.clearAllMocks()
  })

  return render(
    <DnsDraftProvider saved={SAVED} features={features}>
      <DnsSwitch
        field="enable"
        label={m.settings_clash_dns_enable_label()}
        locked={Boolean(settings.enable_tun_mode)}
      />

      <DnsSwitch
        field="respect-rules"
        label={m.settings_clash_dns_respect_rules_label()}
      />

      <DnsSwitch
        field="use-system-hosts"
        label={m.settings_clash_dns_use_system_hosts_label()}
      />

      <DnsTextField
        field="listen"
        label={m.settings_clash_dns_listen_label()}
        placeholder="127.0.0.1:1053"
      />

      <DnsYamlEntry />

      <DnsSaveDock />
    </DnsDraftProvider>,
  )
}

test('saves the edited draft as one patch of dns and hosts', async ({
  onTestFinished,
}) => {
  const view = await setup(MIHOMO, {}, onTestFinished)
  onTestFinished(() => view.unmount())

  // The dock renders into `body`, and rises with the first edit.
  expect(
    page.getByRole('button', { name: m.settings_clash_dns_save() }).elements(),
  ).toHaveLength(0)

  await view
    .getByRole('switch', { name: m.settings_clash_dns_respect_rules_label() })
    .click()
  await page.getByRole('button', { name: m.settings_clash_dns_save() }).click()

  await expect
    .poll(() => backend.save.mock.lastCall)
    .toEqual([
      {
        dns: { ...SAVED.dns, 'respect-rules': true },
        hosts: {},
      },
    ])
})

test('shows only the keys the selected core reads', async ({
  onTestFinished,
}) => {
  const view = await setup(CLASH_RS, {}, onTestFinished)
  onTestFinished(() => view.unmount())

  await expect
    .element(
      view.getByRole('switch', {
        name: m.settings_clash_dns_respect_rules_label(),
      }),
    )
    .toBeInTheDocument()
  expect(
    view
      .getByRole('switch', {
        name: m.settings_clash_dns_use_system_hosts_label(),
      })
      .elements(),
  ).toHaveLength(0)
  expect(
    view.getByText(m.settings_clash_dns_fake_ip_filter_mode_label()).elements(),
  ).toHaveLength(0)
})

test('keeps DNS on while TUN is on', async ({ onTestFinished }) => {
  const view = await setup(MIHOMO, { enable_tun_mode: true }, onTestFinished)
  onTestFinished(() => view.unmount())

  const enable = view.getByRole('switch', {
    name: m.settings_clash_dns_enable_label(),
  })
  await expect.element(enable).toBeChecked()
  await expect.element(enable).toBeDisabled()
})

test('shows the unsaved-changes notice instead of opening the editor window while the draft is edited', async ({
  onTestFinished,
}) => {
  const view = await setup(MIHOMO, {}, onTestFinished)
  onTestFinished(() => view.unmount())

  await view
    .getByRole('switch', { name: m.settings_clash_dns_respect_rules_label() })
    .click()
  await view
    .getByRole('button', { name: m.settings_clash_dns_yaml_open() })
    .click()

  await expect
    .poll(() => vi.mocked(message).mock.lastCall?.[0])
    .toBe(m.settings_clash_dns_yaml_unsaved_notice())
  expect(openEditorWindow).not.toHaveBeenCalled()
})

test('opens the DNS and Hosts editor window while nothing is edited', async ({
  onTestFinished,
}) => {
  const view = await setup(MIHOMO, {}, onTestFinished)
  onTestFinished(() => view.unmount())

  await view
    .getByRole('button', { name: m.settings_clash_dns_yaml_open() })
    .click()

  await expect
    .poll(() => vi.mocked(openEditorWindow).mock.lastCall)
    .toEqual(['dns-hosts', null])
})

const draftView = (saved: DnsDraft) => (
  <DnsDraftProvider saved={saved} features={MIHOMO}>
    <DnsSwitch
      field="respect-rules"
      label={m.settings_clash_dns_respect_rules_label()}
    />

    <HostsSection />

    <DnsSaveDock />
  </DnsDraftProvider>
)

async function renderDraft(
  saved: DnsDraft,
  onTestFinished: (fn: () => Promise<void>) => void,
) {
  backend.settings = {}
  backend.save.mockResolvedValue(undefined)

  const view = await render(draftView(saved))
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  return view
}

const saveButton = () =>
  page.getByRole('button', { name: m.settings_clash_dns_save() })

const inputValues = () =>
  Array.from(
    document.querySelectorAll<HTMLInputElement>(
      '[data-slot="mapping-field-row"] input',
    ),
    (input) => input.value,
  )

const keyInput = (row: number) =>
  document.querySelectorAll<HTMLInputElement>(
    '[data-slot="mapping-field-row"] input',
  )[row * 2]

const WITH_HOSTS: DnsDraft = {
  ...SAVED,
  hosts: { 'a.lan': '10.0.0.1', 'b.lan': '10.0.0.2' },
}

test('keeps an edited draft when the settings are read again or change', async ({
  onTestFinished,
}) => {
  const view = await renderDraft(SAVED, onTestFinished)
  const respectRules = view.getByRole('switch', {
    name: m.settings_clash_dns_respect_rules_label(),
  })

  await respectRules.click()

  // Another clash setting was written: the same DNS settings, read again.
  await view.rerender(draftView({ ...SAVED }))
  await expect.element(respectRules).toBeChecked()

  // The saved DNS settings changed underneath the edit: the edit stays.
  await view.rerender(
    draftView({ ...SAVED, dns: { ...SAVED.dns, ipv6: true } }),
  )
  await expect.element(respectRules).toBeChecked()
  await expect.element(saveButton()).toBeEnabled()
})

test('shows newly saved settings while nothing is edited', async ({
  onTestFinished,
}) => {
  const view = await renderDraft(SAVED, onTestFinished)

  await view.rerender(draftView(WITH_HOSTS))

  await expect
    .poll(inputValues)
    .toEqual(['a.lan', '10.0.0.1', 'b.lan', '10.0.0.2'])
})

test('keeps focus on the next input after a key is edited', async ({
  onTestFinished,
}) => {
  await renderDraft(WITH_HOSTS, onTestFinished)

  await userEvent.fill(keyInput(0), 'c.lan')
  keyInput(0).focus()
  await userEvent.tab()

  expect((document.activeElement as HTMLInputElement).value).toBe('10.0.0.1')
})

test('keeps both rows of a repeated name, and saves only once it is fixed', async ({
  onTestFinished,
}) => {
  const view = await renderDraft(WITH_HOSTS, onTestFinished)

  await userEvent.fill(keyInput(1), 'a.lan')
  await userEvent.tab()

  await expect
    .element(view.getByText(m.settings_clash_dns_duplicate_entry()))
    .toBeVisible()
  expect(inputValues()).toEqual(['a.lan', '10.0.0.1', 'a.lan', '10.0.0.2'])
  await expect.element(saveButton()).toBeDisabled()

  await userEvent.fill(keyInput(1), 'c.lan')
  await saveButton().click()

  await expect
    .poll(() => backend.save.mock.lastCall?.[0].hosts)
    .toEqual({ 'a.lan': '10.0.0.1', 'c.lan': '10.0.0.2' })
})

test('adds a row without overwriting an entry', async ({ onTestFinished }) => {
  const view = await renderDraft(
    { ...SAVED, hosts: { 'new-2': '10.0.0.1' } },
    onTestFinished,
  )

  await view
    .getByRole('button', { name: m.settings_clash_dns_add_entry() })
    .click()

  await expect.poll(inputValues).toEqual(['new-2', '10.0.0.1', 'new-3', ''])
})

test('keeps the delete button square inside mapping field rows', async ({
  onTestFinished,
}) => {
  await renderDraft(WITH_HOSTS, onTestFinished)

  const row = document.querySelector<HTMLElement>(
    '[data-slot="mapping-field-row"]',
  )!
  const removeButton = row.querySelector<HTMLButtonElement>(
    `button[aria-label="${m.settings_clash_dns_remove_entry()}"]`,
  )!

  const assertSquare = () => {
    const rowRect = row.getBoundingClientRect()
    const buttonRect = removeButton.getBoundingClientRect()

    expect(buttonRect.width).toBeCloseTo(buttonRect.height, 1)
    expect(buttonRect.right).toBeLessThanOrEqual(rowRect.right + 1)
  }

  assertSquare()

  // Also check a narrow mobile-width container.
  row.style.width = '280px'
  assertSquare()
})
