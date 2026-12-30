import type {
  CoreLogRow_Serialize,
  DelayHistory,
  Mode,
  ProfileId,
} from '@nyanpasu/rpc/types'
import type { MockRandom } from '../../random'
import type { DemoScenario } from '../scenario'
import {
  LOG_LINES,
  PROFILE_SPECS,
  RULES,
  type GroupSpec,
  type ProfileSpec,
} from './catalog'
import { createWs, type WsState } from './ws'

export type CoreRunState = 'running' | 'stopped' | 'failed'

export interface GroupState extends GroupSpec {
  /** The member a user pinned in a URLTest or Fallback group. */
  fixed: string | null
}

export interface ProfileState {
  spec: ProfileSpec
  /** Unix seconds of the last download; local files have none. */
  updatedAt: number | null
  groups: GroupState[]
  /** Optional edited YAML text saved through the profile editor. */
  fileContent?: string
}

export const CORE_VERSION = 'v1.19.15'
export const CORE_PID = 41873
export const CORE_LOG_SOURCE = {
  capture: 'stdout',
  instance_id: 'demo-core-1',
  core_kind: 'mihomo',
}

/** Profiles, the running core, proxies, rules, providers and live streams. */
export interface ClashState {
  core: { run: CoreRunState; since: number }
  mode: Mode
  currentUid: ProfileId | null
  profiles: ProfileState[]
  /** Delay samples of each node, oldest first. */
  delays: Record<string, DelayHistory[]>
  /** Unix milliseconds each provider was last updated. */
  providerUpdatedAt: Record<string, number>
  logs: {
    generation: string
    /** The sequence the next line gets. */
    next: number
    rows: CoreLogRow_Serialize[]
    version: number
  }
  ws: WsState
}

const MAX_LOG_ROWS = 1000
const DAY = 24 * 60 * 60 * 1000

export function renderProfileYaml(spec: ProfileSpec): string {
  const { nodes, groups } = spec
  return [
    'proxies:',
    ...nodes.map(
      ({ name, type }) =>
        `  - { name: ${name}, type: ${type.toLowerCase()}, server: ${name.toLowerCase().replaceAll(' ', '-')}.example.com, port: 443 }`,
    ),
    'proxy-groups:',
    ...groups.map(
      ({ name, type, all }) =>
        `  - { name: ${name}, type: ${type.toLowerCase()}, proxies: [${all.join(', ')}] }`,
    ),
    'rules:',
    ...RULES.map(
      ({ type, payload, proxy }) =>
        `  - ${[type, payload, proxy].filter(Boolean).join(',')}`,
    ),
    '',
  ].join('\n')
}

export function createClashState(
  random: MockRandom,
  now: number,
  scenario: DemoScenario,
): ClashState {
  const empty = scenario === 'empty'
  const profiles: ProfileState[] = empty
    ? []
    : PROFILE_SPECS.map((spec, index) => ({
        spec,
        updatedAt:
          spec.source === 'remote'
            ? Math.floor((now - (index + 1) * 0.4 * DAY) / 1000)
            : null,
        groups: spec.groups.map((group) => ({ ...group, fixed: null })),
      }))

  const delays: Record<string, DelayHistory[]> = {}
  for (const { spec } of profiles) {
    for (const { name } of spec.nodes) {
      const base = random.int(28, 260)
      delays[name] = Array.from({ length: 3 }, (_, index) => ({
        time: new Date(now - (3 - index) * 60_000).toISOString(),
        delay: random.next() < 0.06 ? 0 : base + random.int(-12, 30),
      }))
    }
  }

  const state: ClashState = {
    core: {
      run: empty ? 'stopped' : 'running',
      since: empty || scenario === 'error' ? now : now - 2 * 60 * 60 * 1000,
    },
    mode: 'rule',
    currentUid: profiles[0]?.spec.uid ?? null,
    profiles,
    delays,
    providerUpdatedAt: {
      ads: now - 3 * 60 * 60 * 1000,
      streaming: now - 26 * 60 * 60 * 1000,
      'direct-cn': now - 5 * DAY,
      lan: now - 12 * DAY,
    },
    logs: { generation: 'demo-log-1', next: 1, rows: [], version: 1 },
    ws: createWs(random, now),
  }
  if (scenario === 'error') state.core.run = 'failed'
  if (state.core.run === 'running') seedLogs(state, random, now)
  return state
}

function seedLogs(state: ClashState, random: MockRandom, now: number) {
  for (let index = 0; index < 160; index++) {
    appendLog(state, random, now - (160 - index) * 2500)
  }
}

/** Appends one line to the core log and returns it. */
export function appendLog(
  { logs }: ClashState,
  random: MockRandom,
  time: number,
): CoreLogRow_Serialize {
  const [level, payload] = random.pick(LOG_LINES)
  const row: CoreLogRow_Serialize = {
    id: { generation: logs.generation, sequence: logs.next++ },
    record: {
      source: CORE_LOG_SOURCE,
      received_at: time,
      time: new Date(time).toISOString(),
      type: level,
      payload,
    },
    truncated: false,
  }
  logs.rows.push(row)
  if (logs.rows.length > MAX_LOG_ROWS) logs.rows.shift()
  logs.version += 1
  return row
}

export const currentProfile = (state: ClashState): ProfileState | undefined =>
  state.profiles.find(({ spec }) => spec.uid === state.currentUid)
