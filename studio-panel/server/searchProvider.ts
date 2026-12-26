/**
 * Bounded HTTPS search adapter implementing SearchPort for Research Scout.
 *
 * Clean Architecture boundary (Humble Object):
 * - Performs outbound HTTP I/O only to an operator-configured public HTTPS endpoint.
 * - Never follows redirects, never fetches result links, and never retries per stage.
 */

import { hasDuplicateJsonKeys, isAllowedPublicHttpsUrl, type SearchHit } from './researchPolicy.js';
import { defaultClock, type ClockPort, type SearchPort, type SearchStageResult } from './researchScout.js';

export const MAX_SEARCH_RESPONSE_BYTES = 65_536; // 64 KiB

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface SearchProviderOptions {
  /** Operator-configured fixed HTTPS Google-compatible search endpoint. */
  readonly endpoint?: string;
  /** Optional API key appended only to the fixed configured endpoint. */
  readonly apiKey?: string;
  /** Optional custom search engine ID (cx) appended only to the fixed configured endpoint. */
  readonly searchEngineId?: string;
  readonly clock?: ClockPort;
  readonly fetchFn?: FetchLike;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const parsedLen = Number(contentLength);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, reason: 'Search response exceeded 64 KiB limit' };
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    const byteLen = Buffer.byteLength(text, 'utf8');
    if (byteLen > maxBytes) {
      return { ok: false, reason: 'Search response exceeded 64 KiB limit' };
    }
    return { ok: true, text };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'Search response exceeded 64 KiB limit' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return { ok: true, text: decoder.decode(merged) };
  } catch {
    return { ok: false, reason: 'Search response was not valid UTF-8' };
  }
}

export class HttpSearchProvider implements SearchPort {
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly searchEngineId: string;
  private readonly clock: ClockPort;
  private readonly fetchFn: FetchLike;

  constructor(options: SearchProviderOptions = {}) {
    this.endpoint = (options.endpoint ?? '').trim();
    this.apiKey = (options.apiKey ?? '').trim();
    this.searchEngineId = (options.searchEngineId ?? '').trim();
    this.clock = options.clock ?? defaultClock;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  }

  private buildRequestUrl(query: string): URL | null {
    if (!this.endpoint) return null;
    if (!isAllowedPublicHttpsUrl(this.endpoint, 'google')) return null;
    try {
      const url = new URL(this.endpoint);
      url.searchParams.set('q', query);
      if (this.apiKey) url.searchParams.set('key', this.apiKey);
      if (this.searchEngineId) url.searchParams.set('cx', this.searchEngineId);
      return url;
    } catch {
      return null;
    }
  }

  async search(query: string, deadlineMs: number, signal?: AbortSignal): Promise<SearchStageResult> {
    if (signal?.aborted) {
      return { ok: false, errorCode: 'TIMEOUT', message: 'Search cancelled' };
    }

    const requestUrl = this.buildRequestUrl(query);
    if (!requestUrl) {
      return {
        ok: false,
        errorCode: 'UNAVAILABLE',
        message: 'No valid public HTTPS search adapter is configured',
      };
    }

    const remainingMs = deadlineMs - this.clock.monotonicMs();
    if (remainingMs <= 0) {
      return { ok: false, errorCode: 'TIMEOUT', message: 'Search stage deadline exceeded' };
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, remainingMs);

    const onCallerAbort = () => controller.abort();
    if (signal) {
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      // Single attempt per stage; never follow redirects to untrusted destinations.
      const response = await this.fetchFn(requestUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        return { ok: true, hits: [] };
      }
      if (response.status === 401 || response.status === 403) {
        return { ok: false, errorCode: 'DENIED', message: 'Search provider rejected credentials' };
      }
      if (response.status === 429) {
        return { ok: false, errorCode: 'RATE_LIMIT', message: 'Search provider quota exceeded' };
      }
      if (response.status === 408) {
        return { ok: false, errorCode: 'TIMEOUT', message: 'Search provider timed out' };
      }
      if (!response.ok) {
        return { ok: true, hits: [] };
      }

      const body = await readBoundedText(response, MAX_SEARCH_RESPONSE_BYTES);
      if (!body.ok) {
        return { ok: true, hits: [] };
      }
      if (hasDuplicateJsonKeys(body.text)) {
        return { ok: true, hits: [] };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(body.text);
      } catch {
        return { ok: true, hits: [] };
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: true, hits: [] };
      }
      const items = (parsed as { items?: unknown }).items;
      if (!Array.isArray(items)) {
        return { ok: true, hits: [] };
      }

      const hits: SearchHit[] = [];
      for (const raw of items) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        if (typeof item.link !== 'string') continue;
        hits.push({
          link: item.link,
          title: typeof item.title === 'string' ? item.title : '',
          snippet: typeof item.snippet === 'string' ? item.snippet : '',
        });
      }
      return { ok: true, hits };
    } catch {
      if (signal?.aborted) {
        return { ok: false, errorCode: 'TIMEOUT', message: 'Search cancelled' };
      }
      if (timedOut || this.clock.monotonicMs() >= deadlineMs) {
        return { ok: false, errorCode: 'TIMEOUT', message: 'Search stage timed out' };
      }
      return { ok: false, errorCode: 'INTERNAL', message: 'Search transport error' };
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }
}

export function createSearchProviderFromEnv(clock?: ClockPort): HttpSearchProvider {
  return new HttpSearchProvider({
    endpoint: process.env.RESEARCH_SEARCH_ENDPOINT || '',
    apiKey: process.env.RESEARCH_SEARCH_API_KEY || '',
    searchEngineId: process.env.RESEARCH_SEARCH_CX || '',
    clock,
  });
}
