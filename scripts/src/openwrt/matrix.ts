/**
 * Canonical OpenWrt / ImmortalWrt prebuilt musl and multi-subarch SDK matrix (M5).
 */

export type MuslArch = 'x86_64' | 'aarch64'

export type OpenWrtReleaseLine = '24.10' | '25.12' | '26'

export type OpenWrtPackageFormat = 'ipk' | 'apk'

export type OpenWrtSdkChannel = 'release' | 'snapshot'

export type OpenWrtSubarch =
  'x86_64' | 'aarch64_generic' | 'aarch64_cortex-a53' | 'aarch64_cortex-a72'

export interface MuslBinaryTarget {
  arch: MuslArch
  rustTarget: string
  /** Extra rustflags guaranteeing zero hardware AES instructions on routers without AES-NI / ARMv8 Crypto. */
  rustflags: string
  binaries: readonly {
    packageName: string
    binName: string
    noDefaultFeatures?: boolean
    /**
     * Links aws-lc (through rustls), whose assembly contains AES instructions behind a
     * runtime CPUID check. `-aes` in the rustflags still keeps them out of Rust code, so
     * the instruction scan skips these binaries instead of rejecting them.
     */
    linksRuntimeDispatchedAes?: boolean
  }[]
}

interface OpenWrtSdkTargetBase {
  release: OpenWrtReleaseLine
  packageFormat: OpenWrtPackageFormat
  /** OpenWrt package architecture tag (`PKGARCH` / feed directory). */
  subarch: OpenWrtSubarch
  /** Matching prebuilt musl binary architecture. */
  muslArch: MuslArch
  /** OpenWrt SDK target/subtarget path used to fetch the official SDK archive. */
  sdkTarget: string
  sdkSubtarget: string
}

export type OpenWrtSdkTarget = OpenWrtSdkTargetBase &
  (
    | {
        sdkChannel: 'release'
        /** Fixed, checksum-pinned release SDK archive. */
        sdkUrl: string
        sdkSha256: string
        /** Checksum-verified Tier-2 mirror URLs tried if the primary host fails. */
        sdkMirrorUrls?: readonly string[]
      }
    | {
        sdkChannel: 'snapshot'
        /** Base path whose `sha256sums` names the versionless snapshot SDK archive. */
        sdkSnapshotBaseUrl: string
      }
  )

export interface OpenWrtSdkResolution {
  url: string
  sha256: string
}

export const OPENWRT_PACKAGES = [
  'nyanpasu',
  'nyanpasu-webui',
  'luci-app-nyanpasu',
  'nyanpasu-tproxy',
] as const

export type OpenWrtPackageName = (typeof OPENWRT_PACKAGES)[number]

/**
 * `.config` lines appended before `make defconfig`.
 *
 * Snapshot SDKs sign every `.apk` with a key that only the full `package//compile` step
 * generates, which `NO_DEPS=1` skips, so building a package fails on the missing
 * `private-key.pem`. The packages are installed with `--allow-untrusted` either way, so an
 * ephemeral per-build signature adds nothing and signing is turned off for `apk` SDKs.
 */
export function openWrtSdkConfigOverrides(
  format: OpenWrtPackageFormat,
): readonly string[] {
  return format === 'apk' ? ['# CONFIG_SIGN_EACH_PACKAGE is not set'] : []
}

/**
 * `make` argument lists that build one staged package in the SDK, in order.
 *
 * Every package only repackages prebuilt binaries, WebUI assets or architecture-independent
 * LuCI sources, so `NO_DEPS=1` skips compiling its runtime dependencies from source. Those
 * dependencies stay in the package metadata. Without it the SDK builds `luci-base`'s
 * dependency chain, which fails in `lucihttp` because the `lua` headers come from the
 * `packages` feed that the SDK setup does not update.
 *
 * `luci.mk` still needs the host `po2lmo` tool from `luci-base` to compile translations;
 * `NO_DEPS=1` also drops that build dependency, so it is built explicitly beforehand.
 */
export function openWrtCompileMakeArgs(
  pkg: OpenWrtPackageName,
): readonly (readonly string[])[] {
  const compile = [`package/nyanpasu-feed/${pkg}/compile`, 'NO_DEPS=1', 'V=s']
  if (pkg === 'luci-app-nyanpasu') {
    return [['package/feeds/luci/luci-base/host/compile', 'V=s'], compile]
  }
  return [compile]
}

