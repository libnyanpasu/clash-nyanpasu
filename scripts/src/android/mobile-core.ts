/**
 * Places the executables the Android app carries in its native libraries: mihomo as the service
 * runs it, mihomo as the app runs it behind `VpnService`, and nyanpasu-service for root mode.
 * Android runs a packaged executable only from there, and only extracts files named `lib*.so`.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { downloadFile } from '../prepare/download.ts'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  DEFAULT_BIN_DIR,
  fetchCore,
  readService,
  verifyAndroidElf,
} from './package-module.ts'

const JNI_LIBS_DIR = 'backend/mobile/gen/android/app/src/main/jniLibs/arm64-v8a'

export interface MobileCoreOptions {
  workspaceRoot: string
  binDir: string
  download?: typeof downloadFile
}

export async function placeMobileCore({
  workspaceRoot,
  binDir,
  download = downloadFile,
}: MobileCoreOptions): Promise<string[]> {
  const core = await fetchCore(workspaceRoot, download)
  // The android build reads /data/system/packages.xml before it opens any TUN device, which an
  // app may not do. The linux build does not.
  const vpnCore = await fetchCore(workspaceRoot, download, 'linux-arm64')
  // Third-party release assets, which may be statically linked.
  verifyAndroidElf(core, 'mihomo', { allowStatic: true })
  verifyAndroidElf(vpnCore, 'mihomo for VPN mode', { allowStatic: true })
  const payloads = {
    'libmihomo.so': core,
    'libmihomo_vpn.so': vpnCore,
    'libnyanpasu_service.so': await readService(binDir),
  }

  const directory = path.join(workspaceRoot, JNI_LIBS_DIR)
  await mkdir(directory, { recursive: true })
  return Promise.all(
    Object.entries(payloads).map(async ([name, data]) => {
      const file = path.join(directory, name)
      await writeFile(file, data, { mode: 0o755 })
      return file
    }),
  )
}

export const mobileCoreCommand = defineCommand({
  name: 'pnpm run ops release android-mobile-core',
  summary: 'Place mihomo and nyanpasu-service in the Android app',
  options: {
    'bin-dir': {
      type: 'string',
      default: DEFAULT_BIN_DIR,
      placeholder: 'dir',
      description: 'Directory holding nyanpasu-service',
    },
  },
  async run({ options, stdout }) {
    const files = await placeMobileCore({
      workspaceRoot: WORKSPACE_ROOT,
      binDir: path.resolve(options['bin-dir']),
    })
    for (const file of files) stdout(`Wrote ${file}`)
  },
})

if (import.meta.main) {
  await runCliCommand(mobileCoreCommand)
}
