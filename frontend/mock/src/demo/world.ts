import type { MockRandom } from '../random'

/** Everything the demo backend owns; handlers read and change it. */
export interface DemoWorld {
  createdAt: number
}

export function createDefaultWorld(
  _random: MockRandom,
  now: number,
): DemoWorld {
  return { createdAt: now }
}
