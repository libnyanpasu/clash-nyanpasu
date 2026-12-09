import { m } from '@/paraglide/messages'
import {
  getOverlayCommonNotes,
  getOverlayDirectiveDoc,
  OVERLAY_DIRECTIVES,
  parseOverlayKey,
  type OverlayDirective,
} from './overlay-docs'
import { EXPLICIT_PATHS, explicitKey } from './overlay-schema'
import { getOverlaySnippets } from './overlay-snippets'
import {
  describeSchema,
  type JsonSchema,
  type SchemaIndex,
} from './schema-index'

export interface OverlayCompletion {
  /** Also the text the user filters on. */
  label: string
  detail: string
  documentation: string
  insertText: string
  isSnippet: boolean
  kind: 'property' | 'snippet'
}

export interface OverlayHover {
  /** Markdown. */
  contents: string
  startColumn: number
  endColumn: number
}

/** Whether a model path holds an Overlay document. */
export const isOverlayPath = (path: string) => path.endsWith('.merge.yaml')

const explicitKeys = new Set(
  OVERLAY_DIRECTIVES.flatMap((directive) =>
    EXPLICIT_PATHS[directive].map((path) => explicitKey(directive, path)),
  ),
)

/** The text inserted for a key whose value starts on the following lines. */
const keyTemplate = (directive: OverlayDirective, key: string) => {
  switch (directive) {
    case 'prepend':
    case 'append':
      return `${key}:\n  - $0`
    case 'filter':
      return `${key}:\n  when: $1\n  merge:\n    $0`
    case 'override':
      return `${key}: $0`
  }
}

/**
 * Completions for a key at the start of a line of an Overlay document, given
 * the text of the line before the cursor. Only the root keys are directives.
 *
 * The explicitly declared directive keys are left to the YAML language
 * service, which completes them from the schema; this adds the other
 * paths of the Clash configuration and the snippets.
 */
export function getOverlayCompletions(
  linePrefix: string,
  index: SchemaIndex,
  root: JsonSchema,
): OverlayCompletion[] {
  if (!/^[\w.-]*$/.test(linePrefix)) {
    return []
  }

  const snippets: OverlayCompletion[] = getOverlaySnippets().map((snippet) => ({
    label: snippet.key,
    detail: snippet.detail,
    documentation: `\`\`\`yaml\n${snippet.insertText.replaceAll(/\$\{\d+:([^}]*)\}/g, '$1')}\n\`\`\``,
    insertText: snippet.insertText,
    isSnippet: true,
    kind: 'snippet',
  }))

  const typed = /^(prepend|append|override|filter)__([\w.-]*)$/i.exec(
    linePrefix,
  )
  if (!typed) {
    return snippets
  }
  const directive = typed[1].toLowerCase() as OverlayDirective
  const wantsSequence = directive !== 'override'

  const properties: OverlayCompletion[] = index.paths
    .filter((entry) => !wantsSequence || entry.sequence)
    .map((entry) => ({
      entry,
      key: explicitKey(directive, entry.path),
    }))
    .filter(({ key }) => !explicitKeys.has(key))
    .map(({ entry, key }) => ({
      label: key,
      detail: m.editor_overlay_title_with_target({
        directive: getOverlayDirectiveDoc(directive).title,
        target: entry.path,
      }),
      documentation: describeSchema(root, entry.schema),
      insertText: keyTemplate(directive, key),
      isSnippet: true,
      kind: 'property',
    }))

  return [...properties, ...snippets]
}

/**
 * The documentation for the directive key under the cursor of an Overlay
 * document, or `null` when the cursor is not on one.
 */
export function getOverlayHover(
  line: string,
  column: number,
  index: SchemaIndex,
  root: JsonSchema,
): OverlayHover | null {
  const match = /^([\w.-]+)\s*:/.exec(line)
  if (!match) {
    return null
  }
  const key = match[1]
  if (column < 1 || column > key.length + 1) {
    return null
  }
  const parsed = parseOverlayKey(key)
  if (!parsed) {
    return null
  }

  const doc = getOverlayDirectiveDoc(parsed.directive)
  const target = index.byPath.get(parsed.path)
  const sections = [
    `**\`${key}\`** — ${doc.title}`,
    doc.semantics,
    getOverlayCommonNotes(),
  ]

  if (parsed.legacy) {
    sections.push(
      m.editor_overlay_hover_legacy({
        legacy: parsed.directive,
        replacement: explicitKey(parsed.directive, parsed.path),
      }),
    )
  }

  if (!target) {
    sections.push(m.editor_overlay_hover_target_unknown({ path: parsed.path }))
  } else {
    const documentation = describeSchema(root, target.schema)
    sections.push(
      `${m.editor_overlay_hover_target({ path: parsed.path })}${documentation ? `\n\n${documentation}` : ''}`,
    )
    if (parsed.directive !== 'override' && !target.sequence) {
      sections.push(m.editor_overlay_hover_not_array({ path: parsed.path }))
    }
  }

  sections.push(`\`\`\`yaml\n${doc.example}\n\`\`\``)

  return {
    contents: sections.join('\n\n'),
    startColumn: 1,
    endColumn: key.length + 1,
  }
}
