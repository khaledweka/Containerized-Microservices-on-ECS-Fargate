import { UpstreamError } from './errors';

export interface HttpClientOptions {
  timeoutMs: number;
  retries: number;
  backoffMs: number;
}

const DEFAULT_OPTIONS: Pick<HttpClientOptions, 'timeoutMs' | 'backoffMs'> = {
  timeoutMs: 2000,
  backoffMs: 200,
};
const DEFAULT_RETRIES = 2;
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE']);

export interface ServiceResponse<T> {
  status: number;
  body: T | null;
}

/**
 * Service-to-service call with timeout and bounded exponential backoff.
 * Retries network errors and 5xx only; 4xx is returned to the caller unchanged.
 * Non-idempotent methods (POST) are not retried by default, so a retry cannot duplicate side effects.
 */
export async function callService<T>(
  url: string,
  init: RequestInit = {},
  options: Partial<HttpClientOptions> = {},
): Promise<ServiceResponse<T>> {
  const method = (init.method ?? 'GET').toUpperCase();
  const retriable = IDEMPOTENT_METHODS.has(method);
  const { timeoutMs, retries, backoffMs } = {
    ...DEFAULT_OPTIONS,
    retries: retriable ? DEFAULT_RETRIES : 0,
    ...options,
  };

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (response.status < 500) {
        return { status: response.status, body: await readBody<T>(response) };
      }
    } catch {
      // network error or timeout: fall through to backoff and retry
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, backoffMs * 2 ** attempt));
    }
  }

  throw new UpstreamError(`${url} unavailable after ${retries + 1} attempts`);
}

/** Empty bodies (for example 202 Accepted with no content) are valid and return null. */
async function readBody<T>(response: Response): Promise<T | null> {
  const text = await response.text();
  return text.length > 0 ? (JSON.parse(text) as T) : null;
}
