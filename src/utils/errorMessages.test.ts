import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiRequestError,
  classifySyncError,
  formatFriendlySyncError,
  readApiResponse,
  SYNC_ERROR_MESSAGES,
} from './errorMessages';

function fakeResponse(status: number, body: string) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

test('transient errors (429, 503, timeouts, offline) are retryable with calm busy/timeout copy', () => {
  assert.deepEqual(classifySyncError(new ApiRequestError(429, 'EXTRACTION_FAILED', 'Too many requests')), {
    kind: 'retryable',
    message: SYNC_ERROR_MESSAGES.busy,
    status: 429,
  });
  assert.equal(classifySyncError('HTTP 503 EXTRACTION_FAILED: model overloaded').kind, 'retryable');
  assert.equal(formatFriendlySyncError('HTTP 503: anything'), SYNC_ERROR_MESSAGES.busy);
  assert.equal(
    formatFriendlySyncError('Extraction timed out after 20 seconds. Tap "Save to Offline Queue Instead"'),
    SYNC_ERROR_MESSAGES.timeout
  );
  assert.equal(formatFriendlySyncError('HTTP 504: gateway'), SYNC_ERROR_MESSAGES.timeout);
  assert.equal(formatFriendlySyncError(new TypeError('Failed to fetch')), SYNC_ERROR_MESSAGES.offline);
  assert.equal(classifySyncError(new TypeError('Failed to fetch')).kind, 'retryable');
  assert.equal(formatFriendlySyncError(''), SYNC_ERROR_MESSAGES.busy);
});

test('permanent errors (400, 413, invalid input) get actionable copy instead of "AI server busy"', () => {
  assert.deepEqual(
    classifySyncError(new ApiRequestError(413, 'NON_JSON_RESPONSE', 'Server returned a non-JSON response')),
    { kind: 'permanent', message: SYNC_ERROR_MESSAGES.tooLarge, status: 413 }
  );
  assert.equal(
    formatFriendlySyncError('HTTP 400 EMPTY_INPUT: Please provide an audio clip'),
    SYNC_ERROR_MESSAGES.unreadable
  );
  // The original voice bug: Gemini rejected malformed base64 and the server wrapped it as a 502.
  const base64Failure =
    "HTTP 502 EXTRACTION_FAILED: Invalid value at 'contents[0].parts[1].inline_data.data' (TYPE_BYTES), Base64 decoding failed";
  assert.deepEqual(classifySyncError(base64Failure), {
    kind: 'permanent',
    message: SYNC_ERROR_MESSAGES.unreadable,
    status: 502,
  });
});

test('502 is no longer blanket-mapped to "busy": a generic 502 is a retryable server error', () => {
  const generic = classifySyncError('HTTP 502 EXTRACTION_FAILED: fetch failed');
  assert.equal(generic.kind, 'retryable');
  assert.equal(generic.message, SYNC_ERROR_MESSAGES.serverError);
  assert.equal(
    formatFriendlySyncError('HTTP 502 EXTRACTION_FAILED: The model is overloaded'),
    SYNC_ERROR_MESSAGES.busy
  );
});

test('config errors (missing / invalid key) are flagged as config', () => {
  assert.equal(classifySyncError('HTTP 503 GEMINI_API_KEY_NOT_SET: GEMINI_API_KEY not set').kind, 'config');
  assert.equal(formatFriendlySyncError('HTTP 503: GEMINI_API_KEY not set'), SYNC_ERROR_MESSAGES.keyNotSet);
  assert.equal(formatFriendlySyncError('HTTP 401 API_KEY_INVALID: bad key'), SYNC_ERROR_MESSAGES.keyInvalid);
});

test('formatting is idempotent for messages already stored on queue items', () => {
  for (const message of Object.values(SYNC_ERROR_MESSAGES)) {
    assert.equal(formatFriendlySyncError(message), message);
  }
  assert.equal(formatFriendlySyncError('HTTP 418 TEAPOT: Custom hint'), 'Custom hint');
});

test('readApiResponse turns a non-JSON 413 (Vercel payload too large) into a structured error, not a SyntaxError', async () => {
  const parsed = await readApiResponse(
    fakeResponse(413, 'Request Entity Too Large\nFUNCTION_PAYLOAD_TOO_LARGE')
  );
  assert.equal(parsed.ok, false);
  assert.equal(parsed.status, 413);
  assert.equal(parsed.code, 'NON_JSON_RESPONSE');
  assert.equal(parsed.body, null);
  assert.ok(parsed.snippet.startsWith('Request Entity Too Large'));
  assert.ok(parsed.error instanceof ApiRequestError);
  assert.equal(parsed.error?.status, 413);
  assert.equal(formatFriendlySyncError(parsed.error), SYNC_ERROR_MESSAGES.tooLarge);
});

test('readApiResponse handles JSON errors, JSON success, and unreadable 200 bodies', async () => {
  const jsonError = await readApiResponse(
    fakeResponse(502, '{"code":"EXTRACTION_FAILED","error":"Base64 decoding failed"}')
  );
  assert.equal(jsonError.ok, false);
  assert.equal(jsonError.code, 'EXTRACTION_FAILED');
  assert.equal(jsonError.error?.message, 'HTTP 502 EXTRACTION_FAILED: Base64 decoding failed');

  const keyNotSet = await readApiResponse(
    fakeResponse(503, '{"status":"key_not_set","message":"GEMINI_API_KEY not set"}')
  );
  assert.equal(keyNotSet.code, 'GEMINI_API_KEY_NOT_SET');
  assert.equal(classifySyncError(keyNotSet.error).kind, 'config');

  const success = await readApiResponse(fakeResponse(200, '{"tool":"log_child_visit"}'));
  assert.equal(success.ok, true);
  assert.deepEqual(success.body, { tool: 'log_child_visit' });
  assert.equal(success.error, undefined);

  const htmlOk = await readApiResponse(fakeResponse(200, '<!doctype html><html></html>'));
  assert.equal(htmlOk.ok, false);
  assert.equal(htmlOk.code, 'NON_JSON_RESPONSE');
  assert.equal(classifySyncError(htmlOk.error).kind, 'retryable');
});
