import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import {
  applyFieldPatch,
  buildHindiReadback,
  evaluateWhoGuardrails,
  normalizeName,
  parseNullableNumber,
  sanitizeAgeGroup,
  sanitizeRation,
} from '../core/guardrails.js';
import type {
  AgeGroup,
  AiToolResult,
  ChildVisitDraft,
  ExtractionSource,
  RationType,
  RosterChild,
  SupportedLangCode,
  VisitFieldName,
} from '../core/types.js';

export const BOLNOTE_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

export type BolnoteModelId = (typeof BOLNOTE_FALLBACK_MODELS)[number];

export const BOLNOTE_MODEL: BolnoteModelId = BOLNOTE_FALLBACK_MODELS[0];

export const ZERO_KEY_HTTP_STATUS = 503 as const;

export interface ZeroKeyErrorPayload {
  status: 'key_not_set';
  message: 'GEMINI_API_KEY not set';
}

export class ZeroKeyStartupError extends Error {
  public readonly httpStatus = ZERO_KEY_HTTP_STATUS;
  public readonly code = 'GEMINI_API_KEY_NOT_SET' as const;
  public readonly payload: ZeroKeyErrorPayload = {
    status: 'key_not_set',
    message: 'GEMINI_API_KEY not set',
  };

  constructor() {
    super('GEMINI_API_KEY not set');
    this.name = 'ZeroKeyStartupError';
  }
}

export function getZeroKeyHttpResponse(): {
  statusCode: typeof ZERO_KEY_HTTP_STATUS;
  body: ZeroKeyErrorPayload;
} {
  return {
    statusCode: ZERO_KEY_HTTP_STATUS,
    body: {
      status: 'key_not_set',
      message: 'GEMINI_API_KEY not set',
    },
  };
}

export const BOLNOTE_SYSTEM_INSTRUCTION = `You are the Voice-AI extraction engine for BolNote, an offline-first voice notebook for Indian Anganwadi workers and ASHAs logging child growth and ration visits for Poshan Tracker.
INPUT: You will receive a short spoken audio clip (or transcript) in Hindi, Hinglish, or regional Indian accents (Haryanvi, Bhojpuri, Chhattisgarhi, Marathi, Tamil, Odia) mixed with English units like kilo, kg, cm, height, weight, ration, THR, or HCM. You may also receive the centre's existing child roster and the currently active draft record.
YOUR JOB:
1. Decide which tool to call:
- Call \`log_child_visit\` when the worker records a new child visit.
- Call \`patch_visit_field\` when the worker is correcting a single field on the active draft (e.g., 'Nahi, wajan 8.2 kilo hai').
- Call \`ask_clarification\` ONLY if the audio is unintelligible noise or completely missing the child's name.
2. EXTRACTION RULES:
- Normalize spoken Indian numbers and fractions into decimals: 'saadhe aath' -> 8.5, 'paune saat' -> 6.75, 'sawa nau' -> 9.25, 'bahattar' -> 72.
- Map ration mentions strictly to one of: 'THR', 'HCM', 'NONE', or 'UNKNOWN'.
- Never guess or invent missing numbers. If height or weight is not spoken, set it to null.
- Preserve exact spoken numbers even if they sound unusually high or low (so the WHO guardrail can catch and warn the worker cleanly).
- Provide a \`confidence\` score from 0.0 to 1.0 and \`readback_hindi\`: a short polite Hindi confirmation ending with 'Sahi hai?'.`;

export const logChildVisitDeclaration: FunctionDeclaration = {
  name: 'log_child_visit',
  description:
    'Log a new child growth and ration visit spoken by the Anganwadi worker or ASHA for Poshan Tracker.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      child_name: {
        type: Type.STRING,
        description: "Child's first or full name as spoken.",
      },
      mother_name: {
        type: Type.STRING,
        nullable: true,
        description: "Mother's name if spoken; otherwise null.",
      },
      age_group: {
        type: Type.STRING,
        enum: ['0-6m', '6m-3y', '3y-6y', 'unknown'],
        description: 'Poshan Tracker age bracket: 0-6m, 6m-3y, 3y-6y, or unknown.',
      },
      weight_kg: {
        type: Type.NUMBER,
        nullable: true,
        description:
          'Weight in kilograms normalized to decimal. Preserve exact spoken value even if out of WHO bounds. Set null if not spoken.',
      },
      height_cm: {
        type: Type.NUMBER,
        nullable: true,
        description:
          'Height or length in centimeters normalized to decimal. Preserve exact spoken value even if out of WHO bounds. Set null if not spoken.',
      },
      ration_given: {
        type: Type.STRING,
        enum: ['THR', 'HCM', 'NONE', 'UNKNOWN'],
        description:
          'Ration category strictly mapped to THR (Take Home Ration), HCM (Hot Cooked Meal), NONE, or UNKNOWN.',
      },
      confidence: {
        type: Type.NUMBER,
        description: 'Extraction confidence score between 0.0 and 1.0.',
      },
      readback_hindi: {
        type: Type.STRING,
        description: "Short polite Hindi confirmation ending with 'Sahi hai?' or 'सही है?'.",
      },
    },
    required: ['child_name', 'age_group', 'ration_given', 'confidence', 'readback_hindi'],
  },
};

