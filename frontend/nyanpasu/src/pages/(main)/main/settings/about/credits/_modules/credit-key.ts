import type { CreditPackage } from './use-open-source-credits'

/**
 * A package's address within its source: Cargo can ship several versions of
 * one crate, so the version is part of it.
 */
export function creditKey({ name, version }: CreditPackage) {
  return version ? `${name}@${version}` : name
}
