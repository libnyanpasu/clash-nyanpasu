import { RpcFailure } from '@nyanpasu/rpc'
import type {
  ProfileDocument_Serialize,
  ProfileId,
  ProfileItem_Serialize,
  ProfileListingItem_Serialize,
  ProfilesListing_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { RULES } from './catalog'
import { committed } from './outcome'
import type { ProfileState } from './state'

const subscriptionUrl = (uid: ProfileId) =>
  `https://sub.example.com/api/v1/subscribe/${uid}?token=demo`

const subscription = ({ spec }: ProfileState) =>
  spec.quota && {
    upload: Math.round(spec.quota.upload),
    download: Math.round(spec.quota.download),
    total: Math.round(spec.quota.total),
    expire: spec.quota.expire,
  }

const listingItem = (profile: ProfileState): ProfileListingItem_Serialize => {
  const { spec, updatedAt } = profile
  const common = {
    uid: spec.uid,
    name: spec.name,
    custom_name: true,
    has_desc: false,
  }
  if (spec.source === 'local') {
    return {
      ...common,
      type: 'config',
      config: {
        type: 'file',
        source: { type: 'local', binding: { type: 'managed' } },
        transforms: [],
      },
    }
  }
  return {
    ...common,
    type: 'config',
    config: {
      type: 'file',
      source: {
        type: 'remote',
        updated_at: updatedAt ?? undefined,
        option: {
          has_user_agent: false,
          with_proxy: false,
          self_proxy: false,
          update_interval_minutes: spec.updateInterval ?? 1440,
        },
        subscription: subscription(profile),
      },
      transforms: [],
    },
  }
}

const documentItem = (profile: ProfileState): ProfileItem_Serialize => {
  const { spec, updatedAt } = profile
  const common = { uid: spec.uid, name: spec.name, custom_name: true }
  const file = `${spec.uid}.yaml`
  return {
    ...common,
    type: 'config',
    config: {
      type: 'file',
      source:
        spec.source === 'local'
          ? { type: 'local', binding: { type: 'managed', file } }
          : {
              type: 'remote',
              file,
              updated_at: updatedAt ?? undefined,
              url: subscriptionUrl(spec.uid),
              option: {
                with_proxy: false,
                self_proxy: false,
                update_interval_minutes: spec.updateInterval ?? 1440,
              },
              subscription: subscription(profile),
            },
      transforms: [],
    },
  }
}

const VALID_FIELDS = ['proxies', 'proxy-groups', 'rules', 'rule-providers']

export const profileHandlers: MockHandlers<DemoWorld> = {
  getProfilesListing: ({ world }): ProfilesListing_Serialize => ({
    current: world.clash.currentUid,
    global_transforms: [],
    folders: [],
    proxy_group_layouts: {},
    items: world.clash.profiles.map(listingItem),
  }),
  getProfiles: ({ world }): ProfileDocument_Serialize => ({
    current: world.clash.currentUid,
    global_transforms: [],
    valid: VALID_FIELDS,
    folders: [],
    proxy_group_layouts: {},
    items: world.clash.profiles.map(documentItem),
  }),
  activateProfile: ({ world, events }, uid) => {
    if (uid && !world.clash.profiles.some(({ spec }) => spec.uid === uid)) {
      throw new RpcFailure('activate_profile', {
        kind: 'unsupported',
        message: `unknown profile ${uid}`,
      })
    }
    world.clash.currentUid = uid
    // The runtime is rebuilt and bound, so the core's own state changes too.
    events.stateChangedEvent.emit({ kind: 'profiles', files: [] })
    events.stateChangedEvent.emit({ kind: 'clash_config' })
    events.stateChangedEvent.emit({ kind: 'proxies' })
    return committed(null)
  },
  updateProfile: ({ world, events, now }, uid) => {
    const profile = world.clash.profiles.find(({ spec }) => spec.uid === uid)
    if (profile?.spec.source === 'remote') {
      profile.updatedAt = Math.floor(now() / 1000)
    }
    events.stateChangedEvent.emit({ kind: 'profiles', files: [uid] })
    return committed(null)
  },
  getProfileSyncStatus: ({ world, now }, uid) => ({
    scheduled: world.clash.profiles.some(
      ({ spec }) => spec.uid === uid && spec.source === 'remote',
    ),
    next_run_at: new Date(now() + 6 * 60 * 60 * 1000).toISOString(),
    active: [],
    journal_degraded: false,
    registration_error: null,
    history_limit: 50,
  }),
  readProfileFile: ({ world }, uid) => {
    const profile = world.clash.profiles.find(({ spec }) => spec.uid === uid)
    if (!profile) return ''
    const { nodes, groups } = profile.spec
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
  },
}
