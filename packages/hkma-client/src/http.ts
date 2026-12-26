import { z } from 'zod';
import { HkmaError, type HkmaErrorKind } from './errors.js';
import { HKMA_BASE_URL } from './sources.js';

/** Sent on every request so the upstream can identify this client. No personal data. */
export const USER_AGENT = 'hkma-mcp/0.1.0';

/** The only origin this client will talk to, regardless of what `fetchPage` is given. */
const HKMA_ORIGIN = new URL(HKMA_BASE_URL).origin;

/** Largest response body accepted. The biggest real dataset is well under 1 MB. */
export const MAX_RESPONSE_BYTES = 5_000_000;
/** Longest single wait honoured from a Retry-After header. */
export const MAX_RETRY_AFTER_MS = 10_000;
/** Total time spent sleeping between retries before giving up. */
export const MAX_TOTAL_RETRY_WAIT_MS = 30_000;

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;

/**
 * Upstream text ends up in a hint the model reads as guidance, so it is treated
 * as untrusted: control and bidi characters become spaces, whitespace collapses,
 * and length is capped.
 */
export function sanitizeUpstreamText(value: string, max = 120): string {
  const clean = value.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Parse Retry-After (delta-seconds or HTTP date) into a bounded wait in ms. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | undefined {
  if (header === null) return undefined;
  const value = header.trim();
  let ms: number;
  if (/^\d+$/.test(value)) ms = Number(value) * 1000;
  else {
    const date = Date.parse(value);
    if (Number.isNaN(date)) return undefined;
    ms = date - now;
  }
  return Math.min(Math.max(0, ms), MAX_RETRY_AFTER_MS);
}

/**
 * HKMA wraps every response in this envelope. Note that `success` lives in
 * `header`, not in `result` — the published documentation describes a different,
 * flatter shape that the live API does not use (verified in issue #1).
 *
 * Critically, a failed call still returns **HTTP 200**, so the status code alone
 * is never enough to decide whether a call worked.
 */
export const envelopeSchema = z.object({
  header: z.object({
    success: z.boolean(),
    err_code: z.string().nullable().optional(),
    err_msg: z.string().nullable().optional(),
  }),
  result: z
    .object({
      /** Records in THIS page — not a total. The API exposes no total count. */
      datasize: z.number(),
      records: z.array(z.unknown()),
    })
    .optional(),
});

export type Envelope = z.infer<typeof envelopeSchema>;

export interface FetchOptions {
  /** Per-attempt timeout in ms. */
  timeoutMs?: number;
  /** Attempts after the first. Zero disables retrying. */
  maxRetries?: number;
  /** Base delay for exponential backoff, in ms. */
  retryBaseMs?: number;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Injected for tests so backoff does not consume real time. */
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** Largest response body to accept, in bytes. */
  maxResponseBytes?: number;
  /** Cap on the total time spent sleeping between retries. */
  maxTotalRetryWaitMs?: number;
}

export interface RawPage {
  records: unknown[];
  /** Count of records in this page, as reported by the API. */
  datasize: number;
}

const DEFAULTS = {
  timeoutMs: 10_000,
  maxRetries: 3,
  retryBaseMs: 400,
} as const;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function classifyThrown(error: unknown): { kind: HkmaErrorKind; message: string } {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return { kind: 'timeout', message: 'HKMA API did not respond in time.' };
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { kind: 'timeout', message: 'HKMA API request was aborted before it responded.' };
  }
  const detail = sanitizeUpstreamText(error instanceof Error ? error.message : String(error), 200);
  return { kind: 'network', message: `Could not reach the HKMA API: ${detail}` };
}

function hintFor(kind: HkmaErrorKind, errMsg?: string | null): string {
  switch (kind) {
    case 'timeout':
    case 'network':
    case 'upstream_unavailable':
    case 'malformed_response':
      return (
        'The HKMA public API is intermittently unavailable; this is an upstream outage, ' +
        'not a problem with the request. Tell the user the official source is not ' +
        'responding and offer to retry. Never substitute a remembered or estimated figure.'
      );
    case 'bad_request':
      return (
        'The request itself was rejected. Check the endpoint path and parameter names ' +
        'before trying again — retrying unchanged will fail identically.'
      );
    case 'api_error': {
      const safeMsg = errMsg ? sanitizeUpstreamText(errMsg) : '';
      return (
        `HKMA rejected the query${safeMsg ? ` (${safeMsg})` : ''}. The usual cause is a ` +
        'pagesize above what this endpoint allows; request a smaller page and use offset ' +
        'to read the rest.'
      );
    }
    case 'rate_limited':
      return (
        'The HKMA public API is rate limiting requests. Tell the user the official source ' +
        'is busy and to try again in a minute. Never substitute a remembered or estimated figure.'
      );
    case 'response_too_large':
      return (
        'The HKMA response was larger than this server accepts and was discarded. ' +
        'Narrow the query (smaller date range or page) rather than retrying unchanged.'
      );
    case 'schema_mismatch':
      return (
        'The API responded with an unexpected structure, which usually means the upstream ' +
        'format changed. Report that the data could not be read rather than guessing at it.'
      );
  }
}