export const patchVisitFieldDeclaration: FunctionDeclaration = {
  name: 'patch_visit_field',
  description:
    'Correct a single field on the currently active child visit draft when the worker speaks a correction.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      field: {
        type: Type.STRING,
        enum: ['child_name', 'mother_name', 'age_group', 'weight_kg', 'height_cm', 'ration_given'],
        description: 'The exact draft field to update.',
      },
      new_value: {
        type: Type.STRING,
        description:
          'The normalized new value as a string (e.g., "8.2" for weight_kg, "Sunita Devi" for mother_name, "HCM" for ration_given).',
      },
      readback_hindi: {
        type: Type.STRING,
        description: "Short polite Hindi confirmation of the change ending with 'Sahi hai?'.",
      },
    },
    required: ['field', 'new_value', 'readback_hindi'],
  },
};

export const askClarificationDeclaration: FunctionDeclaration = {
  name: 'ask_clarification',
  description:
    'Request clarification ONLY when the audio is unintelligible noise or completely missing the child name (and not a valid patch on an active draft).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Short explanation of why clarification is needed.',
      },
      prompt_hindi: {
        type: Type.STRING,
        description: 'Polite short Hindi prompt asking the worker to repeat clearly.',
      },
    },
    required: ['reason', 'prompt_hindi'],
  },
};

export const BOLNOTE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  logChildVisitDeclaration,
  patchVisitFieldDeclaration,
  askClarificationDeclaration,
];

const PLACEHOLDER_API_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'your_google_ai_studio_key_here',
  'YOUR_GEMINI_API_KEY',
]);

export function isGeminiKeyConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  return key.length > 0 && !PLACEHOLDER_API_KEYS.has(key);
}

export interface ResilientGeminiOptions {
  models?: readonly string[];
  retryDelayMs?: number;
  requestTimeoutMs?: number;
  maxTransientRetriesPerModel?: number;
  generateContent?: (params: GenerateContentParameters) => Promise<GenerateContentResponse>;
}

interface ErrorDetails {
  status?: number;
  message: string;
}

function inspectError(err: unknown): ErrorDetails {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const nestedError =
      record.error && typeof record.error === 'object'
        ? (record.error as Record<string, unknown>)
        : undefined;

    const rawStatus =
      record.status ?? record.statusCode ?? record.code ?? nestedError?.code ?? nestedError?.status;
    const numericStatus =
      typeof rawStatus === 'number'
        ? rawStatus
        : typeof rawStatus === 'string' && /^\d{3}$/.test(rawStatus)
          ? Number(rawStatus)
          : undefined;

    const messageParts = [
      err instanceof Error ? err.message : '',
      typeof record.message === 'string' ? record.message : '',
      typeof record.status === 'string' ? record.status : '',
      typeof nestedError?.message === 'string' ? nestedError.message : '',
      typeof nestedError?.status === 'string' ? nestedError.status : '',
    ].filter(Boolean);

    return {
      status: numericStatus,
      message: messageParts.join(' | '),
    };
  }

  return { message: String(err ?? '') };
}

export function isAuthGeminiError(err: unknown): boolean {
  const { status, message } = inspectError(err);
  if (status === 401 || status === 403) return true;
  return /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED|invalid api key/i.test(message);
}

export function isModelNotFoundError(err: unknown): boolean {
  const { status, message } = inspectError(err);
  if (status === 404) return true;
  return /\b404\b|NOT_FOUND|model.*not found|is not found/i.test(message);
}

export function isUnsupportedThinkingConfigError(err: unknown): boolean {
  const { status, message } = inspectError(err);
  const isBadRequest = status === 400 || /\b400\b|INVALID_ARGUMENT/i.test(message);
  return isBadRequest && /thinking|thinkingConfig|thinking_config|thinkingLevel|thinking_level/i.test(message);
}

