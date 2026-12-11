/**
 * Result bookkeeping and the PASS/FAIL table printed by the OpenWrt podman E2E harness.
 */

export type CheckStatus = 'PASS' | 'FAIL' | 'SKIP'

export interface CheckResult {
  name: string
  status: CheckStatus
  /** Failure reason or skip reason; empty for a pass. */
  detail: string
}

/** Thrown by a check that cannot run in this environment; reported as SKIP, not FAIL. */
export class CheckSkipped extends Error {}

export function skip(reason: string): never {
  throw new CheckSkipped(reason)
}

/** Results of every check, per release, in execution order. */
export type ReleaseResults = ReadonlyMap<string, readonly CheckResult[]>

/** Renders one row per check and one column per release; a check absent from a release shows `-`. */
export function formatResultTable(results: ReleaseResults): string {
  const releases = [...results.keys()]
  const names: string[] = []
  for (const list of results.values()) {
    for (const result of list) {
      if (!names.includes(result.name)) names.push(result.name)
    }
  }
  const nameWidth = Math.max(
    'check'.length,
    ...names.map((name) => name.length),
  )
  const columnWidth = Math.max(4, ...releases.map((release) => release.length))
  const row = (name: string, cells: string[]) =>
    `${name.padEnd(nameWidth)}  ${cells.map((cell) => cell.padEnd(columnWidth)).join('  ')}`.trimEnd()
  const lines = [
    row('check', releases),
    row(
      '-'.repeat(nameWidth),
      releases.map(() => '-'.repeat(columnWidth)),
    ),
  ]
  for (const name of names) {
    lines.push(
      row(
        name,
        releases.map(
          (release) =>
            results.get(release)?.find((result) => result.name === name)
              ?.status ?? '-',
        ),
      ),
    )
  }
  return lines.join('\n')
}

/** Failure and skip reasons and the notes of passing checks, one line each. */
export function formatDetails(results: ReleaseResults): string {
  const lines: string[] = []
  for (const [release, list] of results) {
    for (const result of list) {
      if (result.detail === '') continue
      lines.push(
        `[${release}] ${result.status} ${result.name}: ${result.detail}`,
      )
    }
  }
  return lines.join('\n')
}

export function countByStatus(
  results: ReleaseResults,
): Record<CheckStatus, number> {
  const counts: Record<CheckStatus, number> = { PASS: 0, FAIL: 0, SKIP: 0 }
  for (const list of results.values()) {
    for (const result of list) counts[result.status]++
  }
  return counts
}

export function hasFailures(results: ReleaseResults): boolean {
  return countByStatus(results).FAIL > 0
}
