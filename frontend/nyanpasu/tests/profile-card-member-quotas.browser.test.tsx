import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { SharedTooltip } from '@nyanpasu/ui/shared-tooltip'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import {
  compositionMemberQuotasOf,
  ProfileCardMemberQuotas,
} from '@/pages/(main)/main/profiles/_modules/profile-card-subscription'
import { m } from '@/paraglide/messages'
import { formatDate } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import type {
  ProfileItem_Serialize,
  ProfileSubscriptionInfo,
} from '@nyanpasu/rpc/types'

const remoteProfile = (
  uid: string,
  name: string,
  subscription?: ProfileSubscriptionInfo,
): ProfileItem_Serialize => ({
  uid,
  name,
  type: 'config',
  config: {
    type: 'file',
    transforms: [],
    source: {
      type: 'remote',
      file: `${uid}.yaml`,
      url: `https://example.test/${uid}`,
      option: {
        with_proxy: false,
        self_proxy: false,
        update_interval_minutes: 0,
      },
      subscription,
    },
  },
})

const composition: ProfileItem_Serialize = {
  uid: 'composition',
  name: 'Composition',
  type: 'config',
  config: {
    type: 'composition',
    base: 'base',
    extend_proxies_from: ['first', { profile: 'quotaless', prefix: 'US ' }],
  },
}

const profiles: ProfileItem_Serialize[] = [
  remoteProfile('base', 'Base', {
    upload: 100,
    download: 200,
    total: 1000,
    expire: 1_800_000_000,
  }),
  remoteProfile('first', 'First', {
    upload: 1_000,
    download: 1_000,
    total: 4_000,
  }),
  remoteProfile('quotaless', 'Quotaless'),
]

test('composition renders one quota row per member with quota data', async ({
  onTestFinished,
}) => {
  const quotas = compositionMemberQuotasOf(composition, profiles)
  expect(quotas.map((item) => item.name)).toEqual(['Base', 'First'])

  const view = await render(
    <TooltipProvider>
      <SharedTooltip>
        <div className="bg-surface text-on-surface w-full p-4">
          <ProfileCardMemberQuotas quotas={quotas} featured={false} />
        </div>
      </SharedTooltip>
    </TooltipProvider>,
  )
  onTestFinished(() => view.unmount())

  const rows = document.querySelectorAll(
    '[data-slot="profile-card-member-quota"]',
  )
  expect(rows).toHaveLength(2)
  expect(rows[0].textContent).toContain('Base')
  expect(rows[0].textContent).toContain(formatBytes(700))
  expect(rows[0].textContent).toContain(
    m.profile_subscription_expires_in({
      expires: formatDate(1_800_000_000_000, 'yyyy-MM-dd'),
    }),
  )
  expect(rows[1].textContent).toContain('First')
  expect(rows[1].textContent).toContain(formatBytes(2_000))
  expect(rows[1].querySelector('p')).toBeNull()
  const meters = Array.from(document.querySelectorAll('[role="meter"]'))
  expect(meters).toHaveLength(2)
  for (const meter of meters) {
    expect(meter.getAttribute('data-variant')).toBe('flat')
    expect(meter.getAttribute('data-size')).toBe('sm')
  }
})

test('members without quota data are skipped and produce no rows', async ({
  onTestFinished,
}) => {
  const quotas = compositionMemberQuotasOf(composition, [
    remoteProfile('base', 'Base'),
    remoteProfile('first', 'First'),
  ])
  expect(quotas).toEqual([])

  const view = await render(
    <TooltipProvider>
      <SharedTooltip>
        <ProfileCardMemberQuotas quotas={quotas} featured />
      </SharedTooltip>
    </TooltipProvider>,
  )
  onTestFinished(() => view.unmount())

  expect(
    document.querySelectorAll('[data-slot="profile-card-member-quota"]'),
  ).toHaveLength(0)
})
