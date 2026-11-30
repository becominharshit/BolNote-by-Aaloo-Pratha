/**
 * Maps raw upstream API, rate-limit, or timeout errors into concise bilingual worker guidance.
 *
 * Errors are split into three kinds so the worker knows whether trying again can help:
 * - retryable: busy / rate-limited / timed out / offline / server hiccup. Retry or queue it.
 * - permanent: this input will never work as-is (too large, unreadable, invalid). Change it.
 * - config:    the deployment is misconfigured (key missing/invalid). Fill manually, tell a supervisor.
 */

export type SyncErrorKind = 'retryable' | 'permanent' | 'config';

export interface ClassifiedSyncError {
  kind: SyncErrorKind;
  message: string;
  status?: number;
}

export const SYNC_ERROR_MESSAGES = {
  busy: 'AI is busy right now — tap Retry, or save to Offline Queue / AI व्यस्त है, थोड़ी देर में दोबारा कोशिश करें',
  timeout:
    'AI took too long to reply — tap Retry, or save to Offline Queue / जवाब में देर हुई, दोबारा कोशिश करें',
  offline:
    'No internet connection — save to Offline Queue and sync later / इंटरनेट नहीं है, ऑफ़लाइन कतार में सेव करें',
  serverError:
    'Something went wrong on the AI server — tap Retry or Fill Manually / सर्वर में दिक्कत है, दोबारा कोशिश करें',
  tooLarge:
    'This recording or photo is too large to upload — record a shorter note or Fill Manually / फ़ाइल बहुत बड़ी है, छोटा नोट रिकॉर्ड करें',
  unreadable:
    'This note could not be read — record again, retake the photo, or Fill Manually / नोट पढ़ा नहीं जा सका, दोबारा रिकॉर्ड करें',
  keyNotSet: 'GEMINI_API_KEY not set — tap Fill Manually / कुंजी सेट नहीं है, मैन्युअल भरें',
  keyInvalid:
    'AI key is not valid — tell your supervisor and use Fill Manually / AI कुंजी मान्य नहीं है, मैन्युअल भरें',
} as const;

const KIND_BY_MESSAGE: Record<string, SyncErrorKind> = {
  [SYNC_ERROR_MESSAGES.busy]: 'retryable',
  [SYNC_ERROR_MESSAGES.timeout]: 'retryable',
  [SYNC_ERROR_MESSAGES.offline]: 'retryable',
  [SYNC_ERROR_MESSAGES.serverError]: 'retryable',
  [SYNC_ERROR_MESSAGES.tooLarge]: 'permanent',
  [SYNC_ERROR_MESSAGES.unreadable]: 'permanent',
  [SYNC_ERROR_MESSAGES.keyNotSet]: 'config',
  [SYNC_ERROR_MESSAGES.keyInvalid]: 'config',
};

/** A failed BolNote API call, carrying the HTTP status and server error code. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, code: string | undefined, detail: string) {
    super(`HTTP ${status}${code ? ` ${code}` : ''}: ${detail}`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export interface ParsedApiResponse {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
  code?: string;
  /** First 200 characters of the raw body, for debugging logs. */
  snippet: string;
  error?: ApiRequestError;
}

/**
 * Reads a fetch Response without trusting it to be JSON. Vercel answers oversized bodies
 * with a plain-text/HTML 413 (and gateways can do the same for 502/504), which made
 * `res.json()` throw a bare SyntaxError that hid the real status.
 */
export async function readApiResponse(
  res: Pick<Response, 'ok' | 'status' | 'text'>
): Promise<ParsedApiResponse> {
  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }

  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  const body =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  const snippet = text.slice(0, 200);

  if (res.ok && body) {
    return { ok: true, status: res.status, body, snippet };
  }

  let code: string | undefined;
  if (!body) {
    code = 'NON_JSON_RESPONSE';
  } else if (typeof body.code === 'string') {
    code = body.code;
  } else if (body.status === 'key_not_set') {
    code = 'GEMINI_API_KEY_NOT_SET';
  }

  const serverDetail = body ? body.message ?? body.error : undefined;
  const detail =
    typeof serverDetail === 'string' && serverDetail.trim()
      ? serverDetail.trim()
      : body
        ? 'Request failed'
        : 'Server returned a non-JSON response';

  return {
    ok: false,
    status: res.status,
    body,
    code,
    snippet,
    error: new ApiRequestError(res.status, code, detail),
  };
}

