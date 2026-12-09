import { m } from '@/paraglide/messages'

/**
 * What each Overlay directive does, as `applyOverlay`
 * (`backend/nyanpasu-config/src/runtime/executor/overlay.rs`) runs it.
 */
export const OVERLAY_DIRECTIVES = [
  'prepend',
  'append',
  'override',
  'filter',
] as const

export type OverlayDirective = (typeof OVERLAY_DIRECTIVES)[number]

export interface DirectiveDoc {
  title: string
  /** Markdown: the runtime semantics of the directive. */
  semantics: string
  example: string
}

const EXAMPLES: Record<OverlayDirective, string> = {
  prepend: 'prepend__rules:\n  - DOMAIN-SUFFIX,example.com,DIRECT',
  append: 'append__rules:\n  - MATCH,DIRECT',
  override: 'override__dns:\n  enable: true\n  nameserver:\n    - 223.5.5.5',
  filter:
    'filter__proxies:\n  when: item.type == "ss"\n  merge:\n    udp: true',
}

/** The title and semantics in the current language; they follow the locale at call time. */
export function getOverlayDirectiveDoc(
  directive: OverlayDirective,
): DirectiveDoc {
  const example = EXAMPLES[directive]
  switch (directive) {
    case 'prepend':
      return {
        title: m.editor_overlay_prepend_title(),
        semantics: m.editor_overlay_prepend_semantics(),
        example,
      }
    case 'append':
      return {
        title: m.editor_overlay_append_title(),
        semantics: m.editor_overlay_append_semantics(),
        example,
      }
    case 'override':
      return {
        title: m.editor_overlay_override_title(),
        semantics: m.editor_overlay_override_semantics(),
        example,
      }
    case 'filter':
      return {
        title: m.editor_overlay_filter_title(),
        semantics: m.editor_overlay_filter_semantics(),
        example,
      }
  }
}

/** Applies to every directive. */
export const getOverlayCommonNotes = () => m.editor_overlay_common_notes()

/** The title and Markdown documentation of each part of a `filter__` value. */
export const getFilterDocs = () => ({
  when: {
    title: m.editor_overlay_filter_when_title(),
    doc: m.editor_overlay_filter_when_doc(),
  },
  predicate: {
    title: m.editor_overlay_filter_predicate_title(),
    doc: m.editor_overlay_filter_predicate_doc(),
  },
  expr: {
    title: m.editor_overlay_filter_expr_title(),
    doc: m.editor_overlay_filter_expr_doc(),
  },
  override: {
    title: m.editor_overlay_filter_override_title(),
    doc: m.editor_overlay_filter_override_doc(),
  },
  merge: {
    title: m.editor_overlay_filter_merge_title(),
    doc: m.editor_overlay_filter_merge_doc(),
  },
  remove: {
    title: m.editor_overlay_filter_remove_title(),
    doc: m.editor_overlay_filter_remove_doc(),
    indexTitle: m.editor_overlay_filter_remove_index_title(),
    pathTitle: m.editor_overlay_filter_remove_path_title(),
  },
})

/** `override__dns.enable` → `{ directive: 'override', path: 'dns.enable' }`. */
export function parseOverlayKey(key: string) {
  const match = /^(prepend|append|override|filter)(__|-)(.+)$/i.exec(key)
  if (!match) {
    return undefined
  }
  const [, directive, separator, path] = match
  return {
    directive: directive.toLowerCase() as OverlayDirective,
    /** The pre-1.6 `prepend-*` / `append-*` spelling, which still works. */
    legacy: separator === '-',
    path: path.toLowerCase(),
  }
}
