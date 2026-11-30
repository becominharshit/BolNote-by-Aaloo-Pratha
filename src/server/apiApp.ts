import express from 'express';
import { z } from 'zod';
import {
  BOLNOTE_MODEL,
  classifyGeminiFailure,
  extractChildVisitFromImageWithGemini,
  extractChildVisitWithGemini,
  getZeroKeyHttpResponse,
  isGeminiKeyConfigured,
  isGroqKeyConfigured,
  ZeroKeyStartupError,
} from './bolnoteAiCore.js';
import {
  getLanguageOption,
  isSupportedLanguageId,
  type ChildVisitDraft,
  type ReadbackMode,
  type RosterChild,
  type SupportedLanguageId,
} from '../core/types.js';

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Vercel serverless bodies cap at 4.5 MB; stay under it so we answer with JSON, not a platform 413. */
export const JSON_BODY_LIMIT = '4mb';
/** ~3 MB of decoded media expressed as base64 characters. */
export const MAX_MEDIA_BASE64_CHARS = 4_100_000;
export const MAX_TRANSCRIPT_CHARS = 1_000;
export const MAX_ROSTER_ENTRIES = 200;
export const MAX_SHORT_STRING = 100;
export const MAX_VOCAB_ENTRIES = 200;

// ---------------------------------------------------------------------------
// Request validation
// ---------------------------------------------------------------------------

const DATA_URL_PREFIX = /^\s*data:([^,]*),/i;

/** Strips a `data:...;base64,` prefix (case-insensitive) and returns the header's MIME, if any. */
export function stripDataUrlPrefix(value: string): { base64: string; headerMime?: string } {
  const match = value.match(DATA_URL_PREFIX);
  if (!match) return { base64: value.trim() };
  const headerMime = match[1].split(';')[0].trim();
  return { base64: value.slice(match[0].length).trim(), headerMime: headerMime || undefined };
}

/** `audio/webm;codecs=opus` -> `audio/webm` (lower-cased, parameters dropped). */
export function normalizeMimeType(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const base = raw.split(';')[0].trim().toLowerCase();
  return base || undefined;
}

const MIME_SHAPE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;

const shortString = z.string().max(MAX_SHORT_STRING);
const nullableNumber = z.number().nullable().optional();

const rosterEntrySchema = z
  .object({
    id: shortString.optional(),
    child_name: shortString,
    mother_name: shortString.nullable().optional(),
    age_group: z.string().max(20).optional(),
    last_weight_kg: nullableNumber,
    last_height_cm: nullableNumber,
  })
  .strip();

const rosterSchema = z.array(rosterEntrySchema).max(MAX_ROSTER_ENTRIES).optional();

/**
 * Every ChildVisitDraft field is listed (with length caps) because the server echoes the draft
 * back as `patchedDraft` and the client adopts it; dropping a field such as `sourceQueueId`
 * would break offline-queue bookkeeping. Unknown keys are stripped.
 */
const activeDraftSchema = z
  .object({
    id: shortString.optional(),
    child_name: shortString.optional(),
    mother_name: shortString.nullable().optional(),
    age_group: z.string().max(20).optional(),
    weight_kg: nullableNumber,
    height_cm: nullableNumber,
    ration_given: z.string().max(20).optional(),
    confidence: z.number().min(0).max(1).optional(),
    readback_hindi: z.string().max(1_000).optional(),
    readbackText: z.string().max(1_000).optional(),
    readbackLangCode: z.string().max(20).optional(),
    detectedLanguage: z.string().max(60).optional(),
    detectedLanguageCode: z.string().max(20).optional(),
    transcript: z.string().max(2_000).optional(),
    sourceQueueId: shortString.optional(),
    entryMode: z.enum(['voice', 'manual', 'photo']).optional(),
    sourceAudioDataUrl: z.string().max(MAX_MEDIA_BASE64_CHARS + 200).optional(),
    recordedAt: z.string().max(40).optional(),
  })
  .strip()
  .nullable()
  .optional();

const sharedOptions = {
  formOutputLanguage: z.string().max(20).optional(),
  readbackMode: z.string().max(20).optional(),
  customVocabulary: z.array(z.string().max(MAX_SHORT_STRING)).max(MAX_VOCAB_ENTRIES).optional(),
  roster: rosterSchema,
};

const tooLarge = (what: string, max: string) =>
  `${what} payload too large (max ${max}). Record a shorter note or retake the photo.`;

