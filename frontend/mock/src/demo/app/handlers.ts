import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { metaHandlers } from './meta'
import { nativeHandlers } from './native'
import { remoteHandlers } from './remote'
import { settingsHandlers } from './settings'
import { storageHandlers } from './storage'
import { systemHandlers } from './system'

export const appHandlers: MockHandlers<DemoWorld> = {
  ...metaHandlers,
  ...storageHandlers,
  ...settingsHandlers,
  ...systemHandlers,
  ...remoteHandlers,
  ...nativeHandlers,
}
