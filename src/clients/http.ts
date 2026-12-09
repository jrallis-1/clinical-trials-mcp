/** Minimal JSON-over-HTTP helper shared by the upstream clients. */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly source: string,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export class NotFoundError extends UpstreamError {
  constructor(message: string, source: string) {
    super(message, 404, source);
    this.name = "NotFoundError";
  }
}

export interface HttpOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Retries for 429 / 5xx / network errors. */
  retries?: number;
}

const USER_AGENT = "clinical-trials-mcp/0.1";

export async function getJson<T>(url: string, source: string, opts: HttpOptions = {}): Promise<T> {
  const doFetch = opts.fetch ?? fetch;
  const retries = opts.retries ?? 1;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await doFetch(url, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      });
      if (res.status === 404) {
        throw new NotFoundError(`${source}: not found`, source);
      }
      if (res.status === 429 || res.status >= 500) {
        lastError = new UpstreamError(`${source}: HTTP ${res.status}`, res.status, source);
        if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new UpstreamError(`${source}: HTTP ${res.status} ${body}`, res.status, source);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      lastError = err; // network error or timeout: retry
    }
  }
  if (lastError instanceof UpstreamError) throw lastError;
  throw new UpstreamError(`${source}: request failed (${String(lastError)})`, 0, source);
}
