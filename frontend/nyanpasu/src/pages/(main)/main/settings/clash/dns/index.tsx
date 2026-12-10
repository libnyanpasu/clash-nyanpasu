import AltRouteRounded from '~icons/material-symbols/alt-route-rounded'
import LayersRounded from '~icons/material-symbols/layers-rounded'
import ListAltRounded from '~icons/material-symbols/list-alt-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import StorageRounded from '~icons/material-symbols/storage-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import type { ReactNode } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute, Link, type LinkProps } from '@tanstack/react-router'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import DnsControlSwitches from './_modules/dns-control-switches'
import { useDnsDraft } from './_modules/dns-draft'
import DnsFormPage from './_modules/dns-form-page'
import { ENHANCED_MODE_LABELS } from './_modules/dns-labels'
import type { DnsPage } from './_modules/dns-pages'

export const Route = createFileRoute('/(main)/main/settings/clash/dns/')({
  component: RouteComponent,
})

/** A link to one subpage, with its current value and whether it is edited. */
function DnsEntry({
  page,
  to,
  icon,
  title,
  description,
  value,
}: {
  page?: DnsPage
  to: LinkProps['to']
  icon: ReactNode
  title: string
  description: string
  value?: string
}) {
  const { dirtyPages } = useDnsDraft()

  const modified = page !== undefined && dirtyPages.includes(page)

  return (
    <ItemAction
      asChild
      leading={icon}
      title={title}
      description={description}
      value={
        modified || value ? (
          <span className="flex items-center gap-2">
            {modified && (
              <Badge variant="tertiary" size="sm" shape="pill">
                {m.settings_clash_dns_entry_modified()}
              </Badge>
            )}

            {value}
          </span>
        ) : undefined
      }
      data-slot="dns-entry"
    >
      <Link to={to} />
    </ItemAction>
  )
}

function DnsEntries() {
  const { draft, features } = useDnsDraft()

  // A core without a `dns` table Nyanpasu writes has nothing to set here.
  if (features.keys.kind === 'ignored') {
    return (
      <SettingsCard data-slot="dns-unsupported-card">
        <SettingsCardContent>
          {m.settings_clash_dns_unsupported()}
        </SettingsCardContent>
      </SettingsCard>
    )
  }

  const { dns } = draft

  const servers = [
    dns['default-nameserver'],
    dns.nameserver,
    dns['proxy-server-nameserver'],
    dns['direct-nameserver'],
    dns.fallback,
  ].reduce((total, list) => total + list.length, 0)

  return (
    <>
      <ItemSection data-slot="dns-settings-entries">
        <ItemSectionHeader>
          <ItemSectionTitle>
            {m.settings_clash_dns_overview_label()}
          </ItemSectionTitle>
        </ItemSectionHeader>

        <ItemGroup>
          <DnsEntry
            page="basic"
            to="/main/settings/clash/dns/basic"
            icon={<TuneRounded />}
            title={m.settings_clash_dns_basic_label()}
            description={m.settings_clash_dns_basic_description()}
            value={ENHANCED_MODE_LABELS[dns['enhanced-mode']]}
          />

          {dns['enhanced-mode'] === 'fake-ip' && (
            <DnsEntry
              page="fake-ip"
              to="/main/settings/clash/dns/fake-ip"
              icon={<LayersRounded />}
              title={m.settings_clash_dns_fake_ip_label()}
              description={m.settings_clash_dns_fake_ip_description()}
              value={dns['fake-ip-range'] ?? undefined}
            />
          )}

          <DnsEntry
            page="upstream"
            to="/main/settings/clash/dns/upstream"
            icon={<StorageRounded />}
            title={m.settings_clash_dns_upstream_label()}
            description={m.settings_clash_dns_upstream_description()}
            value={m.settings_clash_dns_summary_servers({ count: servers })}
          />

          <DnsEntry
            page="policy"
            to="/main/settings/clash/dns/policy"
            icon={<AltRouteRounded />}
            title={m.settings_clash_dns_nameserver_policy_label()}
            description={m.settings_clash_dns_policy_description()}
            value={m.settings_clash_dns_summary_entries({
              count: Object.keys(dns['nameserver-policy']).length,
            })}
          />
        </ItemGroup>
      </ItemSection>

      <ItemSection data-slot="dns-hosts-entries">
        <ItemSectionHeader>
          <ItemSectionTitle>
            {m.settings_clash_dns_hosts_label()}
          </ItemSectionTitle>
        </ItemSectionHeader>

        <ItemGroup>
          <DnsEntry
            page="hosts"
            to="/main/settings/clash/dns/hosts"
            icon={<ListAltRounded />}
            title={m.settings_clash_dns_hosts_label()}
            description={m.settings_clash_dns_hosts_entry_description()}
            value={m.settings_clash_dns_summary_entries({
              count: Object.keys(draft.hosts).length,
            })}
          />
        </ItemGroup>
      </ItemSection>
    </>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <DnsFormPage profileNotice={false}>
        <DnsControlSwitches />

        <DnsEntries />

        {/* The tools act on the running core, under `proxy`, not the settings. */}
        <RequireCapability command="clash_api_query_dns">
          <ItemSection data-slot="dns-tools-entries">
            <ItemSectionHeader>
              <ItemSectionTitle>
                {m.settings_clash_dns_tools_label()}
              </ItemSectionTitle>
            </ItemSectionHeader>

            <ItemGroup>
              <DnsEntry
                to="/main/settings/clash/dns/tools"
                icon={<SearchRounded />}
                title={m.settings_clash_dns_tools_entry_label()}
                description={m.settings_clash_dns_tools_description()}
              />
            </ItemGroup>
          </ItemSection>
        </RequireCapability>
      </DnsFormPage>
    </>
  )
}
