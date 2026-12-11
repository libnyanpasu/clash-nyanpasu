/**
 * Canonical OpenWrt / ImmortalWrt prebuilt musl and multi-subarch SDK matrix (M5).
 */

export type MuslArch = 'x86_64' | 'aarch64'

export type OpenWrtReleaseLine = '24.10' | '25.12'

export type OpenWrtPackageFormat = 'ipk' | 'apk'

export interface MuslBinaryTarget {
  arch: MuslArch
  rustTarget: string
  /** Extra rustflags guaranteeing zero hardware AES instructions on routers without AES-NI / ARMv8 Crypto. */
  rustflags: string
  binaries: readonly {
    packageName: string
    binName: string
    noDefaultFeatures?: boolean
  }[]
}

export interface OpenWrtSdkTarget {
  release: OpenWrtReleaseLine
  packageFormat: OpenWrtPackageFormat
  /** OpenWrt package architecture tag (`PKGARCH` / feed directory). */
  subarch:
    'x86_64' | 'aarch64_generic' | 'aarch64_cortex-a53' | 'aarch64_cortex-a72'
  /** Matching prebuilt musl binary architecture. */
  muslArch: MuslArch
  /** OpenWrt SDK target/subtarget path used to fetch the official SDK archive. */
  sdkTarget: string
  sdkSubtarget: string
}

export const OPENWRT_PACKAGES = [
  'nyanpasu',
  'nyanpasu-webui',
  'luci-app-nyanpasu',
  'nyanpasu-tproxy',
] as const

export type OpenWrtPackageName = (typeof OPENWRT_PACKAGES)[number]

export const OPENWRT_BINARIES: MuslBinaryTarget['binaries'] = [
  { packageName: 'nyanpasu-server', binName: 'nyanpasu-server' },
  {
    packageName: 'nyanpasu-cli',
    binName: 'nyanpasu-cli',
    noDefaultFeatures: true,
  },
  { packageName: 'nyanpasu-openwrt', binName: 'nyanpasu-rpcd' },
  { packageName: 'nyanpasu-openwrt', binName: 'nyanpasu-netd' },
]

export const MUSL_BINARY_TARGETS: Record<MuslArch, MuslBinaryTarget> = {
  x86_64: {
    arch: 'x86_64',
    rustTarget: 'x86_64-unknown-linux-musl',
    rustflags: '-C target-feature=-aes,-vaes -C link-arg=-s',
    binaries: OPENWRT_BINARIES,
  },
  aarch64: {
    arch: 'aarch64',
    rustTarget: 'aarch64-unknown-linux-musl',
    rustflags: '-C target-feature=-aes -C link-arg=-s',
    binaries: OPENWRT_BINARIES,
  },
}

const SUBARCH_SPECS: readonly Omit<
  OpenWrtSdkTarget,
  'release' | 'packageFormat'
>[] = [
  {
    subarch: 'x86_64',
    muslArch: 'x86_64',
    sdkTarget: 'x86',
    sdkSubtarget: '64',
  },
  {
    subarch: 'aarch64_generic',
    muslArch: 'aarch64',
    sdkTarget: 'armsr',
    sdkSubtarget: 'armv8',
  },
  {
    subarch: 'aarch64_cortex-a53',
    muslArch: 'aarch64',
    sdkTarget: 'mediatek',
    sdkSubtarget: 'filogic',
  },
  {
    subarch: 'aarch64_cortex-a72',
    muslArch: 'aarch64',
    sdkTarget: 'bcm27xx',
    sdkSubtarget: 'bcm2711',
  },
]

export const OPENWRT_SDK_MATRIX: readonly OpenWrtSdkTarget[] = [
  ...SUBARCH_SPECS.map((spec): OpenWrtSdkTarget => ({
    release: '24.10',
    packageFormat: 'ipk',
    ...spec,
  })),
  ...SUBARCH_SPECS.map((spec): OpenWrtSdkTarget => ({
    release: '25.12',
    packageFormat: 'apk',
    ...spec,
  })),
]

/**
 * Normalizes a release tag or version string into a strict OpenWrt 25.12 `apk`-compatible
 * semantic version (`MAJOR.MINOR.PATCH` with optional `-rN` / `_preN` numeric suffix; never bare git hashes).
 */
export function normalizeOpenWrtVersion(raw: string): string {
  const trimmed = raw.trim().replace(/^v/, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.?(\d+))?$/.exec(
    trimmed,
  )
  if (!match) {
    throw new Error(
      `Invalid OpenWrt package version "${raw}": expected SemVer X.Y.Z (optional -alpha.N/-beta.N/-rc.N), never a bare git hash`,
    )
  }
  const [, major, minor, patch, preKind, preNum] = match
  if (preKind && preNum) {
    return `${major}.${minor}.${patch}_${preKind}${preNum}`
  }
  return `${major}.${minor}.${patch}`
}
