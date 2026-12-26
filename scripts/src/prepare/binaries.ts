import { readFile } from 'node:fs/promises'
import * as path from 'node:path'
import type { DebugLog } from './download.ts'
import type { BinInfo } from './types.ts'

export async function getNyanpasuServiceInfo(
  workspaceRoot: string,
  sidecarHost: string,
  debugLog?: DebugLog,
): Promise<BinInfo> {
  const manifestPath = path.join(
    workspaceRoot,
    'backend/nyanpasu-runtime/nyanpasu_service/Cargo.toml',
  )
  const manifest = await readFile(manifestPath, 'utf8')
  const match = manifest.match(/^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms)
  if (!match) {
    throw new Error(
      `failed to parse nyanpasu-service version from ${manifestPath}`,
    )
  }
  const version = `v${match[1]}`
  debugLog?.(`nyanpasu-service version: ${version}`)
  const serviceRepo = 'libnyanpasu/nyanpasu-runtime'
  const isWin = sidecarHost.includes('windows')
  const urlExt = isWin ? 'zip' : 'tar.gz'
  const name = 'nyanpasu-service'
  return {
    name,
    version,
    targetFile: `${name}-${sidecarHost}${isWin ? '.exe' : ''}`,
    exeFile: `${name}${isWin ? '.exe' : ''}`,
    tmpFile: `${name}-${version}-${sidecarHost}.${urlExt}`,
    downloadURL: `https://github.com/${serviceRepo}/releases/download/${version}/${name}-${sidecarHost}.${urlExt}`,
  }
}