export const extractRequestSchema = z
  .object({
    audioBase64: z.string().max(MAX_MEDIA_BASE64_CHARS + 200, tooLarge('Audio', '~3 MB')).optional(),
    mimeType: z.string().max(100).optional(),
    transcript: z
      .string()
      .max(MAX_TRANSCRIPT_CHARS, `Transcript too long (max ${MAX_TRANSCRIPT_CHARS} characters).`)
      .optional(),
    language: z.string().max(20).optional(),
    activeDraft: activeDraftSchema,
    ...sharedOptions,
  })
  .strip();

export const extractImageRequestSchema = z
  .object({
    imageBase64: z.string().max(MAX_MEDIA_BASE64_CHARS + 200, tooLarge('Image', '~3 MB')).optional(),
    mimeType: z.string().max(100).optional(),
    ...sharedOptions,
  })
  .strip();

class RequestValidationError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'RequestValidationError';
  }
}

/** Turns zod issues into one short, client-safe sentence (field path + rule, no input echoed). */
function describeZodError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request body.';
  const path = issue.path.length > 0 ? issue.path.join('.') : 'body';
  return `Invalid request: ${path} — ${issue.message}`;
}

function parseFormOutputLanguage(raw: unknown): SupportedLanguageId {
  return isSupportedLanguageId(raw) ? raw : 'en';
}

function parseReadbackMode(raw: unknown): ReadbackMode {
  if (raw === 'match_spoken') return 'match_spoken';
  return isSupportedLanguageId(raw) ? raw : 'match_spoken';
}

function parseCustomVocabulary(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => item.trim()).filter(Boolean).slice(0, 60);
}