export function isTransientGeminiError(err: unknown): boolean {
  if (isAuthGeminiError(err)) return false;
  if (
    err &&
    typeof err === 'object' &&
    'name' in err &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  ) {
    return true;
  }
  const { status, message } = inspectError(err);
  if (status === 429 || status === 503 || status === 408 || status === 504) {
    return true;
  }
  return /\b(429|503|504|408)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|TimeoutError|AbortError|high demand|overloaded|temporarily unavailable|too many requests|rate limit|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|fetch failed|network|socket hang up|aborted/i.test(
    message
  );
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini request timed out after ${timeoutMs}ms (ETIMEDOUT)`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function generateContentWithModelFallback(
  paramsWithoutModel: Omit<GenerateContentParameters, 'model'>,
  options: ResilientGeminiOptions = {}
): Promise<{ response: GenerateContentResponse; modelUsed: string }> {
  const models = options.models ?? BOLNOTE_FALLBACK_MODELS;
  const retryDelayMs = options.retryDelayMs ?? 0;
  const requestTimeoutMs = options.requestTimeoutMs ?? 3_500;
  const maxTransientRetries = options.maxTransientRetriesPerModel ?? 0;

  const invoke =
    options.generateContent ??
    ((params: GenerateContentParameters) =>
      new GoogleGenAI({
        apiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }).models.generateContent(params));

  let lastError: unknown = new Error('No Gemini models configured for fallback.');

  for (const model of models) {
    let currentParams: Omit<GenerateContentParameters, 'model'> = paramsWithoutModel;
    let strippedThinking = false;

    for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
      try {
        const abortSignal =
          requestTimeoutMs > 0 && typeof AbortSignal?.timeout === 'function'
            ? AbortSignal.timeout(requestTimeoutMs)
            : undefined;
        const callParams: GenerateContentParameters = {
          ...currentParams,
          model,
          ...(abortSignal
            ? { config: { ...currentParams.config, abortSignal } }
            : {}),
        };
        const response = await withTimeout(invoke(callParams), requestTimeoutMs);
        return { response, modelUsed: model };
      } catch (err: unknown) {
        lastError = err;

        if (isAuthGeminiError(err)) {
          throw err;
        }

        if (
          !strippedThinking &&
          currentParams.config?.thinkingConfig !== undefined &&
          isUnsupportedThinkingConfigError(err)
        ) {
          strippedThinking = true;
          const { thinkingConfig: _omit, ...restConfig } = currentParams.config;
          currentParams = { ...currentParams, config: restConfig };
          attempt--;
          continue;
        }

        if (isModelNotFoundError(err)) {
          break;
        }

        const transient = isTransientGeminiError(err);
        if (transient && attempt < maxTransientRetries) {
          await sleep(retryDelayMs);
          continue;
        }

        break;
      }
    }
  }

  throw lastError;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const HINDI_NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  shunya: 0,
  ek: 1,
  aik: 1,
  one: 1,
  'एक': 1,
  do: 2,
  two: 2,
  'दो': 2,
  teen: 3,
  tin: 3,
  three: 3,
  'तीन': 3,
  chaar: 4,
  char: 4,
  four: 4,
  'चार': 4,
  paanch: 5,
  panch: 5,
  five: 5,
  'पांच': 5,
  'पाँच': 5,
  chhe: 6,
  cheh: 6,
  chhah: 6,
  six: 6,
  'छह': 6,
  'छः': 6,
  saat: 7,
  sat: 7,
  seven: 7,
  'सात': 7,
  aath: 8,
  ath: 8,
  eight: 8,
  'आठ': 8,
  nau: 9,
  no: 9,
  nine: 9,
  'नौ': 9,
  das: 10,
  dus: 10,
  ten: 10,
  'दस': 10,
  gyarah: 11,
  gyara: 11,
  eleven: 11,
  'ग्यारह': 11,
  barah: 12,
  bara: 12,
  twelve: 12,
  'बारह': 12,
  terah: 13,
  tera: 13,
  thirteen: 13,
  'तेरह': 13,
  chaudah: 14,
  chauda: 14,
  chodah: 14,
  fourteen: 14,
  'चौदह': 14,
  pandrah: 15,
  pandra: 15,
  fifteen: 15,
  'पंद्रह': 15,
  solah: 16,
  sola: 16,
  sixteen: 16,
  'सोलह': 16,
  satrah: 17,
  satra: 17,
  seventeen: 17,
  'सत्रह': 17,
  atharah: 18,
  attharah: 18,
  athara: 18,
  eighteen: 18,
  'अठारह': 18,
  unnis: 19,
  unnees: 19,
  nineteen: 19,
  'उन्नीस': 19,
  bees: 20,
  bis: 20,
  twenty: 20,
  'बीस': 20,
  ikkis: 21,
  bais: 22,
  teis: 23,
  chaubis: 24,
  pachis: 25,
  pachchis: 25,
  chhabbis: 26,
  sattais: 27,
  atthais: 28,
  untis: 29,
  tees: 30,
  tis: 30,
  paitis: 35,
  paintis: 35,
  chalis: 40,
  chaalis: 40,
  paitalis: 45,
  paintalis: 45,
  pachaas: 50,
  pachas: 50,
  pachpan: 55,
  saath: 60,
  sath: 60,
  painsath: 65,
  sattar: 70,
  ikhattar: 71,
  bahattar: 72,
  tihattar: 73,
  chauhattar: 74,
  pachattar: 75,
  pachhattar: 75,
  chhihattar: 76,
  chihattar: 76,
  satattar: 77,
  athattar: 78,
  unasi: 79,
  assi: 80,
  ikasi: 81,
  bayasi: 82,
  tirasi: 83,
  chaurasi: 84,
  pachasi: 85,
  chhiyasi: 86,
  satasi: 87,
  athasi: 88,
  nawasi: 89,
  nabbe: 90,
  nabbey: 90,
  ikyanbe: 91,
  banbe: 92,
  tiranbe: 93,
  chauranbe: 94,
  pachanbe: 95,
  chhiyanbe: 96,
  satanbe: 97,
  athanbe: 98,
  ninyanbe: 99,
  sau: 100,
  so: 100,
  'बहत्तर': 72,
  'पचहत्तर': 75,
  'अस्सी': 80,
  'नब्बे': 90,
  'सौ': 100,
};

const STOP_WORDS_FOR_NAME = new Set([
  'maa',
  'ma',
  'mata',
  'mother',
  'ki',
  'ka',
  'ke',
  'beti',
  'beta',
  'bacha',
  'bachi',
  'bachcha',
  'bachchi',
  'wajan',
  'vajan',
  'weight',
  'wt',
  'kad',
  'qad',
  'height',
  'ht',
  'lambai',
  'length',
  'umar',
  'umra',
  'age',
  'saal',
  'sal',
  'mahine',
  'mahina',
  'month',
  'months',
  'year',
  'years',
  'kilo',
  'kg',
  'kgs',
  'cm',
  'cms',
  'semi',
  'thr',
  'hcm',
  'ration',
  'garam',
  'garm',
  'khana',
  'sukha',
  'diya',
  'mila',
  'nahi',
  'nahin',
  'hai',
  'hain',
  'tha',
  'thi',
  'aur',
  'and',
  'gaya',
  'gayi',
  'dedh',
  'dhai',
  'saadhe',
  'sadhe',
  'sawa',
  'paune',
  'ek',
  'do',
  'teen',
  'chaar',
  'char',
  'paanch',
  'panch',
  'chhe',
  'saat',
  'aath',
  'nau',
  'das',
  'माँ',
  'माता',
  'वजन',
  'कद',
  'राशन',
  'उम्र',
]);

const MOTHER_HONORIFIC_RE =
  /\b(devi|kumari|bai|ben|bibi|sharma|verma|yadav|singh|kaur|begum|khatoon|patel|gupta|mishra|tiwari|pandey|chaudhary|bano|rani|lata)\b/i;

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

function toTitleCaseName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      /^[A-Za-z]/.test(word) ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word
    )
    .join(' ');
}

function takeCleanNameTokens(segment: string, maxWords = 3): string | null {
  const beforePunct = segment.split(/[,.;:|/\n]/)[0] ?? '';
  const rawTokens = beforePunct.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];

  for (const token of rawTokens) {
    const cleaned = token.replace(/^['"()\-]+|['"()\-]+$/g, '');
    if (!cleaned) continue;
    if (/^\d/.test(cleaned)) break;
    if (STOP_WORDS_FOR_NAME.has(cleaned.toLowerCase())) break;
    kept.push(cleaned);
    if (kept.length >= maxWords) break;
  }

  return kept.length > 0 ? toTitleCaseName(kept.join(' ')) : null;
}

function takeTrailingNameTokens(segment: string, maxWords = 3): string | null {
  const parts = segment.split(/[,.;:|/\n]/);
  const tail = parts[parts.length - 1] ?? '';
  const rawTokens = tail.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];

  for (let i = rawTokens.length - 1; i >= 0; i--) {
    const cleaned = rawTokens[i].replace(/^['"()\-]+|['"()\-]+$/g, '');
    if (!cleaned) continue;
    if (/^\d/.test(cleaned)) break;
    if (STOP_WORDS_FOR_NAME.has(cleaned.toLowerCase())) break;
    kept.unshift(cleaned);
    if (kept.length >= maxWords) break;
  }

  return kept.length > 0 ? toTitleCaseName(kept.join(' ')) : null;
}

export function parseHindiNumberExpression(rawPhrase: string): number | null {
  const normalized = normalizeDevanagariDigits(rawPhrase)
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;

  const hundredMatch = normalized.match(
    /^(?:ek|one|1)\s+(?:sau|so|सौ)\s+([a-z\u0900-\u097f0-9.]+)$/
  );
  if (hundredMatch) {
    const rem = parseHindiNumberExpression(hundredMatch[1]);
    if (rem !== null) return Math.round((100 + rem) * 100) / 100;
  }

  const pointMatch = normalized.match(
    /^([a-z\u0900-\u097f0-9]+)\s+(?:point|dashamlav|dot)\s+([a-z\u0900-\u097f0-9]+)$/
  );
  if (pointMatch) {
    const whole = parseHindiNumberExpression(pointMatch[1]);
    const frac = parseHindiNumberExpression(pointMatch[2]);
    if (whole !== null && frac !== null && Number.isInteger(whole) && Number.isInteger(frac)) {
      const combined = Number(`${whole}.${frac}`);
      if (Number.isFinite(combined)) return Math.round(combined * 100) / 100;
    }
  }

  if (/^(?:dedh|derh|डेढ़)$/.test(normalized)) return 1.5;
  if (/^(?:dhai|adhaai|ढाई)$/.test(normalized)) return 2.5;
  if (/^(?:aadha|adha|आधा)$/.test(normalized)) return 0.5;
  if (/^(?:sawa|sava|सवा)$/.test(normalized)) return 1.25;

  const fractionMatch = normalized.match(
    /^(saadhe|sadhe|saade|sade|साढ़े|sawa|sava|सवा|paune|pone|पौने)\s+([a-z\u0900-\u097f0-9.]+)$/
  );
  if (fractionMatch) {
    const prefix = fractionMatch[1];
    const base = parseHindiNumberExpression(fractionMatch[2]);
    if (base !== null) {
      if (/^(?:saadhe|sadhe|saade|sade|साढ़े)$/.test(prefix)) {
        return Math.round((base + 0.5) * 100) / 100;
      }
      if (/^(?:sawa|sava|सवा)$/.test(prefix)) {
        return Math.round((base + 0.25) * 100) / 100;
      }
      if (/^(?:paune|pone|पौने)$/.test(prefix)) {
        return Math.round((base - 0.25) * 100) / 100;
      }
    }
  }

  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    const n = Number(normalized);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }

  if (Object.prototype.hasOwnProperty.call(HINDI_NUMBER_WORDS, normalized)) {
    return HINDI_NUMBER_WORDS[normalized];
  }

  return null;
}

const NUMBER_EXPR_PATTERN =
  '(?:(?:ek|one|1)\\s+(?:sau|so|सौ)\\s+[a-z\\u0900-\\u097f0-9]+|(?:saadhe|sadhe|saade|sade|साढ़े|sawa|sava|सवा|paune|pone|पौने)\\s+[a-z\\u0900-\\u097f0-9.]+|[a-z\\u0900-\\u097f0-9]+\\s+(?:point|dashamlav|dot)\\s+[a-z\\u0900-\\u097f0-9]+|dedh|derh|डेढ़|dhai|adhaai|ढाई|aadha|adha|आधा|\\d+(?:\\.\\d+)?|[a-z\\u0900-\\u097f]+)';

function extractWeightKg(text: string): number | null {
  const norm = normalizeDevanagariDigits(text);

  const cueFirstRe = new RegExp(
    `(?:\\bwajan\\b|\\bvajan\\b|\\bweight\\b|\\bwt\\b|वजन|भार)\\s*(?:is|hai|he|h|:|-|approx|lagbhag|करीब)?\\s*(${NUMBER_EXPR_PATTERN})(?:\\s*(?:kg|kgs|kilo|kilogram|kilograms|किलो|किग्रा))?`,
    'i'
  );
  const cueFirstMatch = norm.match(cueFirstRe);
  if (cueFirstMatch?.[1]) {
    const val = parseHindiNumberExpression(cueFirstMatch[1]);
    if (val !== null) return val;
  }

  const unitAfterRe = new RegExp(
    `(${NUMBER_EXPR_PATTERN})\\s*(?:kg|kgs|kilo|kilogram|kilograms|किलो|किग्रा)(?:\\b|$)`,
    'i'
  );
  const unitAfterMatch = norm.match(unitAfterRe);
  if (unitAfterMatch?.[1]) {
    const val = parseHindiNumberExpression(unitAfterMatch[1]);
    if (val !== null) return val;
  }

  return null;
}

function extractHeightCm(text: string): number | null {
  const norm = normalizeDevanagariDigits(text);

  const cueFirstRe = new RegExp(
    `(?:\\bkad\\b|\\bqad\\b|\\bheight\\b|\\bht\\b|\\blambai\\b|\\blength\\b|कद|ऊंचाई|लम्बाई)\\s*(?:is|hai|he|h|:|-|approx|lagbhag)?\\s*(${NUMBER_EXPR_PATTERN})(?:\\s*(?:cm|cms|semi|centimeter|centimeters|सेमी|सेंटीमीटर))?`,
    'i'
  );
  const cueFirstMatch = norm.match(cueFirstRe);
  if (cueFirstMatch?.[1]) {
    const val = parseHindiNumberExpression(cueFirstMatch[1]);
    if (val !== null) return val;
  }

  const unitAfterRe = new RegExp(
    `(${NUMBER_EXPR_PATTERN})\\s*(?:cm|cms|semi|centimeter|centimeters|सेमी|सेंटीमीटर)(?:\\b|$)`,
    'i'
  );
  const unitAfterMatch = norm.match(unitAfterRe);
  if (unitAfterMatch?.[1]) {
    const val = parseHindiNumberExpression(unitAfterMatch[1]);
    if (val !== null) return val;
  }

  return null;
}

function extractRation(text: string): RationType {
  const norm = text.toLowerCase();

  if (
    /(?:ration|thr|hcm|khana|राशन)\s*(?:nahi|nahin|na|band|none|nil|not\s+given|नहीं)/i.test(norm) ||
    /(?:no\s+ration|ration\s+not\s+given|khana\s+nahi|nahi\s+diya|nahin\s+diya|nahi\s+mila|नहीं\s+दिया|नहीं\s+मिला)/i.test(
      norm
    )
  ) {
    return 'NONE';
  }

  if (/(?:\bthr\b|take\s+home|sukha\s+ration|dry\s+ration|panjiri|टीएचआर|सूखा\s+राशन|पंजीरी)/i.test(norm)) {
    return 'THR';
  }

  if (/(?:\bhcm\b|hot\s+cooked|garam\s+khana|garm\s+khana|khichdi|daliya|एचसीएम|गर्म\s+खाना|खिचड़ी)/i.test(norm)) {
    return 'HCM';
  }

  if (/(?:ration|राशन)\s*(?:diya|de\s+diya|mila|given|दिया|मिला)/i.test(norm)) {
    return 'THR';
  }

  return 'UNKNOWN';
}

function extractAgeGroup(text: string): AgeGroup {
  const norm = normalizeDevanagariDigits(text);

  if (/\b0\s*-\s*6\s*m\b/i.test(norm)) return '0-6m';
  if (/\b6\s*m\s*-\s*3\s*y\b/i.test(norm)) return '6m-3y';
  if (/\b3\s*y\s*-\s*6\s*y\b/i.test(norm)) return '3y-6y';

  const monthsRe = new RegExp(
    `(${NUMBER_EXPR_PATTERN})\\s*(?:mahine|mahina|maah|month|months|महीने|माह)(?:\\b|$)`,
    'i'
  );
  const monthsMatch = norm.match(monthsRe);
  if (monthsMatch?.[1]) {
    const months = parseHindiNumberExpression(monthsMatch[1]);
    if (months !== null) {
      if (months <= 6) return '0-6m';
      if (months <= 36) return '6m-3y';
      return '3y-6y';
    }
  }

  const yearsRe = new RegExp(
    `(${NUMBER_EXPR_PATTERN})\\s*(?:saal|sal|varsh|year|years|yr|yrs|साल|वर्ष)(?:\\b|$)`,
    'i'
  );
  const yearsMatch = norm.match(yearsRe);
  if (yearsMatch?.[1]) {
    const years = parseHindiNumberExpression(yearsMatch[1]);
    if (years !== null) {
      return years < 3 ? '6m-3y' : '3y-6y';
    }
  }

  return 'unknown';
}

function extractChildAndMotherNames(
  text: string,
  roster: RosterChild[]
): { childName: string; motherName: string | null } {
  let childName = '';
  let motherName: string | null = null;

  const maaMatch = text.match(
    /(?:\bmaa\b|\bma\b|\bmata\b|\bmother\b|माँ|माता)\s*(?:ka\s+naam|name|ji)?\s*[:\-]?\s*([^\n]+)/i
  );
  if (maaMatch?.[1]) {
    motherName = takeCleanNameTokens(maaMatch[1], 3);
  }

  const relationMatch = text.match(
    /(.*?)(\bki\s+(?:beti|bachi|bachchi)\b|\bka\s+(?:beta|bacha|bachcha)\b|की\s+बेटी|का\s+बेटा)\s*([^\n]*)/i
  );
  if (relationMatch) {
    const beforeRaw = relationMatch[1] ?? '';
    const afterRaw = relationMatch[3] ?? '';
    const beforeName = takeTrailingNameTokens(beforeRaw, 3);
    const afterName = takeCleanNameTokens(afterRaw, 3);
    const leadingName = takeCleanNameTokens(beforeRaw, 2);

    const rosterMatchesChild = (candidate: string | null) =>
      Boolean(
        candidate &&
          roster.some((r) => normalizeName(r.child_name) === normalizeName(candidate))
      );
    const rosterMatchesMother = (candidate: string | null) =>
      Boolean(
        candidate &&
          roster.some((r) => normalizeName(r.mother_name) === normalizeName(candidate))
      );

    if (!beforeName && afterName) {
      if (!motherName) motherName = afterName;
      if (!childName && leadingName) childName = leadingName;
    } else if (beforeName && !afterName) {
      if (!motherName) motherName = beforeName;
      if (!childName && leadingName && normalizeName(leadingName) !== normalizeName(beforeName)) {
        childName = leadingName;
      }
    } else if (beforeName && afterName) {
      const afterIsMotherByRoster = rosterMatchesMother(afterName) && !rosterMatchesMother(beforeName);
      const beforeIsChildByRoster = rosterMatchesChild(beforeName) && !rosterMatchesChild(afterName);
      const beforeIsMotherByRoster = rosterMatchesMother(beforeName) && !rosterMatchesMother(afterName);
      const afterIsChildByRoster = rosterMatchesChild(afterName) && !rosterMatchesChild(beforeName);

      const afterHasHonorific = MOTHER_HONORIFIC_RE.test(afterName);
      const beforeHasHonorific = MOTHER_HONORIFIC_RE.test(beforeName);

      if (afterIsMotherByRoster || beforeIsChildByRoster || (afterHasHonorific && !beforeHasHonorific)) {
        childName = beforeName;
        if (!motherName) motherName = afterName;
      } else if (
        beforeIsMotherByRoster ||
        afterIsChildByRoster ||
        (beforeHasHonorific && !afterHasHonorific)
      ) {
        if (!motherName) motherName = beforeName;
        childName = afterName;
      } else {
        if (!motherName) motherName = beforeName;
        childName = afterName;
      }
    }
  }

  if (!childName) {
    const explicitChildMatch = text.match(
      /(?:\bbacha\b|\bbachcha\b|\bbacchi\b|\bchild\b|\bnaam\b|\bname\b|बच्चा|नाम)\s*(?:hai|is|:|-)?\s*([^\n]+)/i
    );
    if (explicitChildMatch?.[1]) {
      childName = takeCleanNameTokens(explicitChildMatch[1], 2) ?? '';
    }
  }

  if (!childName) {
    const leading = takeCleanNameTokens(text, 2);
    if (leading && (!motherName || normalizeName(leading) !== normalizeName(motherName))) {
      childName = leading;
    }
  }

  if (!childName && roster.length > 0) {
    const lowerText = text.toLowerCase();
    const matched = roster.find((r) =>
      new RegExp(`\\b${r.child_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)
    );
    if (matched) {
      childName = matched.child_name;
    }
  }

  return { childName, motherName };
}

