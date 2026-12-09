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

/** Applies to every directive. */
export const OVERLAY_COMMON_NOTES =
  '前缀和点分路径在匹配前会转为小写，路径以 `.` 分隔。任何一条指令失败都只记录一条警告并跳过，不会中断整个 Overlay。'

export const OVERLAY_DIRECTIVE_DOCS: Record<OverlayDirective, DirectiveDoc> = {
  prepend: {
    title: '前置插入',
    semantics: [
      '把值中的元素插入到目标数组的**开头**。',
      '- 值必须是数组，否则跳过；',
      '- 目标路径必须已存在且是数组，否则跳过，**不会**创建目标。',
    ].join('\n'),
    example: 'prepend__rules:\n  - DOMAIN-SUFFIX,example.com,DIRECT',
  },
  append: {
    title: '后置追加',
    semantics: [
      '把值中的元素追加到目标数组的**末尾**。',
      '- 值必须是数组，否则跳过；',
      '- 目标路径必须已存在且是数组，否则跳过，**不会**创建目标。',
    ].join('\n'),
    example: 'append__rules:\n  - MATCH,DIRECT',
  },
  override: {
    title: '整体覆盖',
    semantics: [
      '用值**整体替换**已存在的目标，不做合并（直接写字段名的裸键才会深合并）。',
      '- 目标路径必须已存在，否则跳过，**不会**创建缺失的路径。',
    ].join('\n'),
    example: 'override__dns:\n  enable: true\n  nameserver:\n    - 223.5.5.5',
  },
  filter: {
    title: '过滤并改写数组元素',
    semantics: [
      '逐个处理目标数组的元素，目标必须已存在且是数组，否则跳过。值可以是：',
      '- **字符串**：Lua 谓词，`item` 是当前元素，结果为真则保留。求值出错时该元素被**移除**并记录警告；',
      '- **对象**：`when`（Lua 谓词，出错视为假，元素保持不变）加一个动作，按 `expr` → `override` → `merge`（必须是映射）→ `remove`（必须是数组）的顺序选用第一个有效的动作，都没有则跳过；缺少 `when` 也跳过；',
      '- **数组**：由上述元素组成，依次多轮处理。',
      '',
      '动作作用于满足 `when` 的元素：`expr` 用 Lua 表达式的结果替换元素（出错则保留原元素）；`override` 用字面值替换；`merge` 深合并到元素（元素不是映射则保留）；`remove` 删除元素内的键（点路径，仅对映射元素）或下标（整数，仅对数组元素）。',
    ].join('\n'),
    example:
      'filter__proxies:\n  when: item.type == "ss"\n  merge:\n    udp: true',
  },
}

export const FILTER_WHEN_DOC =
  '一条 **Lua 表达式**，`item` 是当前数组元素，结果为真的元素才会执行动作。求值出错时视为假，元素保持不变。\n\n例如：`item.type == "ss"`、`string.find(item.name, "HK") ~= nil`。'

export const FILTER_EXPR_DOC =
  '一条 **Lua 表达式**，`item` 是当前元素，其结果会**替换**该元素（可以是表）。求值出错时保留原元素。\n\n例如：`item.name`（把元素改为其名字）。'

export const FILTER_PREDICATE_DOC =
  '一条 **Lua 谓词**，`item` 是当前数组元素，结果为真则保留。求值出错时该元素会被**移除**。\n\n例如：`item.name ~= "DIRECT"`。'

export const FILTER_OVERRIDE_DOC =
  '用该值**字面替换**满足 `when` 的元素，不经过 Lua 求值。'

export const FILTER_MERGE_DOC =
  '把该映射**深合并**进满足 `when` 的元素：已有的键递归合并，缺失的键插入。元素不是映射时保留原元素。'

export const FILTER_REMOVE_DOC =
  '删除满足 `when` 的元素内的内容：字符串是点路径（仅对映射元素，路径不存在则跳过），整数是数组下标（仅对数组元素）。'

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
