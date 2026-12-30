import type { StorageUsage_Serialize } from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { DEMO_APP_VERSION } from './state'

const CONFIG_DIR = '/home/demo/.config/clash-nyanpasu'
const DATA_DIR = '/home/demo/.local/share/clash-nyanpasu'

function sampleUsage(world: DemoWorld): StorageUsage_Serialize {
  const backupBytes = world.app.backups.reduce((sum, b) => sum + b.bytes, 0)
  const categories: StorageUsage_Serialize['categories'] = [
    { category: 'config', bytes: 96 * 1024, files: 8 },
    { category: 'binary', bytes: 68 * 1024 * 1024, files: 5 },
    { category: 'state', bytes: 14 * 1024 * 1024, files: 3 },
    {
      category: 'backups',
      bytes: backupBytes,
      files: world.app.backups.length * 4,
    },
    { category: 'logs', bytes: 3 * 1024 * 1024, files: 6 },
    { category: 'other', bytes: 512 * 1024, files: 11 },
  ]
  const configBytes = categories[0].bytes + backupBytes
  const dataBytes = categories
    .slice(1)
    .filter((c) => c.category !== 'backups')
    .reduce((sum, c) => sum + c.bytes, 0)
  return {
    roots: [
      {
        root: 'config',
        status: 'measured',
        bytes: configBytes,
        files: 8 + world.app.backups.length * 4,
        unreadable: 0,
        first_unreadable: null,
      },
      {
        root: 'data',
        status: 'measured',
        bytes: dataBytes,
        files: 25,
        unreadable: 0,
        first_unreadable: null,
      },
    ],
    categories,
    done: true,
  }
}

/**
 * Mirrors the backend's KV store and storage/backup inspection endpoints.
 */
export const storageHandlers: MockHandlers<DemoWorld> = {
  getStorageItem: ({ world }, key) => ({
    value: world.app.storage[key] ?? null,
    revision: world.app.storageRevision,
  }),
  setStorageItem: ({ world, events }, key, value) => {
    world.app.storage[key] = value
    const revision = ++world.app.storageRevision
    events.storageValueChangedEvent.emit({
      key: `web:${key}`,
      value: JSON.stringify(value),
      revision,
    })
    return revision
  },
  removeStorageItem: ({ world, events }, key) => {
    delete world.app.storage[key]
    const revision = ++world.app.storageRevision
    events.storageValueChangedEvent.emit({
      key: `web:${key}`,
      value: null,
      revision,
    })
    return revision
  },
  getAllStorageItems: ({ world }) =>
    Object.entries(world.app.storage).map(([key, value]) => ({
      key,
      value: JSON.stringify(value),
    })),
  clearStorage: ({ world, events }) => {
    for (const key of Object.keys(world.app.storage)) {
      delete world.app.storage[key]
      const revision = ++world.app.storageRevision
      events.storageValueChangedEvent.emit({
        key: `web:${key}`,
        value: null,
        revision,
      })
    }
    return null
  },

  getStorageLocations: () => ({
    config: CONFIG_DIR,
    data: DATA_DIR,
    logs: `${DATA_DIR}/logs`,
    backups: `${CONFIG_DIR}/backups`,
    install: '/usr/bin',
  }),
  measureStorageUsage: ({ world }) => sampleUsage(world),
  getStorageRelocation: () => ({
    config: {
      path: CONFIG_DIR,
      source: { kind: 'default' },
      default: CONFIG_DIR,
      changeable: true,
      shadowed: [],
    },
    data: {
      path: DATA_DIR,
      source: { kind: 'default' },
      default: DATA_DIR,
      changeable: true,
      shadowed: [],
    },
    scheduled: false,
    last_failure: null,
    leftovers: [],
  }),
  listConfigBackups: ({ world }) => world.app.backups,
  createConfigBackup: ({ world, now }) => {
    const stamp = new Date(now())
      .toISOString()
      .replace(/[-:T]/g, '')
      .slice(0, 14)
    const name = `backup-${stamp}`
    world.app.backups.unshift({
      name,
      origin: { type: 'manual' },
      created_at_ms: now(),
      app_version: DEMO_APP_VERSION,
      bytes: 188_416,
      pruned_next: false,
    })
    return { name, path: `${CONFIG_DIR}/backups/${name}` }
  },
  deleteConfigBackup: ({ world }, name) => {
    world.app.backups = world.app.backups.filter((entry) => entry.name !== name)
    return null
  },
}
