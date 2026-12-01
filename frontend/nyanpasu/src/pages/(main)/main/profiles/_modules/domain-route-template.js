// This module is embedded as editable source in a local JavaScript transform.
export const domainRouteAlias = 'Domain route via two proxies'

export function applyDomainRoute(config, entryName, exitName, domains) {
  const rules = config.rules ?? []
  const proxies = config.proxies ?? []
  const groups = config['proxy-groups'] ?? []

  // Mihomo folds case and replaces underscores in outbound option keys.
  function canonical(key) {
    return key.toLowerCase().replaceAll('_', '-')
  }

  function hasUnambiguousNames(list) {
    return (
      Array.isArray(list) &&
      list.every(
        (item) =>
          item &&
          typeof item.name === 'string' &&
          Object.keys(item).every(
            (key) => canonical(key) !== 'name' || key === 'name',
          ),
      )
    )
  }

  function standaloneProxy(name) {
    const matches = proxies.filter((proxy) => proxy.name === name)
    if (matches.length !== 1 || groups.some((group) => group.name === name))
      return undefined
    const proxy = matches[0]
    if (
      !['http', 'socks5'].includes(proxy.type) ||
      Object.keys(proxy).some(
        (key) =>
          ['dialer-proxy', 'connect-via'].includes(canonical(key)) ||
          (canonical(key) === 'type' && key !== 'type'),
      )
    ) {
      return undefined
    }
    return proxy
  }

  function canAddProxy(group) {
    return Object.entries(group).every(([key, value]) => {
      const option = canonical(key)
      if (option === 'proxies' || option === 'use') {
        const expands = option === 'proxies' ? 'GLOBAL' : 'default'
        return Array.isArray(value) && !value.includes(expands)
      }
      return (
        !['include-all', 'include-all-proxies'].includes(option) ||
        value === false ||
        value === 0 ||
        value === 'false'
      )
    })
  }

  function ruleFields(rule) {
    // Mihomo trims only ASCII spaces. Other whitespace can be part of a name.
    return rule.split(',').map((field) => {
      let start = 0
      let end = field.length
      while (field[start] === ' ') start++
      while (end > start && field[end - 1] === ' ') end--
      return field.slice(start, end)
    })
  }

  function targetsGlobal(rule) {
    if (typeof rule !== 'string' || !rule.includes('GLOBAL')) return false
    const fields = ruleFields(rule)
    switch (fields[0].toUpperCase()) {
      case 'MATCH':
        return fields[1] === 'GLOBAL'
      case 'SUB-RULE':
        // The target names a table. Check the policies in those tables below.
        return false
      case 'AND':
      case 'OR':
      case 'NOT':
      case 'DOMAIN-REGEX':
      case 'PROCESS-NAME-REGEX':
      case 'PROCESS-PATH-REGEX':
        // These payloads can contain commas. Their final field is the target.
        return fields.at(-1) === 'GLOBAL'
      default:
        return fields[2] === 'GLOBAL'
    }
  }

  // Keep invalid rule representations invalid for the core to diagnose.
  if (!Array.isArray(rules)) return config
  const fallback = rules.findIndex(
    (rule) => typeof rule === 'string' && /^\s*(?:MATCH|FINAL)\s*,/i.test(rule),
  )
  const fields = fallback < 0 ? [] : ruleFields(rules[fallback])
  const compatible =
    fallback === rules.length - 1 &&
    (fields.length === 2 ||
      (fields.length === 3 && fields[2] === 'no-resolve')) &&
    fields[0].toUpperCase() === 'MATCH' &&
    fields[1] === entryName &&
    !rules.some(targetsGlobal) &&
    Object.values(config['sub-rules'] ?? {}).every(
      (table) => Array.isArray(table) && !table.some(targetsGlobal),
    ) &&
    hasUnambiguousNames(proxies) &&
    hasUnambiguousNames(groups) &&
    !proxies.some((node) => node.name === domainRouteAlias) &&
    !groups.some((group) => group.name === domainRouteAlias) &&
    groups.every(canAddProxy)
  const entry = compatible && standaloneProxy(entryName)
  const exit = entry && standaloneProxy(exitName)
  const inserted = []
  for (const domain of domains) {
    if (exit) {
      inserted.push(
        `AND,((NETWORK,TCP),(DOMAIN,${domain})),${domainRouteAlias}`,
      )
    }
    // Also catches UDP and a chain skipped by the core.
    inserted.push(`DOMAIN,${domain},REJECT`)
  }

  if (!exit) {
    console.warn(
      'Two-hop domain routing is unavailable. Selected fallback domains are rejected.',
    )
  }
  const index = fallback < 0 ? rules.length : fallback
  const result = {
    ...config,
    rules: [...rules.slice(0, index), ...inserted, ...rules.slice(index)],
  }
  if (exit) {
    result.proxies = [
      ...proxies,
      {
        ...exit,
        name: domainRouteAlias,
        'dialer-proxy': entryName,
        udp: false,
      },
    ]
  }
  return result
}