export function parseHinglishVisitFallback(req: {
  transcript?: string;
  roster: RosterChild[];
  activeDraft?: ChildVisitDraft | null;
}): AiToolResult {
  const transcript = (req.transcript ?? '').trim();
  const extractionSource: ExtractionSource = 'local_fallback';

  if (!transcript) {
    return {
      tool: 'ask_clarification',
      args: {
        reason:
          'Cloud AI models are currently busy and no text transcript was provided for offline fallback parsing.',
        prompt_hindi:
          'नेटवर्क व्यस्त है। कृपया नोट को टाइप करें या ऑफ़लाइन कतार में सेव करके बाद में सिंक करें।',
      },
      guardrails: [],
      extractionSource,
    };
  }

  const weightKg = extractWeightKg(transcript);
  const heightCm = extractHeightCm(transcript);
  const rationGiven = extractRation(transcript);
  const ageGroupParsed = extractAgeGroup(transcript);
  const { childName, motherName } = extractChildAndMotherNames(transcript, req.roster);

  const isCorrectionIntent =
    Boolean(req.activeDraft) &&
    (/^(?:nahi|nahin|no|galat|sorry|change|update|sahi|actually|correction|नहीं|गलत)\b/i.test(
      transcript
    ) ||
      !childName);

  if (req.activeDraft && isCorrectionIntent) {
    const patchCandidates: Array<{ field: VisitFieldName; value: string; labelHi: string }> = [];
    if (weightKg !== null) {
      patchCandidates.push({
        field: 'weight_kg',
        value: String(weightKg),
        labelHi: `वजन ${weightKg} किलो`,
      });
    }
    if (heightCm !== null) {
      patchCandidates.push({
        field: 'height_cm',
        value: String(heightCm),
        labelHi: `कद ${heightCm} सेमी`,
      });
    }
    if (rationGiven !== 'UNKNOWN') {
      patchCandidates.push({
        field: 'ration_given',
        value: rationGiven,
        labelHi: `राशन ${rationGiven}`,
      });
    }
    if (motherName) {
      patchCandidates.push({
        field: 'mother_name',
        value: motherName,
        labelHi: `माँ का नाम ${motherName}`,
      });
    }
    if (ageGroupParsed !== 'unknown') {
      patchCandidates.push({
        field: 'age_group',
        value: ageGroupParsed,
        labelHi: `उम्र वर्ग ${ageGroupParsed}`,
      });
    }

    if (patchCandidates.length === 1) {
      const patch = patchCandidates[0];
      const readbackHindi = `${req.activeDraft.child_name} का ${patch.labelHi} अपडेट किया। सही है?`;
      const patchedDraft = applyFieldPatch(
        req.activeDraft,
        patch.field,
        patch.value,
        readbackHindi
      );
      const guardrails = evaluateWhoGuardrails(patchedDraft, req.roster);

      return {
        tool: 'patch_visit_field',
        args: {
          field: patch.field,
          new_value: patch.value,
          readback_hindi: readbackHindi,
        },
        patchedDraft,
        guardrails,
        extractionSource,
      };
    }
  }

  if (!childName) {
    return {
      tool: 'ask_clarification',
      args: {
        reason: 'Could not identify child name in local fallback parser.',
        prompt_hindi: 'बच्चे का नाम साफ़ नहीं मिला। कृपया बच्चे का नाम और वजन फिर से बोलें।',
      },
      guardrails: [],
      extractionSource,
    };
  }

  let resolvedAgeGroup: AgeGroup = ageGroupParsed;
  if (resolvedAgeGroup === 'unknown') {
    const normalizedChild = normalizeName(childName);
    const normalizedMother = normalizeName(motherName);
    const matches = req.roster.filter((entry) => {
      if (normalizeName(entry.child_name) !== normalizedChild) return false;
      if (normalizedMother) {
        return normalizeName(entry.mother_name) === normalizedMother;
      }
      return true;
    });
    if (matches.length === 1) {
      resolvedAgeGroup = matches[0].age_group;
    }
  }

  const readbackHindi = buildHindiReadback({
    child_name: childName,
    mother_name: motherName,
    weight_kg: weightKg,
    height_cm: heightCm,
    ration_given: rationGiven,
  });

  const guardrails = evaluateWhoGuardrails(
    {
      child_name: childName,
      mother_name: motherName,
      weight_kg: weightKg,
      height_cm: heightCm,
    },
    req.roster
  );

  const filledSignals = [
    Boolean(motherName),
    weightKg !== null,
    heightCm !== null,
    rationGiven !== 'UNKNOWN',
  ].filter(Boolean).length;
  const confidence = Math.min(0.85, Math.round((0.55 + filledSignals * 0.07) * 100) / 100);

  return {
    tool: 'log_child_visit',
    args: {
      child_name: childName,
      mother_name: motherName,
      age_group: resolvedAgeGroup,
      weight_kg: weightKg,
      height_cm: heightCm,
      ration_given: rationGiven,
      confidence,
      readback_hindi: readbackHindi,
    },
    guardrails,
    extractionSource,
  };
}