export const OPENWRT_BINARIES: MuslBinaryTarget['binaries'] = [
  {
    packageName: 'nyanpasu-server',
    binName: 'nyanpasu-server',
    linksRuntimeDispatchedAes: true,
  },
  {
    packageName: 'nyanpasu-cli',
    binName: 'nyanpasu-cli',
    noDefaultFeatures: true,
    linksRuntimeDispatchedAes: true,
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

const SUBARCH_SPECS: readonly {
  subarch: OpenWrtSubarch
  muslArch: MuslArch
  sdkTarget: string
  sdkSubtarget: string
}[] = [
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

const OPENWRT_PRIMARY_BASE_URL = 'https://downloads.openwrt.org'

// Tier-2 mirrors verified to serve all four 25.12.0 SDK archives with matching SHA-256 digests.
// They do not mirror snapshots/, so only fixed 25.12.0 release targets use them.
const OPENWRT_25_12_MIRROR_BASES = [
  'https://openwrt.pixeldeck.net',
  'https://mirror.hashy0917.net/openwrt',
  'https://mirrors.tuna.tsinghua.edu.cn/openwrt',
  'https://mirrors.ustc.edu.cn/openwrt',
  'https://mirror.sjtu.edu.cn/openwrt',
] as const

const FIXED_RELEASE_SDKS: readonly {
  release: '24.10' | '25.12'
  version: string
  gccVersion: string
  mirrorBases?: readonly string[]
  entries: readonly {
    subarch: OpenWrtSubarch
    muslArch: MuslArch
    sdkTarget: string
    sdkSubtarget: string
    sha256: string
  }[]
}[] = [
  {
    release: '24.10',
    version: '24.10.1',
    gccVersion: '13.3.0',
    entries: [
      {
        subarch: 'x86_64',
        muslArch: 'x86_64',
        sdkTarget: 'x86',
        sdkSubtarget: '64',
        sha256:
          'ff013b90ea4912c2c9fd55aef6b399fedf2bb3e1d702a3e62ef17afcafdab221',
      },
      {
        subarch: 'aarch64_generic',
        muslArch: 'aarch64',
        sdkTarget: 'armsr',
        sdkSubtarget: 'armv8',
        sha256:
          'c9a8eb4072b63cda0037728c39e8d460c6f12590e42cad57003836f1d2974434',
      },
      {
        subarch: 'aarch64_cortex-a53',
        muslArch: 'aarch64',
        sdkTarget: 'mediatek',
        sdkSubtarget: 'filogic',
        sha256:
          'f3ffae80e597b1beac3a5ac5e3fb97d932a924152328555656a77fc7a35bd1b2',
      },
      {
        subarch: 'aarch64_cortex-a72',
        muslArch: 'aarch64',
        sdkTarget: 'bcm27xx',
        sdkSubtarget: 'bcm2711',
        sha256:
          '97a136fca02ba051982e49449e389e18daf04e2e5ace21e7a9aff18e9dffa642',
      },
    ],
  },
  {
    release: '25.12',
    version: '25.12.0',
    gccVersion: '14.3.0',
    mirrorBases: OPENWRT_25_12_MIRROR_BASES,
    entries: [
      {
        subarch: 'x86_64',
        muslArch: 'x86_64',
        sdkTarget: 'x86',
        sdkSubtarget: '64',
        sha256:
          '9f371906ce6d2f95418f69fac06df58bf9df0ffc4abed6206c30f1b547fcfc12',
      },
      {
        subarch: 'aarch64_generic',
        muslArch: 'aarch64',
        sdkTarget: 'armsr',
        sdkSubtarget: 'armv8',
        sha256:
          '407f30aae17ca93a65260249f1f5f8ae83efc9393360c9a98e575e65c5b8392e',
      },
      {
        subarch: 'aarch64_cortex-a53',
        muslArch: 'aarch64',
        sdkTarget: 'mediatek',
        sdkSubtarget: 'filogic',
        sha256:
          '7e45a85b4af8af53ff17ca610ad6a7df312568cb52b730f93a21a91899f33139',
      },
      {
        subarch: 'aarch64_cortex-a72',
        muslArch: 'aarch64',
        sdkTarget: 'bcm27xx',
        sdkSubtarget: 'bcm2711',
        sha256:
          '5002f2dc0ef9eb02520c76551ff1cde848439cbba762617ecc86fc5c939da9dd',
      },
    ],
  },
]

function fixedReleaseSdkUrl(
  baseUrl: string,
  version: string,
  sdkTarget: string,
  sdkSubtarget: string,
  gccVersion: string,
): string {
  return `${baseUrl}/releases/${version}/targets/${sdkTarget}/${sdkSubtarget}/openwrt-sdk-${version}-${sdkTarget}-${sdkSubtarget}_gcc-${gccVersion}_musl.Linux-x86_64.tar.zst`
}

const FIXED_RELEASE_MATRIX: readonly OpenWrtSdkTarget[] =
  FIXED_RELEASE_SDKS.flatMap((release) =>
    release.entries.map((entry): OpenWrtSdkTarget => {
      const { sha256, ...targetSpec } = entry
      const mirrorUrls = release.mirrorBases?.map((baseUrl) =>
        fixedReleaseSdkUrl(
          baseUrl,
          release.version,
          entry.sdkTarget,
          entry.sdkSubtarget,
          release.gccVersion,
        ),
      )
      return {
        release: release.release,
        packageFormat: release.release === '24.10' ? 'ipk' : 'apk',
        sdkChannel: 'release',
        ...targetSpec,
        sdkUrl: fixedReleaseSdkUrl(
          OPENWRT_PRIMARY_BASE_URL,
          release.version,
          entry.sdkTarget,
          entry.sdkSubtarget,
          release.gccVersion,
        ),
        sdkSha256: sha256,
        ...(mirrorUrls ? { sdkMirrorUrls: mirrorUrls } : {}),
      }
    }),
  )

const SNAPSHOT_MATRIX: readonly OpenWrtSdkTarget[] = SUBARCH_SPECS.map(
  (spec): OpenWrtSdkTarget => ({
    release: '26',
    packageFormat: 'apk',
    sdkChannel: 'snapshot',
    ...spec,
    sdkSnapshotBaseUrl: `https://downloads.openwrt.org/snapshots/targets/${spec.sdkTarget}/${spec.sdkSubtarget}`,
  }),
)

export const OPENWRT_SDK_MATRIX: readonly OpenWrtSdkTarget[] = [
  ...FIXED_RELEASE_MATRIX.filter((entry) => entry.release === '24.10'),
  ...FIXED_RELEASE_MATRIX.filter((entry) => entry.release === '25.12'),
  ...SNAPSHOT_MATRIX,
]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Resolves the versionless snapshot SDK archive from OpenWrt's `sha256sums` file.
 *
 * Snapshot SDK filenames join target and subtarget with `-`, for example
 * `openwrt-sdk-armsr-armv8_gcc-15.3.0_musl.Linux-x86_64.tar.zst`.
 */
export function resolveSnapshotSdkFromSha256Sums(
  sha256SumsText: string,
  sdkTarget: string,
  sdkSubtarget: string,
): { filename: string; sha256: string } {
  const filenamePattern = new RegExp(
    `^openwrt-sdk-${escapeRegExp(sdkTarget)}-${escapeRegExp(sdkSubtarget)}_gcc-[^_\\s]+_musl\\.Linux-x86_64\\.tar\\.zst$`,
  )
  const matches: { filename: string; sha256: string }[] = []
  for (const line of sha256SumsText.split(/\r?\n/)) {
    const parsed = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim())
    if (!parsed) {
      continue
    }
    const [, sha256, filename] = parsed
    if (filenamePattern.test(filename)) {
      matches.push({ filename, sha256: sha256.toLowerCase() })
    }
  }
  if (matches.length === 0) {
    throw new Error(
      `OpenWrt sha256sums has no snapshot SDK for ${sdkTarget}/${sdkSubtarget}`,
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `OpenWrt sha256sums has multiple snapshot SDKs for ${sdkTarget}/${sdkSubtarget}: ${matches.map((match) => match.filename).join(', ')}`,
    )
  }
  return matches[0]
}

/** Returns the checksum-verified mirror URLs for a fixed release SDK target. */
export function openWrtSdkMirrorUrls(
  target: OpenWrtSdkTarget,
): readonly string[] {
  return target.sdkChannel === 'release' ? (target.sdkMirrorUrls ?? []) : []
}

/** Returns the immutable GitHub Actions cache key for the 25.12 release SDK archive. */
export function openWrtSdkCacheKey(
  target: OpenWrtSdkTarget,
): string | undefined {
  if (target.release !== '25.12' || target.sdkChannel !== 'release') {
    return undefined
  }
  return `openwrt-sdk-${target.release}-${target.subarch}-${target.sdkSha256}`
}

/** Resolves a fixed release URL/SHA-256 pair, or a snapshot pair from its `sha256sums` text. */
export function resolveOpenWrtSdk(
  target: OpenWrtSdkTarget,
  sha256SumsText?: string,
): OpenWrtSdkResolution {
  if (target.sdkChannel === 'release') {
    return { url: target.sdkUrl, sha256: target.sdkSha256 }
  }
  if (!sha256SumsText) {
    throw new Error(
      `Snapshot SDK ${target.sdkTarget}/${target.sdkSubtarget} requires sha256sums text`,
    )
  }
  const { filename, sha256 } = resolveSnapshotSdkFromSha256Sums(
    sha256SumsText,
    target.sdkTarget,
    target.sdkSubtarget,
  )
  return {
    url: `${target.sdkSnapshotBaseUrl}/${filename}`,
    sha256,
  }
}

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
