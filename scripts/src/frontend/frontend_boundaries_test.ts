import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkFrontendBoundaries, type FrontendPackage } from './policy.ts'

const root = '/repo'

function sharedPackage(
  name: string,
  options: Partial<FrontendPackage> = {},
): FrontendPackage {
  const segment = name.slice('@nyanpasu/'.length)
  return {
    name,
    path: `frontend/${segment}`,
    role: 'shared',
    private: true,
    exports: { '.': './src/index.ts' },
    dependencies: {},
    sources: [],
    ...options,
  }
}

describe('frontend package boundaries', () => {
  it('accepts source exports and a declared acyclic workspace dependency', () => {
    const inventory = [
      sharedPackage('@nyanpasu/constants'),
      sharedPackage('@nyanpasu/hooks', {
        dependencies: { '@nyanpasu/constants': 'workspace:*' },
        sources: [
          {
            path: 'frontend/hooks/src/index.ts',
            imports: ['@nyanpasu/constants'],
          },
        ],
      }),
      {
        ...sharedPackage('@nyanpasu/nyanpasu'),
        role: 'app' as const,
      },
    ]

    assert.deepStrictEqual(checkFrontendBoundaries(inventory, root), [])
  })

  it('reports a dependency cycle as one concrete path', () => {
    const inventory = [
      sharedPackage('@nyanpasu/hooks', {
        dependencies: { '@nyanpasu/theme': 'workspace:^' },
      }),
      sharedPackage('@nyanpasu/theme', {
        dependencies: { '@nyanpasu/hooks': 'workspace:^' },
      }),
    ]

    const issues = checkFrontendBoundaries(inventory, root)
    assert.deepStrictEqual(issues.length, 1)
    assert.ok(
      issues[0].includes(
        'workspace dependency cycle: @nyanpasu/hooks -> @nyanpasu/theme -> @nyanpasu/hooks',
      ),
    )
  })

  it('rejects an imported workspace package with no direct workspace declaration', () => {
    const inventory = [
      sharedPackage('@nyanpasu/hooks', {
        sources: [
          {
            path: 'frontend/hooks/src/index.ts',
            imports: ['@nyanpasu/platform/window'],
          },
        ],
      }),
      sharedPackage('@nyanpasu/platform'),
    ]

    const issues = checkFrontendBoundaries(inventory, root)
    assert(
      issues.some((issue) =>
        issue.includes(
          'import @nyanpasu/platform without a workspace dependency',
        ),
      ),
    )
  })

  it('catches app aliases and relative imports back into the app', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/utils', {
          sources: [
            {
              path: 'frontend/utils/src/index.ts',
              imports: [
                '@/utils/notification',
                '../../nyanpasu/src/components/app',
              ],
            },
          ],
        }),
      ],
      root,
    )

    assert(
      issues.some((issue) =>
        issue.includes('app-only import @/utils/notification'),
      ),
    )
    assert(
      issues.some((issue) => issue.includes('import into frontend/nyanpasu')),
    )
  })

  it('rejects shared packages whose export and dependency boundaries are wrong', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/hooks', {
          private: false,
          exports: { '.': './dist/index.js' },
          dependencies: { '@nyanpasu/query': 'workspace:^' },
        }),
        sharedPackage('@nyanpasu/query'),
      ],
      root,
    )

    assert(issues.some((issue) => issue.includes('must be private')))
    assert(
      issues.some((issue) =>
        issue.includes('exports must point to package source'),
      ),
    )
    assert(
      issues.some((issue) => issue.includes('dependency on @nyanpasu/query')),
    )
  })

  it('allows generated schema type imports from local source modules', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/constants', {
          sources: [
            {
              path: 'frontend/constants/src/index.ts',
              imports: ['./types'],
              source: "export type { GeneratedSchema } from './types'",
            },
          ],
        }),
      ],
      root,
    )

    assert.deepStrictEqual(issues, [])
  })

  it('rejects DOM access in shared utilities', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/constants', {
          sources: [
            {
              path: 'frontend/constants/src/index.ts',
              imports: [],
              source: 'window.location.href',
            },
          ],
        }),
      ],
      root,
    )

    assert.deepStrictEqual(issues, [
      '@nyanpasu/constants: DOM access in frontend/constants/src/index.ts',
    ])
  })
  it('rejects legacy packages and undeclared imports of unknown packages', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/interface'),
        sharedPackage('@nyanpasu/hooks', {
          sources: [
            {
              path: 'frontend/hooks/src/index.ts',
              imports: ['@nyanpasu/missing'],
            },
          ],
        }),
      ],
      root,
    )
    assert(
      issues.some((issue) => issue.includes('legacy package must be removed')),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          'import @nyanpasu/missing without a workspace dependency',
        ),
      ),
    )
  })

  it('keeps @nyanpasu/gallery decoupled from app, RPC, query, platform, and Tauri', () => {
    const issues = checkFrontendBoundaries(
      [
        {
          ...sharedPackage('@nyanpasu/gallery', {
            dependencies: {
              '@nyanpasu/nyanpasu': 'workspace:^',
              '@nyanpasu/rpc': 'workspace:^',
            },
            sources: [
              {
                path: 'frontend/gallery/src/main.tsx',
                imports: ['@nyanpasu/query', '@tauri-apps/api/core'],
              },
            ],
          }),
          role: 'app' as const,
        },
        {
          ...sharedPackage('@nyanpasu/nyanpasu'),
          role: 'app' as const,
        },
        sharedPackage('@nyanpasu/rpc'),
        sharedPackage('@nyanpasu/query'),
      ],
      root,
    )

    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/gallery: dependency on @nyanpasu/nyanpasu crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/gallery: dependency on @nyanpasu/rpc crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/gallery: import @nyanpasu/query crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/gallery: import @tauri-apps/api/core crosses its package boundary',
        ),
      ),
    )
  })

  it('keeps @nyanpasu/mock free of React, query, platform, UI, and Tauri, and isolates generators', () => {
    const issues = checkFrontendBoundaries(
      [
        sharedPackage('@nyanpasu/mock', {
          dependencies: {
            '@nyanpasu/rpc': 'workspace:^',
            '@nyanpasu/theme': 'workspace:^',
            '@nyanpasu/query': 'workspace:^',
          },
          sources: [
            {
              path: 'frontend/mock/src/index.ts',
              imports: [
                '@nyanpasu/rpc',
                '@nyanpasu/theme/wasm',
                'react',
                '@tauri-apps/api/core',
              ],
            },
            {
              path: 'frontend/mock/src/generators/connections.ts',
              imports: ['../backend', '@nyanpasu/theme/wasm'],
            },
          ],
        }),
        sharedPackage('@nyanpasu/rpc'),
        sharedPackage('@nyanpasu/theme'),
        sharedPackage('@nyanpasu/query'),
      ],
      root,
    )

    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/mock: dependency on @nyanpasu/query crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/mock: import react crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/mock: import @tauri-apps/api/core crosses its package boundary',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/mock: generators module frontend/mock/src/generators/connections.ts cannot import ../backend',
        ),
      ),
    )
    assert(
      issues.some((issue) =>
        issue.includes(
          '@nyanpasu/mock: generators module frontend/mock/src/generators/connections.ts cannot import @nyanpasu/theme/wasm',
        ),
      ),
    )
    assert(!issues.some((issue) => issue.includes('import @nyanpasu/rpc')))
  })
})
