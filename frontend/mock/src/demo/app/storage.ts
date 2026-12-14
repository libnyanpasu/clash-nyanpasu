import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

/**
 * Mirrors the backend's store: every commit takes the next revision and is
 * published as the stored bytes, which are the JSON encoding of the value's
 * JSON text, under the `web:` key.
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
}
