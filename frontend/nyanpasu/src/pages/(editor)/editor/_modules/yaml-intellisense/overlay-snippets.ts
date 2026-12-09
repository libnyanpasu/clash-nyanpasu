/* eslint-disable no-template-curly-in-string -- Monaco snippet placeholders */
import { m } from '@/paraglide/messages'

export interface OverlaySnippet {
  /** The directive key the snippet starts with, which the user types to find it. */
  key: string
  detail: string
  /** A Monaco snippet body. */
  insertText: string
}

/** The snippets with their descriptions in the current language. */
export const getOverlaySnippets = (): readonly OverlaySnippet[] => [
  {
    key: 'prepend__rules',
    detail: m.editor_overlay_snippet_prepend_rules(),
    insertText: 'prepend__rules:\n  - ${1:DOMAIN-SUFFIX,example.com,DIRECT}',
  },
  {
    key: 'append__rules',
    detail: m.editor_overlay_snippet_append_rules(),
    insertText: 'append__rules:\n  - ${1:MATCH,DIRECT}',
  },
  {
    key: 'prepend__proxies',
    detail: m.editor_overlay_snippet_prepend_proxies(),
    insertText:
      'prepend__proxies:\n  - name: ${1:name}\n    type: ${2:ss}\n    server: ${3:example.com}\n    port: ${4:443}',
  },
  {
    key: 'override__dns',
    detail: m.editor_overlay_snippet_override_dns(),
    insertText:
      'override__dns:\n  enable: ${1:true}\n  nameserver:\n    - ${2:223.5.5.5}',
  },
  {
    key: 'filter__proxies',
    detail: m.editor_overlay_snippet_filter_predicate(),
    insertText: 'filter__proxies: ${1:item.type == "ss"}',
  },
  {
    key: 'filter__proxies',
    detail: m.editor_overlay_snippet_filter_merge(),
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  merge:\n    ${2:udp}: ${3:true}',
  },
  {
    key: 'filter__proxies',
    detail: m.editor_overlay_snippet_filter_remove(),
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  remove:\n    - ${2:udp}',
  },
  {
    key: 'filter__proxies',
    detail: m.editor_overlay_snippet_filter_expr(),
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  expr: ${2:item}',
  },
]
