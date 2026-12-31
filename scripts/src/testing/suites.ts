export interface TestSuiteDefinition {
  readonly summary: string
  readonly globs: readonly string[]
}

export const TEST_SUITES = {
  all: {
    summary: 'Run all repository script tests',
    globs: ['**/*_test.ts'],
  },
  release: {
    summary: 'Test release preparation, versioning, packaging, and channels',
    globs: ['release/*_test.ts', 'updater/release-channel_test.ts'],
  },
  updater: {
    summary: 'Test updater manifests, SourceForge mirrors, and channels',
    globs: ['updater/*_test.ts'],
  },
  manifest: {
    summary: 'Test core version manifest and prepare asset metadata',
    globs: [
      'manifest/*_test.ts',
      'prepare/check_test.ts',
      'prepare/binaries_test.ts',
      'prepare/resources_test.ts',
    ],
  },
} as const satisfies Record<string, TestSuiteDefinition>

export type TestSuiteName = keyof typeof TEST_SUITES

export function isTestSuiteName(name: string): name is TestSuiteName {
  return Object.hasOwn(TEST_SUITES, name)
}
