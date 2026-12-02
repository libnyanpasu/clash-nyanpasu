import type { Highlighter } from 'shiki'
import {
  createCssVariablesTheme,
  getSingletonHighlighterCore,
} from 'shiki/core'
import { createOnigurumaEngine } from 'shiki/engine/oniguruma'
import getWasm from 'shiki/wasm'
import { SYNTAX_CSS_VARIABLE_PREFIX } from '@nyanpasu/theme'

export const SYNTAX_THEME_NAME = 'nyanpasu'

/**
 * Colors tokens with the syntax CSS variables of the application theme, so
 * highlighted code follows the theme color and mode without highlighting again.
 */
export const syntaxTheme = createCssVariablesTheme({
  name: SYNTAX_THEME_NAME,
  variablePrefix: SYNTAX_CSS_VARIABLE_PREFIX,
})

const shellGrammar = () => import('shiki/langs/shell.mjs')
const yamlGrammar = () => import('shiki/langs/yaml.mjs')
const jsGrammar = () => import('shiki/langs/javascript.mjs')
const jsonGrammar = () => import('shiki/langs/json.mjs')
const markdownGrammar = () => import('shiki/langs/markdown.mjs')
const rustGrammar = () => import('shiki/langs/rust.mjs')
const tsGrammar = () => import('shiki/langs/typescript.mjs')

export const CODE_BLOCK_GRAMMARS = {
  bash: shellGrammar,
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  javascript: jsGrammar,
  js: jsGrammar,
  json: jsonGrammar,
  json5: () => import('shiki/langs/json5.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  markdown: markdownGrammar,
  md: markdownGrammar,
  rs: rustGrammar,
  rust: rustGrammar,
  sh: shellGrammar,
  shell: shellGrammar,
  sql: () => import('shiki/langs/sql.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  ts: tsGrammar,
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: tsGrammar,
  yaml: yamlGrammar,
  yml: yamlGrammar,
} as const

export type SupportedCodeBlockLanguage = keyof typeof CODE_BLOCK_GRAMMARS

const CANONICAL_LANGUAGES: Record<SupportedCodeBlockLanguage, string> = {
  bash: 'bash',
  css: 'css',
  diff: 'diff',
  html: 'html',
  ini: 'ini',
  javascript: 'javascript',
  js: 'javascript',
  json: 'json',
  json5: 'json5',
  jsonc: 'jsonc',
  jsx: 'jsx',
  markdown: 'markdown',
  md: 'markdown',
  rs: 'rust',
  rust: 'rust',
  sh: 'shell',
  shell: 'shell',
  sql: 'sql',
  toml: 'toml',
  ts: 'typescript',
  tsx: 'tsx',
  typescript: 'typescript',
  yaml: 'yaml',
  yml: 'yaml',
}

let shikiPromise: Promise<Highlighter> | null = null
const loadedLanguages = new Map<string, Promise<void>>()

export function isSupportedShikiLanguage(
  lang: string,
): lang is SupportedCodeBlockLanguage {
  return Object.hasOwn(CODE_BLOCK_GRAMMARS, lang.trim().toLowerCase())
}

export async function getShikiSingleton(): Promise<Highlighter> {
  if (!shikiPromise) {
    shikiPromise = getSingletonHighlighterCore({
      engine: createOnigurumaEngine(getWasm),
      themes: [syntaxTheme],
      langs: [],
    }).then((instance) => instance as Highlighter)
  }

  return shikiPromise
}

/**
 * Highlights source code with Shiki using the custom `nyanpasu` CSS variable
 * theme. Returns `null` when the language is not registered.
 */
export async function highlightCode(
  code: string,
  language: string,
): Promise<string | null> {
  const normalized = language.trim().toLowerCase()
  if (!isSupportedShikiLanguage(normalized)) {
    return null
  }

  const instance = await getShikiSingleton()
  const canonicalLang = CANONICAL_LANGUAGES[normalized]

  let loading = loadedLanguages.get(canonicalLang)
  if (!loading) {
    loading = instance
      .loadLanguage(CODE_BLOCK_GRAMMARS[normalized]())
      .then(() => undefined)
      .catch((error) => {
        loadedLanguages.delete(canonicalLang)
        throw error
      })
    loadedLanguages.set(canonicalLang, loading)
  }

  await loading

  return instance.codeToHtml(code, {
    lang: canonicalLang,
    theme: SYNTAX_THEME_NAME,
  })
}
