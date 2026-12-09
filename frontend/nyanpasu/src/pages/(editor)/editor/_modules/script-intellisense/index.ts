import type * as Monaco from 'monaco-editor'
import { configureJavaScriptIntellisense } from './javascript'
import { registerLuaIntellisense } from './lua/register'

/** Completion, hover and snippets for the profile script languages. */
export function configureScriptIntellisense(monaco: typeof Monaco) {
  configureJavaScriptIntellisense(monaco)
  registerLuaIntellisense(monaco)
}
