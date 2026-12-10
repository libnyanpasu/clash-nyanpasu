import { beforeAll, describe, expect, test } from 'vitest'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import {
  createJavaScriptCompilerOptions,
  getJavaScriptExtraLibs,
} from '../src/pages/(editor)/editor/_modules/script-intellisense/javascript'
import {
  parseScriptStorageJson,
  quotaPercent,
  resolveScriptStorageScope,
  SCRIPT_STORAGE_KEY_MAX_BYTES,
  SCRIPT_STORAGE_VALUE_MAX_BYTES,
  selectTargetConfigProfiles,
  validateScriptStorageKey,
} from '../src/pages/(main)/main/profiles/_modules/script-storage-utils'
import { isScriptTransformProfile } from '../src/pages/(main)/main/profiles/_modules/utils'

interface TypeScriptServices {
  ScriptTarget: { ES2020: number }
  createLanguageService: (host: object) => {
    getCompletionsAtPosition: (
      file: string,
      position: number,
      options: undefined,
    ) => { entries: { name: string }[] } | undefined
  }
}

const SERVICES =
  'monaco-editor/languages/features/typescript/lib/typescriptServices'
const LIBS = 'monaco-editor/languages/features/typescript/lib/lib'
const FILE = 'file:///profile.js'

let services: TypeScriptServices
let libFileMap: Record<string, string>

beforeAll(async () => {
  services = (await import(/* @vite-ignore */ SERVICES)) as TypeScriptServices
  libFileMap = (
    (await import(/* @vite-ignore */ LIBS)) as {
      libFileMap: Record<string, string>
    }
  ).libFileMap
})

describe('script storage key & JSON value validation', () => {
  test('accepts valid keys and rejects empty, traversal, oversized, or disallowed characters', () => {
    expect(validateScriptStorageKey('cache:node_1.status-v2')).toEqual({
      ok: true,
      key: 'cache:node_1.status-v2',
    })
    expect(
      validateScriptStorageKey('k'.repeat(SCRIPT_STORAGE_KEY_MAX_BYTES)),
    ).toEqual({
      ok: true,
      key: 'k'.repeat(SCRIPT_STORAGE_KEY_MAX_BYTES),
    })

    expect(validateScriptStorageKey('')).toEqual({
      ok: false,
      reason: 'empty',
    })
    expect(validateScriptStorageKey('.')).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(validateScriptStorageKey('..')).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(validateScriptStorageKey('bad/key')).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(validateScriptStorageKey('bad key')).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(
      validateScriptStorageKey('k'.repeat(SCRIPT_STORAGE_KEY_MAX_BYTES + 1)),
    ).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  test('parses valid JSON values and enforces the 64 KiB single-entry limit', () => {
    expect(parseScriptStorageJson('{"enabled":true,"count":3}')).toEqual({
      ok: true,
      value: { enabled: true, count: 3 },
    })
    expect(parseScriptStorageJson('null')).toEqual({
      ok: true,
      value: null,
    })

    expect(parseScriptStorageJson('   ')).toEqual({
      ok: false,
      reason: 'empty',
    })
    expect(parseScriptStorageJson('{unquoted: 1}')).toEqual({
      ok: false,
      reason: 'invalid_json',
    })

    const oversized = JSON.stringify('x'.repeat(SCRIPT_STORAGE_VALUE_MAX_BYTES))
    expect(parseScriptStorageJson(oversized)).toEqual({
      ok: false,
      reason: 'value_too_large',
    })
  })

  test('resolves scopes, prioritizes attached config profiles, and distinguishes script transforms', () => {
    expect(resolveScriptStorageScope('script', null)).toEqual({
      kind: 'script',
    })
    expect(resolveScriptStorageScope('profile', null)).toBeNull()
    expect(resolveScriptStorageScope('profile', 'cfg_a')).toEqual({
      kind: 'profile',
      target_profile_id: 'cfg_a',
    })
    expect(quotaPercent(64, 256)).toBe(25)
    expect(quotaPercent(300, 256)).toBe(100)

    const jsTransform: ProfileItem_Serialize = {
      uid: 'js_1',
      name: 'JS Script',
      type: 'transform',
      transform: {
        type: 'script',
        runtime: 'javascript',
        source: { type: 'local', binding: { type: 'managed', file: 'a.js' } },
      },
    }
    const overlayTransform: ProfileItem_Serialize = {
      uid: 'ov_1',
      name: 'YAML Merge',
      type: 'transform',
      transform: {
        type: 'overlay',
        source: { type: 'local', binding: { type: 'managed', file: 'a.yaml' } },
      },
    }
    const cfgUnattached: ProfileItem_Serialize = {
      uid: 'cfg_1',
      name: 'Other Config',
      type: 'config',
      config: {
        type: 'file',
        transforms: [],
        source: { type: 'local', binding: { type: 'managed', file: '1.yaml' } },
      },
    }
    const cfgAttached: ProfileItem_Serialize = {
      uid: 'cfg_2',
      name: 'Attached Config',
      type: 'config',
      config: {
        type: 'file',
        transforms: ['js_1'],
        source: { type: 'local', binding: { type: 'managed', file: '2.yaml' } },
      },
    }

    expect(isScriptTransformProfile(jsTransform)).toBe(true)
    expect(isScriptTransformProfile(overlayTransform)).toBe(false)
    expect(isScriptTransformProfile(cfgAttached)).toBe(false)

    const ordered = selectTargetConfigProfiles(
      [cfgUnattached, jsTransform, cfgAttached],
      'js_1',
    )
    expect(ordered.map((item) => item.uid)).toEqual(['cfg_2', 'cfg_1'])
  })
})

describe('JavaScript intellisense for ctx.storage', () => {
  test('completes ctx.storage methods on the second parameter of config scripts', () => {
    const raw = `/** @type {config} */\nexport default function main(profile, ctx) {\n  ctx.storage.|\n  return profile\n}`
    const position = raw.indexOf('|')
    const source = raw.replace('|', '')
    const extraLibs = new Map(
      getJavaScriptExtraLibs().map((lib) => [lib.filePath, lib.content]),
    )
    const readFile = (path: string) =>
      path === FILE
        ? source
        : (libFileMap[path] ??
          libFileMap[`lib.${path}.d.ts`] ??
          extraLibs.get(path))

    const service = services.createLanguageService({
      getCompilationSettings: () =>
        createJavaScriptCompilerOptions({
          ScriptTarget: services.ScriptTarget,
          ModuleResolutionKind: { Classic: 1, NodeJs: 2 },
        } as unknown as Parameters<typeof createJavaScriptCompilerOptions>[0]),
      getScriptFileNames: () => [FILE, ...extraLibs.keys()],
      getScriptVersion: () => '1',
      getScriptSnapshot: (path: string) => {
        const text = readFile(path)
        return text === undefined
          ? undefined
          : {
              getText: (start: number, end: number) =>
                text.substring(start, end),
              getLength: () => text.length,
              getChangeRange: () => undefined,
            }
      },
      getScriptKind: () => 1,
      getCurrentDirectory: () => '',
      getDefaultLibFileName: () => 'lib.es2020.full.d.ts',
      readFile,
      fileExists: (path: string) => readFile(path) !== undefined,
    })

    const names =
      service
        .getCompletionsAtPosition(FILE, position, undefined)
        ?.entries.map((entry) => entry.name) ?? []

    expect(names).toEqual(
      expect.arrayContaining(['get', 'has', 'keys', 'set', 'delete', 'clear']),
    )
  })
})