const PERMANENT_INPUT_PATTERN =
  /INVALID_ARGUMENT|invalid value|base64 decoding|malformed|corrupt|unsupported (mime|media|file|audio|image)|EMPTY_INPUT|EMPTY_IMAGE|media data is empty/i;
const TOO_LARGE_PATTERN = /payload too large|request entity too large|FUNCTION_PAYLOAD_TOO_LARGE|entity\.too\.large/i;
const TIMEOUT_PATTERN = /timed? ?out|AbortError|ETIMEDOUT|DEADLINE_EXCEEDED|budget .* exhausted/i;
const RATE_LIMIT_PATTERN = /\b429\b|rate.?limit|quota|RESOURCE_EXHAUSTED|too many requests/i;
const BUSY_PATTERN = /UNAVAILABLE|overloaded|high demand|\bbusy\b|temporarily unavailable/i;
// Note: no bare "offline" here: the app's own copy mentions the "Offline Queue".
const CLIENT_NETWORK_PATTERN = /failed to fetch|fetch failed|NetworkError|network|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|Load failed/i;

function extractStatus(input: unknown, text: string): number | undefined {
  if (input instanceof ApiRequestError) return input.status;
  const match = text.match(/\bHTTP (\d{3})\b/);
  return match ? Number(match[1]) : undefined;
}

function toText(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return input.trim();
  if (input instanceof Error) return input.message.trim();
  return String(input).trim();
}

/** Classifies an error (Error object or stored message string) into a kind + worker message. */
export function classifySyncError(input?: unknown): ClassifiedSyncError {
  const text = toText(input);
  if (!text) {
    return { kind: 'retryable', message: SYNC_ERROR_MESSAGES.busy };
  }

  // Already formatted (e.g. stored on a queue item and formatted again on render).
  const known = KIND_BY_MESSAGE[text];
  if (known) return { kind: known, message: text };

  const status = extractStatus(input, text);
  const withStatus = (kind: SyncErrorKind, message: string): ClassifiedSyncError =>
    status === undefined ? { kind, message } : { kind, message, status };

  if (/GEMINI_API_KEY not set|key_not_set|GEMINI_API_KEY_NOT_SET/i.test(text)) {
    return withStatus('config', SYNC_ERROR_MESSAGES.keyNotSet);
  }
  if (status === 401 || status === 403 || /API_KEY_INVALID/i.test(text)) {
    return withStatus('config', SYNC_ERROR_MESSAGES.keyInvalid);
  }
  if (status === 413 || TOO_LARGE_PATTERN.test(text)) {
    return withStatus('permanent', SYNC_ERROR_MESSAGES.tooLarge);
  }
  if (status === 408 || status === 504 || TIMEOUT_PATTERN.test(text)) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.timeout);
  }
  // A network failure with no HTTP status happened on the worker's device.
  if (status === undefined && CLIENT_NETWORK_PATTERN.test(text)) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.offline);
  }
  if (status === 429 || RATE_LIMIT_PATTERN.test(text)) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.busy);
  }
  if (status === 400 || status === 422 || PERMANENT_INPUT_PATTERN.test(text)) {
    return withStatus('permanent', SYNC_ERROR_MESSAGES.unreadable);
  }
  if (status === 503 || BUSY_PATTERN.test(text)) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.busy);
  }
  if (status !== undefined && status >= 500) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.serverError);
  }
  if (/NON_JSON_RESPONSE/.test(text)) {
    return withStatus('retryable', SYNC_ERROR_MESSAGES.serverError);
  }

  // Unknown, non-HTTP message (e.g. a local validation hint): show it without the HTTP prefix.
  return withStatus('permanent', text.replace(/^HTTP \d{3}(?: [A-Z_]+)?: /, ''));
}

export function formatFriendlySyncError(input?: unknown): string {
  return classifySyncError(input).message;
}
