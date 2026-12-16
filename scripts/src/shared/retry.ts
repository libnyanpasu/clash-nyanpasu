import { setTimeout as sleep } from 'node:timers/promises'

export class RetryError extends Error {
  constructor(cause: unknown, attempts: number) {
    super(`Retrying exceeded the maxAttempts (${attempts}).`, { cause })
    this.name = 'RetryError'
  }
}

export interface RetryOptions {
  maxAttempts?: number
  isRetriable?: (error: unknown) => boolean
  minTimeoutMs?: number
  maxTimeoutMs?: number
  random?: () => number
  delay?: (milliseconds: number) => Promise<void>
}

const DEFAULT_MIN_TIMEOUT_MS = 1000
const DEFAULT_MAX_TIMEOUT_MS = 60000
const MULTIPLIER = 2

/**
 * Run `fn` until it succeeds, waiting with jittered exponential backoff
 * between attempts. A non-retriable error is thrown as is; running out of
 * attempts throws a RetryError that carries the last error as its cause.
 */
export async function retry<T>(
  fn: () => Promise<T> | T,
  {
    maxAttempts = 5,
    isRetriable = () => true,
    minTimeoutMs = DEFAULT_MIN_TIMEOUT_MS,
    maxTimeoutMs = DEFAULT_MAX_TIMEOUT_MS,
    random = Math.random,
    delay = (milliseconds) => sleep(milliseconds),
  }: RetryOptions = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (!isRetriable(error)) throw error
      if (attempt + 1 >= maxAttempts) throw new RetryError(error, maxAttempts)

      const backoff = Math.min(
        maxTimeoutMs,
        minTimeoutMs * MULTIPLIER ** attempt,
      )
      await delay((1 - random()) * backoff)
    }
  }
}
