import Apps from '~icons/material-symbols/apps'
import BalanceRounded from '~icons/material-symbols/balance-rounded'
import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import DeployedCodeRounded from '~icons/material-symbols/deployed-code-rounded'
import DesignServicesRounded from '~icons/material-symbols/design-services-rounded'
import DesktopWindowsRounded from '~icons/material-symbols/desktop-windows-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import GridViewOutlineRounded from '~icons/material-symbols/grid-view-outline-rounded'
import KeyboardRounded from '~icons/material-symbols/keyboard-rounded'
import LanRounded from '~icons/material-symbols/lan-rounded'
import PaletteRounded from '~icons/material-symbols/palette-rounded'
import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import ReceiptLongRounded from '~icons/material-symbols/receipt-long-rounded'
import SchemaRounded from '~icons/material-symbols/schema-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import SpeedRounded from '~icons/material-symbols/speed-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import TouchAppRounded from '~icons/material-symbols/touch-app-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import VpnLockRounded from '~icons/material-symbols/vpn-lock-rounded'
import WidgetsRounded from '~icons/material-symbols/widgets-rounded'
import type { ReactNode } from 'react'
import type { NavigationListItemColor } from '@nyanpasu/ui'

export interface SampleEntry {
  id: string
  name: string
  icon: ReactNode
  color: NavigationListItemColor
  description: string
}

const entry = (
  id: string,
  name: string,
  icon: ReactNode,
  color: NavigationListItemColor,
  description: string,
): SampleEntry => ({ id, name, icon, color, description })

export const SETTINGS_GROUPS = [
  {
    label: 'System',
    entries: [
      entry(
        'proxy',
        'Proxy',
        <VpnLockRounded />,
        'blue',
        'System proxy, TUN, routing mode, proxy guard',
      ),
      entry(
        'service',
        'Service & startup',
        <PowerSettingsNewRounded />,
        'green',
        'Service mode, start with system, system tools',
      ),
    ],
  },
  {
    label: 'Clash',
    entries: [
      entry(
        'core',
        'Core management',
        <DeployedCodeRounded />,
        'purple',
        'Switch, update and restart the core',
      ),
      entry(
        'core-settings',
        'Core settings',
        <TuneRounded />,
        'orange',
        'Unified delay, TCP concurrency, delay test',
      ),
      entry(
        'network',
        'Ports & network',
        <LanRounded />,
        'cyan',
        'Mixed port, LAN, IPv6, TUN stack',
      ),
      entry(
        'dns',
        'DNS & Hosts',
        <DnsRounded />,
        'green',
        'Resolvers, Fake-IP, hosts and DNS tools',
      ),
      entry(
        'controller',
        'Control channel',
        <SwapHorizRounded />,
        'blue',
        'IPC, external controller, API secret',
      ),
      entry(
        'runtime',
        'Runtime config',
        <DataObjectRounded />,
        'yellow',
        'Field filter, include-all, built-in scripts',
      ),
    ],
  },
  {
    label: 'Nyanpasu',
    entries: [
      entry(
        'interface',
        'Interface',
        <PaletteRounded />,
        'pink',
        'Language, theme mode and theme color',
      ),
      entry(
        'tray',
        'Tray & window',
        <DesktopWindowsRounded />,
        'cyan',
        'Tray menu, tray icon, close behavior',
      ),
      entry(
        'widget',
        'Floating widget',
        <WidgetsRounded />,
        'green',
        'Network widget and its icon',
      ),
      entry(
        'hotkeys',
        'Hotkeys',
        <KeyboardRounded />,
        'neutral',
        'Global shortcuts for proxy and mode',
      ),
      entry(
        'logs',
        'Logs & records',
        <ReceiptLongRounded />,
        'orange',
        'App logs, core logs, traffic records',
      ),
      entry(
        'ip',
        'Public IP check',
        <PublicRounded />,
        'blue',
        'STUN servers and query services',
      ),
    ],
  },
] as const

