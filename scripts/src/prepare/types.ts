export type SupportedArch =
  | 'windows-x86_64'
  | 'windows-arm64'
  | 'linux-aarch64'
  | 'linux-amd64'
  | 'darwin-arm64'
  | 'darwin-x64'

export interface BinInfo {
  name: string
  version: string
  targetFile: string
  exeFile: string
  tmpFile: string
  downloadURL: string
}

export interface ResolveInfo {
  file: string
  version?: string
  size?: number
  speed?: number
  cached: boolean
}

export interface TaskDetail {
  version?: string
  size?: string
  speed?: string
  cached?: boolean
  file?: string
  note?: string
}

export interface DownloadProgress {
  downloaded: number
  total?: number
  speed?: number
  version?: string
}

export interface DownloadResult {
  size: number
  speed?: number
}

export interface ResolveOptions {
  force?: boolean
  onProgress?: (progress: DownloadProgress) => void
}