export async function runResilientBolNoteExtraction(
  req: {
    audioBase64?: string;
    mimeType?: string;
    transcript?: string;
    roster: RosterChild[];
    activeDraft?: ChildVisitDraft | null;
  },
  params: {
    parts: Part[];
    systemInstruction: string;
    tools: NonNullable<GenerateContentParameters['config']>['tools'];
    isKeyConfigured: () => boolean;
  },
  options: ResilientGeminiOptions = {}
): Promise<AiToolResult> {
  if (!params.isKeyConfigured()) {
    throw new ZeroKeyStartupError();
  }

  let response: GenerateContentResponse;
  let modelUsed: string;

  try {
    const cloudResult = await generateContentWithModelFallback(
      {
        contents: [{ role: 'user', parts: params.parts }],
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          tools: params.tools,
          toolConfig: {
            functionCallingConfig: {
              mode: FunctionCallingConfigMode.ANY,
            },
          },
        },
      },
      options
    );
    response = cloudResult.response;
    modelUsed = cloudResult.modelUsed;
  } catch (err: unknown) {
    if (isAuthGeminiError(err)) {
      throw err;
    }
    if (isTransientGeminiError(err) || isModelNotFoundError(err)) {
      return parseHinglishVisitFallback(req);
    }
    throw err;
  }

  const functionCall = response.functionCalls?.[0];
  if (!functionCall || !functionCall.name) {
    return {
      tool: 'ask_clarification',
      args: {
        reason: 'Could not extract structured visit fields from the voice note.',
        prompt_hindi: 'आवाज़ साफ़ नहीं सुनाई दी। कृपया बच्चे का नाम और वजन फिर से बोलें।',
      },
      guardrails: [],
      extractionSource: 'gemini',
      modelUsed,
    };
  }

  const rawArgs = (functionCall.args ?? {}) as Record<string, unknown>;

  if (functionCall.name === 'log_child_visit') {
    const childName = String(rawArgs.child_name ?? '').trim();
    const motherNameRaw = rawArgs.mother_name;
    const motherName =
      motherNameRaw === null || motherNameRaw === undefined || String(motherNameRaw).trim() === ''
        ? null
        : String(motherNameRaw).trim();
    const ageGroup = sanitizeAgeGroup(String(rawArgs.age_group ?? 'unknown'));
    const weightKg = parseNullableNumber(rawArgs.weight_kg);
    const heightCm = parseNullableNumber(rawArgs.height_cm);
    const rationGiven = sanitizeRation(String(rawArgs.ration_given ?? 'UNKNOWN'));
    const confidenceRaw = Number(rawArgs.confidence);
    const confidence = Number.isFinite(confidenceRaw)
      ? Math.max(0, Math.min(1, Math.round(confidenceRaw * 100) / 100))
      : 0.85;
    const readbackHindi =
      String(rawArgs.readback_hindi ?? '').trim() ||
      buildHindiReadback({
        child_name: childName,
        mother_name: motherName,
        weight_kg: weightKg,
        height_cm: heightCm,
        ration_given: rationGiven,
      });

    const guardrails = evaluateWhoGuardrails(
      {
        child_name: childName,
        mother_name: motherName,
        weight_kg: weightKg,
        height_cm: heightCm,
      },
      req.roster
    );

    return {
      tool: 'log_child_visit',
      args: {
        child_name: childName,
        mother_name: motherName,
        age_group: ageGroup,
        weight_kg: weightKg,
        height_cm: heightCm,
        ration_given: rationGiven,
        confidence,
        readback_hindi: readbackHindi,
      },
      guardrails,
      extractionSource: 'gemini',
      modelUsed,
    };
  }

  if (functionCall.name === 'patch_visit_field') {
    const field = String(rawArgs.field ?? 'weight_kg') as VisitFieldName;
    const newValue = String(rawArgs.new_value ?? '');
    const readbackHindi =
      String(rawArgs.readback_hindi ?? '').trim() || 'बदलाव सेव किया गया। सही है?';

    const patchedDraft = req.activeDraft
      ? applyFieldPatch(req.activeDraft, field, newValue, readbackHindi)
      : undefined;

    const guardrails = patchedDraft
      ? evaluateWhoGuardrails(patchedDraft, req.roster)
      : [];

    return {
      tool: 'patch_visit_field',
      args: {
        field,
        new_value: newValue,
        readback_hindi: readbackHindi,
      },
      patchedDraft,
      guardrails,
      extractionSource: 'gemini',
      modelUsed,
    };
  }

  return {
    tool: 'ask_clarification',
    args: {
      reason: String(rawArgs.reason ?? 'Missing child name or unclear audio.'),
      prompt_hindi:
        String(rawArgs.prompt_hindi ?? '').trim() ||
        'कृपया बच्चे का नाम, वजन और राशन साफ़-साफ़ बोलें।',
    },
    guardrails: [],
    extractionSource: 'gemini',
    modelUsed,
  };
}

