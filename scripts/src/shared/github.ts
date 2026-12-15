export function getGitHubToken(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const token = env['GITHUB_TOKEN']?.trim() || env['GH_TOKEN']?.trim()
  return token || undefined
}

export function isGitHubApiUrl(url: string): boolean {
  try {
    return new URL(url).hostname === 'api.github.com'
  } catch {
    return false
  }
}

export function buildGitHubApiHeaders(
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'clash-nyanpasu',
  }
  const token = getGitHubToken(env)
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}