export const MORE_GROUPS = [
  {
    label: 'Proxy',
    entries: [
      entry(
        'profiles',
        'Profiles',
        <GridViewOutlineRounded />,
        'blue',
        'Subscriptions, local configs and scripts',
      ),
      entry(
        'providers',
        'Providers',
        <Apps />,
        'purple',
        'Proxy and rule provider updates',
      ),
      entry(
        'rules',
        'Rules',
        <DesignServicesRounded />,
        'orange',
        'Routing rules in effect',
      ),
    ],
  },
  {
    label: 'Monitor',
    entries: [
      entry(
        'topology',
        'Traffic',
        <SchemaRounded />,
        'cyan',
        'Connection topology and traffic flow',
      ),
      entry('logs', 'Logs', <TerminalRounded />, 'green', 'Core runtime logs'),
    ],
  },
] as const

export const PROXY_GROUPS = [
  {
    ...entry('Proxies', 'Proxies', <TouchAppRounded />, 'blue', 'Selector'),
    node: 'Hong Kong 03',
  },
  {
    ...entry('Auto', 'Auto', <SpeedRounded />, 'green', 'URLTest'),
    node: 'Japan 01',
  },
  {
    ...entry('Streaming', 'Streaming', <TouchAppRounded />, 'blue', 'Selector'),
    node: 'Singapore 02',
  },
  {
    ...entry('AI', 'AI', <ShieldRounded />, 'orange', 'Fallback'),
    node: 'US 04',
  },
  {
    ...entry('Telegram', 'Telegram', <TouchAppRounded />, 'blue', 'Selector'),
    node: 'Singapore 01',
  },
  {
    ...entry('Balance', 'Balance', <BalanceRounded />, 'purple', 'LoadBalance'),
    node: 'Japan 02',
  },
  {
    ...entry('Final', 'Final', <TouchAppRounded />, 'blue', 'Selector'),
    node: 'Hong Kong 03',
  },
] as const

export const PROXY_NODES = (
  [
    ['Hong Kong 01', 46],
    ['Hong Kong 02', 51],
    ['Hong Kong 03', 42],
    ['Hong Kong 04', 58],
    ['Japan 01', 38],
    ['Japan 02', 45],
    ['Japan 03', 63],
    ['Singapore 01', 66],
    ['Singapore 02', 71],
    ['Singapore 03', 84],
    ['Taiwan 01', 55],
    ['Taiwan 02', 61],
    ['US 01', 172],
    ['US 02', 181],
    ['US 03', 159],
    ['US 04', 168],
    ['Germany 01', 214],
    ['UK 01', 226],
  ] as const
).map(([name, delay], index) => ({
  name,
  delay,
  type: index % 3 ? 'Hysteria2' : 'Trojan',
}))

export interface SampleConnection {
  id: string
  host: string
  outbound: string
  node: string
  process: string
  rate: string
  total: string
  closed?: boolean
}

const connection = (
  host: string,
  outbound: string,
  node: string,
  process: string,
  rate: string,
  total: string,
  closed?: boolean,
): SampleConnection => ({
  id: host,
  host,
  outbound,
  node,
  process,
  rate,
  total,
  closed,
})

export const CONNECTIONS: readonly SampleConnection[] = [
  connection(
    'github.com',
    'Proxies',
    'Hong Kong 03',
    'firefox',
    '2.4 MB/s',
    '86 MB',
  ),
  connection(
    'api.github.com',
    'Proxies',
    'Hong Kong 03',
    'git',
    '18 KB/s',
    '1.2 MB',
  ),
  connection(
    'registry.npmjs.org',
    'Auto',
    'Japan 01',
    'node',
    '640 KB/s',
    '34 MB',
  ),
  connection(
    'www.youtube.com',
    'Streaming',
    'Singapore 02',
    'firefox',
    '5.1 MB/s',
    '412 MB',
  ),
  connection(
    'web.telegram.org',
    'Telegram',
    'Singapore 01',
    'firefox',
    '3 KB/s',
    '8.6 MB',
  ),
  connection('crates.io', 'Auto', 'Japan 01', 'cargo', '0 B/s', '720 KB'),
  connection(
    'mirrors.example.cn',
    'DIRECT',
    'DIRECT',
    'pacman',
    '11 MB/s',
    '1.3 GB',
  ),
  connection(
    'fonts.gstatic.com',
    'Proxies',
    'Hong Kong 03',
    'firefox',
    '0 B/s',
    '240 KB',
    true,
  ),
  connection(
    'ocsp.example.org',
    'DIRECT',
    'DIRECT',
    'firefox',
    '0 B/s',
    '6 KB',
    true,
  ),
]
