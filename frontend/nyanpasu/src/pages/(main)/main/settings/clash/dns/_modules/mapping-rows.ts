import type { OneOrMany } from '@nyanpasu/rpc/types'

/**
 * One `key: value` row as typed. The settings hold a mapping, which cannot
 * hold a repeated key or a half-typed list, so the rows keep both.
 */
export type MappingRow = {
  id: number
  key: string
  value: OneOrMany
  text: string
}

/** `a, b` as typed, kept as one entry or a list of them. */
export const parseOneOrMany = (text: string): OneOrMany => {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  return parts.length === 1 ? parts[0] : parts
}

const formatOneOrMany = (value: OneOrMany): string =>
  Array.isArray(value) ? value.join(', ') : value

export const rowsFromEntries = (
  entries: Record<string, OneOrMany>,
): MappingRow[] =>
  Object.entries(entries as Record<string, OneOrMany>).map(
    ([key, value], id) => ({ id, key, value, text: formatOneOrMany(value) }),
  )

export const entriesFromRows = (rows: MappingRow[]) =>
  Object.fromEntries(rows.map(({ key, value }) => [key.trim(), value]))

/** The rows whose key an earlier row already has. */
export const duplicateRowIds = (rows: MappingRow[]) => {
  const seen = new Set<string>()
  const duplicates = new Set<number>()

  for (const { id, key } of rows) {
    const name = key.trim()

    if (seen.has(name)) {
      duplicates.add(id)
    }

    seen.add(name)
  }

  return duplicates
}
