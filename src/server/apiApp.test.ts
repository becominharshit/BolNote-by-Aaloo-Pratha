import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  createApiApp,
  createRestRateLimiter,
  MAX_MEDIA_BASE64_CHARS,
  normalizeMimeType,
  stripDataUrlPrefix,
  type ApiAppDeps,
  type RateLimiter,
} from './apiApp.js';
import type { AiToolResult } from '../core/types.js';

const OK_RESULT = {
  tool: 'ask_clarification',
  args: { reason: 'stub', prompt_hindi: 'stub' },
  guardrails: [],
} as unknown as AiToolResult;

const allowAll: RateLimiter = {
  check: async () => ({ allowed: true, limit: 30, remaining: 29, resetSec: 60 }),
};

interface Calls {
  visit: Array<Record<string, unknown>>;
  image: Array<Record<string, unknown>>;
}

async function withServer(
  deps: ApiAppDeps,
  run: (base: string, calls: Calls) => Promise<void>
): Promise<void> {
  const calls: Calls = { visit: [], image: [] };
  const app = createApiApp({
    isKeyConfigured: () => true,
    rateLimiter: allowAll,
    extractVisit: async (req) => {
      calls.visit.push(req as unknown as Record<string, unknown>);
      return OK_RESULT;
    },
    extractImage: async (req) => {
      calls.image.push(req as unknown as Record<string, unknown>);
      return OK_RESULT;
    },
    ...deps,
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, calls);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, text, json, headers: res.headers };
}

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
};

test('helpers: normalizeMimeType drops codec params; stripDataUrlPrefix is case-insensitive', () => {
  assert.equal(normalizeMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeMimeType(' Audio/MP4 ; codecs="mp4a.40.2"'), 'audio/mp4');
  assert.equal(normalizeMimeType(undefined), undefined);
  assert.deepEqual(stripDataUrlPrefix('  DATA:audio/webm;codecs=opus;base64,GkXf'), {
    base64: 'GkXf',
    headerMime: 'audio/webm',
  });
  assert.deepEqual(stripDataUrlPrefix('GkXf'), { base64: 'GkXf' });
});

test('/api/extract rejects non-audio mimeType (image/png, application/pdf) with 400', async () => {
  await withServer({}, async (base, calls) => {
    for (const mimeType of ['image/png', 'application/pdf', 'text/html;charset=utf-8', 'audio']) {
      const r = await post(base, '/api/extract', { audioBase64: 'GkXfo59C', mimeType });
      assert.equal(r.status, 400, `${mimeType} should be rejected`);
      assert.equal(r.json?.code, 'UNSUPPORTED_MEDIA_TYPE');
    }
    // A data URL whose header claims a PDF is rejected too
    const viaHeader = await post(base, '/api/extract', { audioBase64: 'data:application/pdf;base64,JVBERi0=' });
    assert.equal(viaHeader.status, 400);
    assert.equal(calls.visit.length, 0, 'extractor must not run for rejected input');
  });
});

test('/api/extract normalizes audio/webm;codecs=opus -> audio/webm and strips data URL prefixes', async () => {
  await withServer({}, async (base, calls) => {
    const r1 = await post(base, '/api/extract', {
      audioBase64: 'GkXfo59C',
      mimeType: 'audio/webm;codecs=opus',
    });
    assert.equal(r1.status, 200);
    assert.equal(calls.visit[0].mimeType, 'audio/webm');
    assert.equal(calls.visit[0].audioBase64, 'GkXfo59C');

    // Legacy queued clip: full data URL, no separate mimeType, upper-case scheme
    const r2 = await post(base, '/api/extract', { audioBase64: 'DATA:audio/webm;codecs=opus;base64,GkXfo59C' });
    assert.equal(r2.status, 200);
    assert.equal(calls.visit[1].audioBase64, 'GkXfo59C');
    assert.equal(calls.visit[1].mimeType, 'audio/webm');

    // Transcript-only still works and gets no mime type
    const r3 = await post(base, '/api/extract', { transcript: 'Aarav wajan 8 kilo' });
    assert.equal(r3.status, 200);
    assert.equal(calls.visit[2].mimeType, undefined);
  });
});

