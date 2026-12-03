import {
  getShikiSingleton,
  highlightCode,
  isSupportedShikiLanguage,
} from '@nyanpasu/ui/shiki'

export { getShikiSingleton }

/** Highlights a fenced Markdown code block; `null` for an unsupported language. */
export async function highlightMarkdownCode(code: string, lang: string) {
  if (!isSupportedShikiLanguage(lang)) return null
  return highlightCode(code, lang)
}

export async function highlightJson(code: string) {
  return highlightCode(code, 'json')
}

export async function highlightShell(code: string) {
  return highlightCode(code, 'shell')
}
