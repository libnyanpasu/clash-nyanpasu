import { domainRouteAlias } from './domain-route-template.js'
import template from './domain-route-template.js?raw'

type ScriptResult = { source: string } | { error: 'nodes' | 'domains' }

const reservedNodes = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'GLOBAL',
  'COMPATIBLE',
  'PASS',
  'PASS-RULE',
  domainRouteAlias,
])
const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function validNode(name: string) {
  return (
    name.length > 0 &&
    name === name.trim() &&
    !reservedNodes.has(name) &&
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(name) &&
    !/[\u2028\u2029\p{Cc}\p{Cf}]/u.test(name)
  )
}

export function createDomainRouteScript(
  entry: string,
  exit: string,
  domains: string,
): ScriptResult {
  // Only the entry name must also be representable as a MATCH rule target.
  if (
    entry === exit ||
    entry.includes(',') ||
    !validNode(entry) ||
    !validNode(exit)
  ) {
    return { error: 'nodes' }
  }

  const hosts = domains
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line.replace(/\.$/, '').replace(/[A-Z]/g, (c) => c.toLowerCase()),
    )
  if (
    hosts.length === 0 ||
    new Set(hosts).size !== hosts.length ||
    hosts.some((host) => {
      const labels = host.split('.')
      return (
        host.length > 253 ||
        labels.length < 2 ||
        !/^[a-z]/.test(labels.at(-1) ?? '') ||
        !labels.every((label) => hostLabel.test(label))
      )
    })
  ) {
    return { error: 'domains' }
  }

  return {
    source: `${template.trimEnd()}

export default function main(config) {
  return applyDomainRoute(config, ${JSON.stringify(entry)}, ${JSON.stringify(exit)}, ${JSON.stringify(hosts)})
}
`,
  }
}