test('/api/extract rejects oversized transcript, audio, and roster with 400', async () => {
  await withServer({}, async (base, calls) => {
    const longTranscript = await post(base, '/api/extract', { transcript: 'a'.repeat(1_001) });
    assert.equal(longTranscript.status, 400);
    assert.match(String(longTranscript.json?.error), /Transcript too long/);

    const okTranscript = await post(base, '/api/extract', { transcript: 'a'.repeat(1_000) });
    assert.equal(okTranscript.status, 200);

    const bigAudio = await post(base, '/api/extract', {
      audioBase64: 'A'.repeat(MAX_MEDIA_BASE64_CHARS + 1),
      mimeType: 'audio/webm',
    });
    assert.equal(bigAudio.status, 400);
    assert.match(String(bigAudio.json?.error), /payload too large/i);

    const roster = Array.from({ length: 201 }, (_, i) => ({
      id: `c${i}`,
      child_name: `Child ${i}`,
      mother_name: 'Sunita',
      age_group: '6m-3y',
    }));
    const bigRoster = await post(base, '/api/extract', { transcript: 'Aarav', roster });
    assert.equal(bigRoster.status, 400);

    const longName = await post(base, '/api/extract', {
      transcript: 'Aarav',
      roster: [{ child_name: 'x'.repeat(101), mother_name: 'Sunita' }],
    });
    assert.equal(longName.status, 400);

    assert.equal(calls.visit.length, 1, 'only the valid 1,000-char transcript reached the extractor');
  });
});

test('C-2: roster [null] returns a clean 400 instead of leaking "Cannot read properties"', async () => {
  await withServer({}, async (base, calls) => {
    const r = await post(base, '/api/extract', { transcript: 'Aarav wajan 8 kilo', roster: [null] });
    assert.equal(r.status, 400);
    assert.equal(r.json?.code, 'INVALID_REQUEST');
    assert.doesNotMatch(r.text, /Cannot read properties/);
    assert.doesNotMatch(r.text, /at .*\.(ts|js):\d+/, 'no stack trace');
    assert.equal(calls.visit.length, 0);

    const badDraft = await post(base, '/api/extract', {
      transcript: 'Nahi, wajan 8.2',
      activeDraft: { child_name: 'x'.repeat(500) },
    });
    assert.equal(badDraft.status, 400);
  });
});

test('activeDraft keeps every ChildVisitDraft field (patchedDraft round-trip) and strips unknown keys', async () => {
  await withServer({}, async (base, calls) => {
    const draft = {
      id: 'draft-1',
      child_name: 'Aarav',
      mother_name: null,
      age_group: '6m-3y',
      weight_kg: 8.5,
      height_cm: null,
      ration_given: 'THR',
      confidence: 0.9,
      readback_hindi: 'Aarav, wajan 8.5',
      sourceQueueId: 'queue-123',
      entryMode: 'manual',
      sourceAudioDataUrl: 'data:audio/webm;base64,GkXf',
      recordedAt: '2026-11-30T10:00:00.000Z',
      injected: 'ignore me',
    };
    const r = await post(base, '/api/extract', { transcript: 'Nahi, wajan 8.2', activeDraft: draft });
    assert.equal(r.status, 200);
    const passed = calls.visit[0].activeDraft as Record<string, unknown>;
    assert.equal(passed.sourceQueueId, 'queue-123');
    assert.equal(passed.entryMode, 'manual');
    assert.equal(passed.sourceAudioDataUrl, 'data:audio/webm;base64,GkXf');
    assert.equal(passed.injected, undefined);
  });
});

