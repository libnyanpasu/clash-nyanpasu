import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import * as path from 'node:path'
import AdmZip from 'adm-zip'
import { runCommand } from '../shared/command.ts'
import type { DownloadProgress, DownloadResult } from './types.ts'

export type DebugLog = (message: string) => void

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function downloadFile(
  url: string,
  filePath: string,
  onProgress?: (progress: DownloadProgress) => void,
  debugLog: DebugLog = () => {},
): Promise<DownloadResult> {
  debugLog(`downloading "${url.split('/').at(-1)}"`)

  const response = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(10 * 60 * 1000),
    headers: {
      'Content-Type': 'application/octet-stream',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
    },
  })

  if (!response.ok) {
    const statusText = response.statusText ? `${response.statusText} ` : ''
    throw new Error(
      `download failed: ${statusText}(${response.status}) — ${url}`,
    )
  }

  const totalHeader = response.headers.get('content-length')
  const total = totalHeader ? Number.parseInt(totalHeader, 10) : undefined
  const startedAt = performance.now()
  let downloaded = 0

  const file = await open(filePath, 'w')

  try {
    if (!response.body) throw new Error('download failed: empty response body')

    const reader = response.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      await file.write(value)
      downloaded += value.byteLength
      const elapsedSeconds = Math.max(
        (performance.now() - startedAt) / 1000,
        0.001,
      )
      onProgress?.({
        downloaded,
        total,
        speed: downloaded / elapsedSeconds,
      })
    }
  } finally {
    await file.close()
  }

  const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.001)
  return { size: downloaded, speed: downloaded / elapsedSeconds }
}

export async function extractZip(
  zipPath: string,
  destDir: string,
  name: string,
  debugLog: DebugLog = () => {},
): Promise<string> {
  const zip = new AdmZip(zipPath)
  let entryName: string | undefined

  for (const entry of zip.getEntries()) {
    debugLog(`"${name}" entry name ${entry.entryName}`)
    if (path.basename(entry.entryName) === `${name}.exe`) {
      entryName = entry.entryName
    }
  }

  zip.extractAllTo(destDir, true)
  if (!entryName) throw new Error('cannot find exe file in zip')
  return path.join(destDir, entryName)
}

export async function extractTarGz(
  tarPath: string,
  destDir: string,
): Promise<void> {
  const { code, stderr } = await runCommand('tar', {
    args: ['-xzf', tarPath, '-C', destDir],
    stdout: 'piped',
    stderr: 'piped',
  })
  if (code !== 0) {
    throw new Error(`tar extraction failed: ${stderr.toString('utf8')}`)
  }
}
