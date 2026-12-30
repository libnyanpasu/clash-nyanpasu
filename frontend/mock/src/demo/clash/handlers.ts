import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { coreHandlers } from './core'
import { logHandlers } from './logs'
import { meowHandlers } from './meow'
import { profileHandlers } from './profiles'
import { proxyHandlers } from './proxies'
import { ruleHandlers } from './rules'
import { trafficHandlers } from './traffic'
import { wsHandlers } from './ws'

export const clashHandlers: MockHandlers<DemoWorld> = {
  ...coreHandlers,
  ...profileHandlers,
  ...proxyHandlers,
  ...ruleHandlers,
  ...logHandlers,
  ...trafficHandlers,
  ...wsHandlers,
  ...meowHandlers,
}
