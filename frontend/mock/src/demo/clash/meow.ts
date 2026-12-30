import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

const isMeowCore = ({ app }: DemoWorld) =>
  app.config.core === 'meow' || app.config.core === 'meow-alpha'

export const meowHandlers: MockHandlers<DemoWorld> = {
  queryMeowLogbook: ({ world }) =>
    isMeowCore(world) ? { enabled: true, entries: [], more: false } : null,
  getMeowStatistics: ({ world }) =>
    isMeowCore(world)
      ? {
          uploadTotal: 14_200_000,
          downloadTotal: 198_400_000,
          proxies: {
            'Tokyo 01': { upload: 9_800_000, download: 142_000_000 },
            DIRECT: { upload: 4_400_000, download: 56_400_000 },
          },
        }
      : null,
  queryMeowTrafficLedger: ({ world }) =>
    isMeowCore(world)
      ? {
          enabled: true,
          upload: 14_200_000,
          download: 198_400_000,
          requests: 412,
          rows: [
            {
              name: 'api.example.com',
              upload: 9_800_000,
              download: 142_000_000,
              requests: 298,
              via_upload: 9_800_000,
              via_download: 142_000_000,
            },
          ],
        }
      : null,
}