export interface ExtractVisitRequest {
  audioBase64?: string;
  mimeType?: string;
  transcript?: string;
  language?: SupportedLangCode;
  roster: RosterChild[];
  activeDraft?: ChildVisitDraft | null;
}

export async function extractChildVisitWithGemini(
  req: ExtractVisitRequest,
  options?: ResilientGeminiOptions
): Promise<AiToolResult> {
  if (!isGeminiKeyConfigured()) {
    throw new ZeroKeyStartupError();
  }

  const rosterSummary =
    req.roster.length > 0
      ? req.roster
          .map(
            (r) =>
              `- ${r.child_name} (Mother: ${r.mother_name}, Age: ${r.age_group}${
                r.last_weight_kg != null ? `, Last Wt: ${r.last_weight_kg}kg` : ''
              })`
          )
          .join('\n')
      : 'None provided';

  const activeDraftBlock = req.activeDraft
    ? `CURRENTLY ACTIVE DRAFT RECORD (use patch_visit_field if the worker is correcting one field on this draft):\n${JSON.stringify(
        {
          child_name: req.activeDraft.child_name,
          mother_name: req.activeDraft.mother_name,
          age_group: req.activeDraft.age_group,
          weight_kg: req.activeDraft.weight_kg,
          height_cm: req.activeDraft.height_cm,
          ration_given: req.activeDraft.ration_given,
        },
        null,
        2
      )}`
    : 'CURRENTLY ACTIVE DRAFT RECORD: None';

  const languageLine = req.language
    ? `PREFERRED WORKER LANGUAGE: ${req.language}`
    : null;

  const contextText = [
    ...(languageLine ? [languageLine] : []),
    `CENTRE CHILD ROSTER:\n${rosterSummary}`,
    activeDraftBlock,
    req.transcript?.trim()
      ? `SPOKEN TRANSCRIPT FROM WORKER:\n"${req.transcript.trim()}"`
      : 'SPOKEN INPUT: Listen carefully to the attached audio recording from the Anganwadi worker and call the appropriate tool.',
  ].join('\n\n');

  const parts: Part[] = [{ text: contextText }];

  if (req.audioBase64 && req.audioBase64.trim().length > 0) {
    parts.push({
      inlineData: {
        mimeType: req.mimeType || 'audio/webm',
        data: req.audioBase64,
      },
    });
  }

  return runResilientBolNoteExtraction(
    req,
    {
      parts,
      systemInstruction: BOLNOTE_SYSTEM_INSTRUCTION,
      tools: [{ functionDeclarations: BOLNOTE_TOOL_DECLARATIONS }],
      isKeyConfigured: isGeminiKeyConfigured,
    },
    options
  );
}