/** Read the body, refusing to buffer more than `maxBytes`. */
async function readCappedBody(
  response: Response,
  maxBytes: number,
  url: string,
  attempt: number,
): Promise<string> {
  const tooLarge = () =>
    new HkmaError({
      kind: 'response_too_large',
      message: `HKMA API response exceeded the ${maxBytes} byte limit.`,
      agentHint: hintFor('response_too_large'),
      endpoint: url,
      httpStatus: response.status,
      attempts: attempt,
    });

  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (response.body === null) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetch one page from the HKMA API.
 *
 * Handles the three failure shapes observed in issue #1: a timeout with no
 * response at all, an HTTP 502 carrying a small HTML body from the load
 * balancer, and an HTTP 200 whose envelope reports `success: false`.
 */
export async function fetchPage(url: string, options: FetchOptions = {}): Promise<RawPage> {
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxRetries = options.maxRetries ?? DEFAULTS.maxRetries;
  const retryBaseMs = options.retryBaseMs ?? DEFAULTS.retryBaseMs;
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const maxTotalWait = options.maxTotalRetryWaitMs ?? MAX_TOTAL_RETRY_WAIT_MS;

  // Defence in depth: no caller passes a user-controlled URL today, but this is
  // the one place every outbound request goes through.
  let origin: string | undefined;
  try {
    origin = new URL(url).origin;
  } catch {
    origin = undefined;
  }
  if (origin !== HKMA_ORIGIN) {
    throw new HkmaError({
      kind: 'bad_request',
      message: 'Refused to request a URL outside the HKMA API.',
      agentHint: hintFor('bad_request'),
    });
  }

  let lastError: HkmaError | undefined;
  let waited = 0;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    let error: HkmaError;
    let retryAfterMs: number | undefined;

    try {
      const response = await doFetch(url, {
        signal: options.signal ?? AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json', 'user-agent': USER_AGENT },
        // Never follow a redirect off the HKMA host; a 3xx is reported below.
        redirect: 'manual',
      });

      // A 502 from the load balancer arrives here with an HTML body, so the body
      // must never be parsed as JSON before the status is checked.
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new HkmaError({
          kind: 'bad_request',
          message: `HKMA API answered with an unexpected redirect (HTTP ${response.status}).`,
          agentHint: hintFor('bad_request'),
          endpoint: url,
          httpStatus: response.status,
          attempts: attempt,
        });
      } else if (response.status === 429 || response.status === 408) {
        await response.body?.cancel().catch(() => undefined);
        retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
        const kind = response.status === 429 ? 'rate_limited' : 'timeout';
        error = new HkmaError({
          kind,
          message: `HKMA API returned HTTP ${response.status}.`,
          agentHint: hintFor(kind),
          endpoint: url,
          httpStatus: response.status,
          attempts: attempt,
        });
      } else if (response.status >= 500) {
        retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
        error = new HkmaError({
          kind: 'upstream_unavailable',
          message: `HKMA API returned HTTP ${response.status}.`,
          agentHint: hintFor('upstream_unavailable'),
          endpoint: url,
          httpStatus: response.status,
          attempts: attempt,
        });
      } else if (response.status >= 400) {
        throw new HkmaError({
          kind: 'bad_request',
          message: `HKMA API rejected the request with HTTP ${response.status}.`,
          agentHint: hintFor('bad_request'),
          endpoint: url,
          httpStatus: response.status,
          attempts: attempt,
        });
      } else {
        const body = await readCappedBody(response, maxBytes, url, attempt);
        let parsed: unknown;
        try {
          parsed = JSON.parse(body);
        } catch {
          // Observed in practice: HTTP 200 is not a guarantee of JSON when a proxy
          // sits in front. Surfacing "Unexpected token '<'" would tell the model nothing.
          error = new HkmaError({
            kind: 'malformed_response',
            message: 'HKMA API returned a non-JSON response, which indicates an upstream outage.',
            agentHint: hintFor('malformed_response'),
            endpoint: url,
            httpStatus: response.status,
            attempts: attempt,
          });
          throw error;
        }

        const envelope = envelopeSchema.safeParse(parsed);
        if (!envelope.success) {
          throw new HkmaError({
            kind: 'schema_mismatch',
            message: 'HKMA API response did not match the expected envelope.',
            agentHint: hintFor('schema_mismatch'),
            endpoint: url,
            attempts: attempt,
            cause: envelope.error,
          });
        }

        const { header, result } = envelope.data;
        if (!header.success) {
          const errCode = header.err_code ?? undefined;
          // A caller mistake such as an oversized pagesize must fail immediately;
          // retrying only makes the user wait longer for the same error. Every
          // api_error is therefore non-transient and thrown from the catch below.
          error = new HkmaError({
            kind: 'api_error',
            message: `HKMA API reported failure${errCode ? ` (err_code ${sanitizeUpstreamText(errCode, 20)})` : ''}.`,
            agentHint: hintFor('api_error', header.err_msg),
            endpoint: url,
            httpStatus: response.status,
            ...(errCode === undefined ? {} : { errCode: sanitizeUpstreamText(errCode, 20) }),
            attempts: attempt,
          });
          throw error;
        } else {
          return {
            records: result?.records ?? [],
            datasize: result?.datasize ?? 0,
          };
        }
      }
    } catch (thrown) {
      if (thrown instanceof HkmaError) {
        if (!thrown.isTransient) throw thrown;
        error = thrown;
      } else {
        const { kind, message } = classifyThrown(thrown);
        error = new HkmaError({
          kind,
          message,
          agentHint: hintFor(kind),
          endpoint: url,
          attempts: attempt,
          cause: thrown,
        });
      }
    }

    lastError = error;
    if (attempt <= maxRetries) {
      // Exponential backoff with jitter, so a server retrying several endpoints
      // at once does not synchronise its attempts against a struggling upstream.
      const backoff = retryBaseMs * 2 ** (attempt - 1);
      const delay = retryAfterMs ?? backoff + Math.floor(Math.random() * retryBaseMs);
      // Honour Retry-After, but never let retries run past the overall budget.
      if (waited + delay > maxTotalWait) break;
      waited += delay;
      await sleep(delay);
    }
  }

  throw (
    lastError ??
    new HkmaError({
      kind: 'network',
      message: 'HKMA API request failed for an unknown reason.',
      agentHint: hintFor('network'),
      endpoint: url,
    })
  );
}
