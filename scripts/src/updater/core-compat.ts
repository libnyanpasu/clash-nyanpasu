import semver from 'semver'
import { z } from 'zod'

const stableVersion = z.string().refine((value) => {
  const parsed = semver.parse(value)
  return (
    parsed &&
    parsed.prerelease.length === 0 &&
    value.split('+')[0] === parsed.version
  )
})
const stable = z
  .strictObject({
    kind: z.literal('stable'),
    min: stableVersion,
    max_exclusive: stableVersion,
  })
  .refine(({ min, max_exclusive }) => {
    const lower = semver.valid(min)
    const upper = semver.valid(max_exclusive)
    return lower && upper && semver.lt(lower, upper)
  })
const unsupported = z.strictObject({ kind: z.literal('unsupported') })
const stableSlot = z.union([stable, unsupported])
const alphaSlot = (build: z.ZodString) =>
  z.union([
    z
      .strictObject({
        kind: z.literal('exact'),
        builds: z.array(build),
        allow_rolling: z.boolean().optional(),
      })
      .refine(
        ({ builds, allow_rolling }) => !allow_rolling || builds.length === 0,
      ),
    unsupported,
  ])
const commitSlot = alphaSlot(z.string().regex(/^alpha-[0-9a-f]{7,40}$/))
const clashAlphaSlot = alphaSlot(
  z
    .string()
    .regex(/^\d+\.\d+\.\d+-alpha\+sha\.[0-9a-f]{7,40}$/)
    .refine((value) => Boolean(semver.valid(value))),
)

export const policySchema = z.strictObject({
  schema: z.literal(1),
  slots: z.strictObject({
    mihomo: stableSlot,
    'mihomo-alpha': commitSlot,
    'clash-rs': stableSlot,
    'clash-rs-alpha': clashAlphaSlot,
    meow: stableSlot,
    'meow-alpha': commitSlot,
  }),
})

const declaration = policySchema.extend({
  app: z.string().refine((version) => Boolean(semver.valid(version))),
  channel: z.enum(['stable', 'beta', 'nightly']),
  target: z.string().min(1),
  package_sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export type UpdateChannel = z.infer<typeof declaration>['channel']

const envelope = z.strictObject({
  payload: z.string().refine((s) => Buffer.byteLength(s) <= 64 * 1024),
  signature: z.string().min(1).max(4096),
})
export type SignedCorePolicy = z.infer<typeof envelope>

export function serializeDeclaration(
  input: z.infer<typeof declaration>,
): string {
  const payload = JSON.stringify(declaration.parse(input))
  if (Buffer.byteLength(payload) > 64 * 1024)
    throw new Error('Oversized core policy')
  return payload
}

// The desktop verifies the detached signature over this exact string. Never
// reserialize it or consult the current checkout while rebuilding a feed.
export function selectDeclaration(
  sidecar: unknown,
  app: string,
  channel: UpdateChannel,
  target: string,
  digest: string | null | undefined,
): SignedCorePolicy {
  const signed = z.record(z.string(), envelope).parse(sidecar)[
    `${channel}/${target}`
  ]
  if (!signed) throw new Error(`Missing core policy for ${channel}/${target}`)
  const policy = declaration.parse(JSON.parse(signed.payload))
  if (
    policy.app !== app.replace(/^v/, '') ||
    policy.target !== target ||
    policy.channel !== channel ||
    digest !== `sha256:${policy.package_sha256}`
  ) {
    throw new Error(`Core policy mismatch for ${channel}/${target}`)
  }
  return signed
}
