import { parseArgs } from 'node:util'
import { consola } from '../../shared/logger.ts'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'
import { staleTrayIcons, trayIconDirs, writeTrayIcons } from './tray-icons.ts'

async function main(): Promise<number> {
  const {
    values: { check },
  } = parseArgs({
    options: { check: { type: 'boolean' } },
    strict: true,
  })

  const dirs = trayIconDirs(WORKSPACE_ROOT)

  if (check) {
    const stale = await staleTrayIcons(dirs)
    if (stale.length > 0) {
      consola.error(
        `tray icons differ from their logos: ${stale.join(', ')}; run \`pnpm run generate:tray-icons\``,
      )
      return 1
    }
    consola.success('tray icons match their logos')
    return 0
  }

  const written = await writeTrayIcons(dirs)
  consola.success(`tray icons generated: ${written.join(', ')}`)
  return 0
}

if (import.meta.main) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      consola.error(error)
      process.exit(1)
    })
}