test('C-2: unexpected extractor errors are logged server-side but never echoed to the client', async () => {
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    await withServer(
      {
        extractVisit: async () => {
          throw new TypeError("Cannot read properties of null (reading 'child_name')");
        },
      },
      async (base) => {
        const r = await post(base, '/api/extract', { transcript: 'Aarav' });
        assert.equal(r.status, 502);
        assert.equal(r.json?.code, 'EXTRACTION_FAILED');
        assert.doesNotMatch(r.text, /Cannot read properties|child_name|TypeError/);
      }
    );
    await withServer(
      {
        extractVisit: async () => {
          throw Object.assign(new Error('Invalid value at contents[0] (TYPE_BYTES), Base64 decoding failed'), {
            status: 400,
          });
        },
      },
      async (base) => {
        const r = await post(base, '/api/extract', { audioBase64: 'GkXf', mimeType: 'audio/webm' });
        assert.equal(r.status, 400);
        assert.equal(r.json?.code, 'INVALID_MEDIA');
        assert.doesNotMatch(r.text, /contents\[0\]|TYPE_BYTES/);
      }
    );
  } finally {
    console.error = original;
  }
  assert.ok(logged.length >= 2, 'raw errors were logged server-side');
});

test('body over 4 MB returns JSON 413, and malformed JSON returns JSON 400 (no HTML error page)', async () => {
  await withServer({}, async (base) => {
    const huge = await quietly(() =>
      post(base, '/api/extract', { audioBase64: 'A'.repeat(4_300_000), mimeType: 'audio/webm' })
    );
    assert.equal(huge.status, 413);
    assert.equal(huge.json?.code, 'PAYLOAD_TOO_LARGE');
    assert.match(String(huge.json?.error), /payload too large/i);

    const broken = await post(base, '/api/extract', '{"transcript": ');
    assert.equal(broken.status, 400);
    assert.equal(broken.json?.code, 'INVALID_JSON');
    assert.doesNotMatch(broken.text, /<html|SyntaxError|at JSON\.parse/i);
  });
});

test('/api/extract-image rejects non-image mimeType with 400 and still accepts photos', async () => {
  await withServer({}, async (base, calls) => {
    for (const mimeType of ['application/pdf', 'audio/webm', 'text/plain']) {
      const r = await post(base, '/api/extract-image', { imageBase64: '/9j/4AAQ', mimeType });
      assert.equal(r.status, 400, `${mimeType} should be rejected`);
      assert.equal(r.json?.code, 'UNSUPPORTED_MEDIA_TYPE');
    }
    const empty = await post(base, '/api/extract-image', { mimeType: 'image/jpeg' });
    assert.equal(empty.status, 400);
    assert.equal(empty.json?.code, 'EMPTY_IMAGE');

    const big = await post(base, '/api/extract-image', {
      imageBase64: 'A'.repeat(MAX_MEDIA_BASE64_CHARS + 1),
      mimeType: 'image/jpeg',
    });
    assert.equal(big.status, 400);

    const badRoster = await post(base, '/api/extract-image', {
      imageBase64: '/9j/4AAQ',
      mimeType: 'image/jpeg',
      roster: [null],
    });
    assert.equal(badRoster.status, 400);
    assert.doesNotMatch(badRoster.text, /Cannot read properties/);

    const ok = await post(base, '/api/extract-image', {
      imageBase64: 'data:image/jpeg;base64,/9j/4AAQ',
      mimeType: 'image/jpeg; q=0.82',
    });
    assert.equal(ok.status, 200);
    assert.equal(calls.image.length, 1);
    assert.equal(calls.image[0].imageBase64, '/9j/4AAQ');
    assert.equal(calls.image[0].mimeType, 'image/jpeg');
  });
});

test('zero-key contract is preserved: 503 key_not_set before validation', async () => {
  await withServer({ isKeyConfigured: () => false }, async (base) => {
    const r = await post(base, '/api/extract', { transcript: 'Aarav' });
    assert.equal(r.status, 503);
    assert.equal(r.json?.status, 'key_not_set');
  });
});

