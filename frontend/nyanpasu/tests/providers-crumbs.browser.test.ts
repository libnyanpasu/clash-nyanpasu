import { expect, test } from 'vitest'
import {
  resolveCrumbParent,
  type ResolvedCrumb,
} from '../src/components/router/route-crumbs'
import { Route as ProxiesProviderRoute } from '../src/pages/(main)/main/providers/proxies/$key'
import { Route as ProvidersRoute } from '../src/pages/(main)/main/providers/route'
import { Route as RulesProviderRoute } from '../src/pages/(main)/main/providers/rules/$key'

const resolved = (
  route: { options: { staticData?: { crumb?: ResolvedCrumb['crumb'] } } },
  fullPath: string,
  params: Record<string, string> = {},
): ResolvedCrumb => ({
  crumb: route.options.staticData!.crumb!,
  params,
  search: {},
  fullPath,
})

test.each([
  ['proxies', ProxiesProviderRoute],
  ['rules', RulesProviderRoute],
])('a %s provider page goes back to the provider list', (kind, route) => {
  const parent = resolveCrumbParent([
    resolved(ProvidersRoute, '/main/providers'),
    resolved(route, `/main/providers/${kind}/warp`, { key: 'warp' }),
  ])

  // The list has no sidebar of its own, so Back is not hidden on desktop.
  expect(parent).toMatchObject({ to: '/main/providers', hub: false })
})
