/* eslint-disable no-template-curly-in-string -- Monaco snippet placeholders */
export interface OverlaySnippet {
  /** The directive key the snippet starts with, which the user types to find it. */
  key: string
  detail: string
  /** A Monaco snippet body. */
  insertText: string
}

export const OVERLAY_SNIPPETS: readonly OverlaySnippet[] = [
  {
    key: 'prepend__rules',
    detail: '在规则列表开头插入规则',
    insertText: 'prepend__rules:\n  - ${1:DOMAIN-SUFFIX,example.com,DIRECT}',
  },
  {
    key: 'append__rules',
    detail: '在规则列表末尾追加规则',
    insertText: 'append__rules:\n  - ${1:MATCH,DIRECT}',
  },
  {
    key: 'prepend__proxies',
    detail: '在节点列表开头插入节点',
    insertText:
      'prepend__proxies:\n  - name: ${1:name}\n    type: ${2:ss}\n    server: ${3:example.com}\n    port: ${4:443}',
  },
  {
    key: 'override__dns',
    detail: '整体覆盖 dns 配置',
    insertText:
      'override__dns:\n  enable: ${1:true}\n  nameserver:\n    - ${2:223.5.5.5}',
  },
  {
    key: 'filter__proxies',
    detail: '用 Lua 谓词保留节点',
    insertText: 'filter__proxies: ${1:item.type == "ss"}',
  },
  {
    key: 'filter__proxies',
    detail: 'when + merge：合并字段到匹配的节点',
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  merge:\n    ${2:udp}: ${3:true}',
  },
  {
    key: 'filter__proxies',
    detail: 'when + remove：删除匹配节点内的字段',
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  remove:\n    - ${2:udp}',
  },
  {
    key: 'filter__proxies',
    detail: 'when + expr：用 Lua 表达式改写匹配的节点',
    insertText:
      'filter__proxies:\n  when: ${1:item.type == "ss"}\n  expr: ${2:item}',
  },
]