test('rate limiter: 429 with clean JSON, keyed on the first x-forwarded-for hop', async () => {
  const seenKeys: string[] = [];
  let count = 0;
  const limiter: RateLimiter = {
    check: async (key) => {
      seenKeys.push(key);
      count += 1;
      return { allowed: count <= 2, limit: 2, remaining: Math.max(0, 2 - count), resetSec: 42 };
    },
  };
  await withServer({ rateLimiter: limiter }, async (base, calls) => {
    const headers = { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' };
    assert.equal((await post(base, '/api/extract', { transcript: 'Aarav' }, headers)).status, 200);
    assert.equal((await post(base, '/api/extract-image', { imageBase64: '/9j/', mimeType: 'image/jpeg' }, headers)).status, 200);
    const limited = await post(base, '/api/extract', { transcript: 'Aarav' }, headers);
    assert.equal(limited.status, 429);
    assert.equal(limited.json?.code, 'RATE_LIMITED');
    assert.equal(limited.headers.get('retry-after'), '42');
    assert.equal(calls.visit.length, 1);
  });
  assert.deepEqual(seenKeys, ['extract:203.0.113.7', 'extract-image:203.0.113.7', 'extract:203.0.113.7']);
});

test('REST rate limiter: Upstash pipeline INCR/EXPIRE, blocks over the limit, env-only credentials', async () => {
  const requests: Array<{ url: string; auth: string | null; body: unknown }> = [];
  let counter = 0;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url),
      auth: new Headers(init?.headers).get('authorization'),
      body: JSON.parse(String(init?.body)),
    });
    counter += 1;
    return new Response(JSON.stringify([{ result: counter }, { result: 1 }]), { status: 200 });
  }) as typeof fetch;

  const limiter = createRestRateLimiter({
    env: {
      UPSTASH_REDIS_REST_URL: 'https://example-redis.upstash.io/',
      UPSTASH_REDIS_REST_TOKEN: 'test-token',
      RATE_LIMIT_MAX: '2',
      RATE_LIMIT_WINDOW_SEC: '60',
    },
    fetchImpl: fakeFetch,
    now: () => 120_000,
  });
  assert.equal((await limiter.check('extract:1.2.3.4')).allowed, true);
  assert.equal((await limiter.check('extract:1.2.3.4')).allowed, true);
  const third = await limiter.check('extract:1.2.3.4');
  assert.equal(third.allowed, false);
  assert.equal(third.remaining, 0);

  assert.equal(requests[0].url, 'https://example-redis.upstash.io/pipeline');
  assert.equal(requests[0].auth, 'Bearer test-token');
  assert.deepEqual(requests[0].body, [
    ['INCR', 'bolnote:rl:extract:1.2.3.4:2'],
    ['EXPIRE', 'bolnote:rl:extract:1.2.3.4:2', '60', 'NX'],
  ]);

  // Vercel KV variable names work too
  const kvLimiter = createRestRateLimiter({
    env: { KV_REST_API_URL: 'https://kv.example', KV_REST_API_TOKEN: 'kv-token' },
    fetchImpl: fakeFetch,
  });
  await kvLimiter.check('k');
  assert.equal(requests.at(-1)?.url, 'https://kv.example/pipeline');
  assert.equal(requests.at(-1)?.auth, 'Bearer kv-token');
});

test('REST rate limiter degrades gracefully: no env = allow + one warning; store failure = fail open', async () => {
  const warnings: string[] = [];
  const disabled = createRestRateLimiter({ env: {}, warn: (m) => warnings.push(m) });
  for (let i = 0; i < 3; i++) {
    assert.equal((await disabled.check('extract:x')).allowed, true);
  }
  assert.equal(warnings.length, 1, 'warns exactly once');
  assert.match(warnings[0], /rate limiting disabled/);

  const failing = createRestRateLimiter({
    env: { UPSTASH_REDIS_REST_URL: 'https://down.example', UPSTASH_REDIS_REST_TOKEN: 't' },
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch,
    warn: (m) => warnings.push(m),
  });
  assert.equal((await failing.check('extract:x')).allowed, true);
  assert.equal((await failing.check('extract:x')).allowed, true);
  assert.equal(warnings.length, 2, 'store failure warns once');
});
