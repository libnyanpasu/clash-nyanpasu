import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { activityHandlers } from './activity'
import { metaHandlers } from './meta'
import { nativeHandlers } from './native'
import { remoteHandlers } from './remote'
import { settingsHandlers } from './settings'
import { storageHandlers } from './storage'
import { systemHandlers } from './system'
import { themeHandlers } from './theme'

export const appHandlers: MockHandlers<DemoWorld> = {
  ...metaHandlers,
  ...themeHandlers,
  ...activityHandlers,
  ...storageHandlers,
  ...settingsHandlers,
  ...systemHandlers,
  ...remoteHandlers,
  ...nativeHandlers,
}