/** Validates and normalizes an /api/extract body; throws RequestValidationError on bad input. */
export function parseExtractRequest(body: unknown) {
  const parsed = extractRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new RequestValidationError('INVALID_REQUEST', describeZodError(parsed.error));
  }
  const data = parsed.data;

  // Group A: tolerate full data URLs from older clients / queued clips.
  const stripped = data.audioBase64 !== undefined ? stripDataUrlPrefix(data.audioBase64) : undefined;
  const audioBase64 = stripped?.base64 ? stripped.base64 : undefined;
  if (audioBase64 && audioBase64.length > MAX_MEDIA_BASE64_CHARS) {
    throw new RequestValidationError('INVALID_REQUEST', tooLarge('Audio', '~3 MB'));
  }

  const declaredMime = normalizeMimeType(data.mimeType) ?? normalizeMimeType(stripped?.headerMime);
  if (declaredMime !== undefined && (!MIME_SHAPE.test(declaredMime) || !declaredMime.startsWith('audio/'))) {
    throw new RequestValidationError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Only audio recordings are accepted on this endpoint (audio/*).'
    );
  }

  const transcript = data.transcript?.trim() ? data.transcript : undefined;
  if (!audioBase64 && !transcript) {
    throw new RequestValidationError('EMPTY_INPUT', 'Please provide an audio clip or spoken transcript.');
  }

  return {
    audioBase64,
    mimeType: audioBase64 ? declaredMime ?? 'audio/webm' : declaredMime,
    transcript,
    language: data.language?.trim() ? getLanguageOption(data.language).id : undefined,
    formOutputLanguage: parseFormOutputLanguage(data.formOutputLanguage),
    readbackMode: parseReadbackMode(data.readbackMode),
    customVocabulary: parseCustomVocabulary(data.customVocabulary),
    roster: (data.roster ?? []) as RosterChild[],
    activeDraft: (data.activeDraft ?? null) as ChildVisitDraft | null,
  };
}

/** Validates and normalizes an /api/extract-image body; throws RequestValidationError on bad input. */
export function parseExtractImageRequest(body: unknown) {
  const parsed = extractImageRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new RequestValidationError('INVALID_REQUEST', describeZodError(parsed.error));
  }
  const data = parsed.data;

  const stripped = data.imageBase64 !== undefined ? stripDataUrlPrefix(data.imageBase64) : undefined;
  const imageBase64 = stripped?.base64 ?? '';
  if (!imageBase64) {
    throw new RequestValidationError(
      'EMPTY_IMAGE',
      'Please upload or capture a clear photo of the scale or register.'
    );
  }
  if (imageBase64.length > MAX_MEDIA_BASE64_CHARS) {
    throw new RequestValidationError('INVALID_REQUEST', tooLarge('Image', '~3 MB'));
  }

  const declaredMime = normalizeMimeType(data.mimeType) ?? normalizeMimeType(stripped?.headerMime);
  if (declaredMime !== undefined && (!MIME_SHAPE.test(declaredMime) || !declaredMime.startsWith('image/'))) {
    throw new RequestValidationError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Only photos are accepted on this endpoint (image/*).'
    );
  }

  return {
    imageBase64,
    mimeType: declaredMime ?? 'image/jpeg',
    formOutputLanguage: parseFormOutputLanguage(data.formOutputLanguage),
    readbackMode: parseReadbackMode(data.readbackMode),
    customVocabulary: parseCustomVocabulary(data.customVocabulary),
    roster: (data.roster ?? []) as RosterChild[],
  };
}

// ---------------------------------------------------------------------------
// Rate limiting (Upstash Redis / Vercel KV REST — no native dependencies)
// ---------------------------------------------------------------------------

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the current window resets. */
  resetSec: number;
}

export interface RateLimiter {
  check(key: string): Promise<RateLimitDecision>;
}

export interface RestRateLimiterOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  warn?: (message: string) => void;
}

/**
 * Fixed-window limiter over the Upstash/Vercel KV REST pipeline API (INCR + EXPIRE NX).
 * Credentials come only from the environment. With no credentials (local dev, tests,
 * zero-key mode) it allows every request and warns once. On a Redis/network failure it
 * fails open, so an outage of the limiter never takes extraction down with it.
 */
export function createRestRateLimiter(options: RestRateLimiterOptions = {}): RateLimiter {
  const env = options.env ?? process.env;
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '').trim();
  const max = Math.max(1, Number.parseInt(env.RATE_LIMIT_MAX ?? '', 10) || 30);
  const windowSec = Math.max(1, Number.parseInt(env.RATE_LIMIT_WINDOW_SEC ?? '', 10) || 60);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 1_000;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  let warnedDisabled = false;
  let warnedFailure = false;

  return {
    async check(key: string): Promise<RateLimitDecision> {
      const nowMs = now();
      const windowIndex = Math.floor(nowMs / (windowSec * 1000));
      const resetSec = Math.max(1, Math.ceil(((windowIndex + 1) * windowSec * 1000 - nowMs) / 1000));

      if (!url || !token) {
        if (!warnedDisabled) {
          warnedDisabled = true;
          warn(
            '[BolNote rate-limit] UPSTASH_REDIS_REST_URL/TOKEN (or KV_REST_API_URL/TOKEN) not set — rate limiting disabled.'
          );
        }
        return { allowed: true, limit: max, remaining: max, resetSec };
      }

      const redisKey = `bolnote:rl:${key}:${windowIndex}`;
      try {
        const res = await fetchImpl(`${url}/pipeline`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify([
            ['INCR', redisKey],
            ['EXPIRE', redisKey, String(windowSec), 'NX'],
          ]),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`rate-limit store responded ${res.status}`);
        const payload = (await res.json()) as Array<{ result?: unknown; error?: unknown }>;
        const count = Number(payload?.[0]?.result);
        if (!Number.isFinite(count)) throw new Error('rate-limit store returned no counter');
        return { allowed: count <= max, limit: max, remaining: Math.max(0, max - count), resetSec };
      } catch (err: unknown) {
        if (!warnedFailure) {
          warnedFailure = true;
          warn(
            `[BolNote rate-limit] store unavailable, failing open: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return { allowed: true, limit: max, remaining: max, resetSec };
      }
    },
  };
}

/** Client IP: first hop of x-forwarded-for (set by Vercel), then x-real-ip, then the socket. */
export function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  if (first) return first.slice(0, 64);
  const realIp = req.headers['x-real-ip'];
  const real = (Array.isArray(realIp) ? realIp[0] : realIp)?.trim();
  if (real) return real.slice(0, 64);
  return (req.socket?.remoteAddress ?? 'unknown').slice(0, 64);
}

function rateLimitMiddleware(limiter: RateLimiter, routeKey: string): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const decision = await limiter.check(`${routeKey}:${getClientIp(req)}`);
      res.setHeader('RateLimit-Limit', String(decision.limit));
      res.setHeader('RateLimit-Remaining', String(decision.remaining));
      res.setHeader('RateLimit-Reset', String(decision.resetSec));
      if (!decision.allowed) {
        res.setHeader('Retry-After', String(decision.resetSec));
        res.status(429).json({
          code: 'RATE_LIMITED',
          error: `Too many requests. Please wait ${decision.resetSec} seconds and try again.`,
        });
        return;
      }
    } catch (err: unknown) {
      console.error('[BolNote rate-limit] unexpected limiter error, allowing request', err);
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Error handling (C-2: log everything server-side, return only safe text)
// ---------------------------------------------------------------------------

function sendValidationError(res: express.Response, err: RequestValidationError): void {
  res.status(400).json({ code: err.code, error: err.message });
}

function handleExtractionError(res: express.Response, err: unknown, routeTag: string): void {
  if (err instanceof ZeroKeyStartupError) {
    res.status(err.httpStatus).json(err.payload);
    return;
  }

  // Full detail (message + stack + upstream payload) stays in server logs only.
  console.error(routeTag, err);

  switch (classifyGeminiFailure(err)) {
    case 'auth':
      res.status(401).json({
        code: 'API_KEY_INVALID',
        error:
          'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in your environment variables.',
      });
      return;
    case 'transient':
      res.status(503).json({
        code: 'AI_UNAVAILABLE',
        error: 'The AI service is temporarily unavailable or overloaded. Please retry shortly.',
      });
      return;
    case 'invalid_input':
      res.status(400).json({
        code: 'INVALID_MEDIA',
        error: 'The recording or photo could not be processed (invalid or corrupted media).',
      });
      return;
    default:
      res.status(502).json({
        code: 'EXTRACTION_FAILED',
        error: 'AI extraction failed unexpectedly. Please retry or fill the visit manually.',
      });
  }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export interface ApiAppDeps {
  extractVisit?: typeof extractChildVisitWithGemini;
  extractImage?: typeof extractChildVisitFromImageWithGemini;
  isKeyConfigured?: () => boolean;
  rateLimiter?: RateLimiter;
}

export function createApiApp(deps: ApiAppDeps = {}): express.Express {
  const extractVisit = deps.extractVisit ?? extractChildVisitWithGemini;
  const extractImage = deps.extractImage ?? extractChildVisitFromImageWithGemini;
  const isKeyConfigured = deps.isKeyConfigured ?? isGeminiKeyConfigured;
  const rateLimiter = deps.rateLimiter ?? createRestRateLimiter();

  const app = express();

  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'BolNote',
      model: BOLNOTE_MODEL,
      apiKeyConfigured: isGeminiKeyConfigured(),
      groqConfigured: isGroqKeyConfigured(),
    });
  });

  app.post('/api/extract', rateLimitMiddleware(rateLimiter, 'extract'), async (req, res, next) => {
    if (!isKeyConfigured()) {
      const zeroKey = getZeroKeyHttpResponse();
      res.status(zeroKey.statusCode).json(zeroKey.body);
      return;
    }

    let input: ReturnType<typeof parseExtractRequest>;
    try {
      input = parseExtractRequest(req.body);
    } catch (err: unknown) {
      if (err instanceof RequestValidationError) {
        sendValidationError(res, err);
        return;
      }
      next(err);
      return;
    }

    try {
      const result = await extractVisit(input);
      res.json(result);
    } catch (err: unknown) {
      handleExtractionError(res, err, '[BolNote /api/extract]');
    }
  });

  app.post('/api/extract-image', rateLimitMiddleware(rateLimiter, 'extract-image'), async (req, res, next) => {
    if (!isKeyConfigured()) {
      const zeroKey = getZeroKeyHttpResponse();
      res.status(zeroKey.statusCode).json(zeroKey.body);
      return;
    }

    let input: ReturnType<typeof parseExtractImageRequest>;
    try {
      input = parseExtractImageRequest(req.body);
    } catch (err: unknown) {
      if (err instanceof RequestValidationError) {
        sendValidationError(res, err);
        return;
      }
      next(err);
      return;
    }

    try {
      const result = await extractImage(input);
      res.json(result);
    } catch (err: unknown) {
      handleExtractionError(res, err, '[BolNote /api/extract-image]');
    }
  });

  // Body-parser and any unexpected errors: JSON only, never Express's HTML page or a stack trace.
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const type = err && typeof err === 'object' ? (err as { type?: unknown }).type : undefined;
      if (type === 'entity.too.large') {
        res.status(413).json({
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Request payload too large (max 4 MB). Record a shorter note or retake the photo.',
        });
        return;
      }
      if (type === 'entity.parse.failed') {
        res.status(400).json({ code: 'INVALID_JSON', error: 'Request body is not valid JSON.' });
        return;
      }
      console.error('[BolNote api] unhandled error', err);
      res.status(500).json({ code: 'INTERNAL_ERROR', error: 'Unexpected server error. Please retry.' });
    }
  );

  return app;
}
