export function normalizeVersion(version?: string): string | undefined {
  if (!version || version === 'Not Found') return undefined
  return version
}

export function isValidVersion(version?: string): version is string {
  return Boolean(version && /^[A-Za-z0-9._+-]+$/.test(version))
}
