import { Switch } from '@nyanpasu/ui/switch'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { useDnsDraft } from '../_modules/dns-draft'
import DnsFormPage from '../_modules/dns-form-page'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
} from '../../../../_modules/settings-card'
import ServerList from './_modules/server-list'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/dns/upstream/',
)({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.settings_clash_dns_upstream_label() },
  },
})

function RouteComponent() {
  const { draft, updateDns, reads } = useDnsDraft()

  return (
    <>
      <PageTitle />

      <DnsFormPage>
        <div data-slot="dns-upstream-settings">
          <SettingsGroup>
            <ServerList
              field="default-nameserver"
              label={m.settings_clash_dns_default_nameserver_label()}
              description={m.settings_clash_dns_default_nameserver_description()}
            />

            <ServerList
              field="nameserver"
              label={m.settings_clash_dns_nameserver_label()}
              description={m.settings_clash_dns_nameserver_description()}
            />

            <ServerList
              field="proxy-server-nameserver"
              label={m.settings_clash_dns_proxy_server_nameserver_label()}
              description={m.settings_clash_dns_proxy_server_nameserver_description()}
            />

            <ServerList
              field="direct-nameserver"
              label={m.settings_clash_dns_direct_nameserver_label()}
              description={m.settings_clash_dns_direct_nameserver_description()}
            />

            {reads('direct-nameserver-follow-policy') && (
              <SettingsCard>
                <SettingsCardContent>
                  <ItemContainer>
                    <ItemLabel>
                      <ItemLabelText>
                        {m.settings_clash_dns_direct_nameserver_follow_policy_label()}
                      </ItemLabelText>
                    </ItemLabel>

                    <Switch
                      aria-label={m.settings_clash_dns_direct_nameserver_follow_policy_label()}
                      checked={draft.dns['direct-nameserver-follow-policy']}
                      onCheckedChange={(checked) =>
                        updateDns({
                          'direct-nameserver-follow-policy': checked,
                        })
                      }
                    />
                  </ItemContainer>
                </SettingsCardContent>
              </SettingsCard>
            )}

            <ServerList
              field="fallback"
              label={m.settings_clash_dns_fallback_label()}
              description={m.settings_clash_dns_fallback_description()}
            />
          </SettingsGroup>
        </div>
      </DnsFormPage>
    </>
  )
}
