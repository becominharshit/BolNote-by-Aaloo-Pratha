import test from 'node:test';
import assert from 'node:assert/strict';
import type { GenerateContentResponse } from '@google/genai';
import {
  generateContentWithModelFallback,
  getZeroKeyHttpResponse,
  parseHinglishVisitFallback,
  runResilientBolNoteExtraction,
  ZeroKeyStartupError,
} from './bolnoteAiCore.js';
import { SEED_ROSTER } from '../core/seedData.js';

test('getZeroKeyHttpResponse and runResilientBolNoteExtraction preserve zero-key contract', async () => {
  const httpRes = getZeroKeyHttpResponse();
  assert.equal(httpRes.statusCode, 503);
  assert.deepEqual(httpRes.body, {
    status: 'key_not_set',
    message: 'GEMINI_API_KEY not set',
  });

  await assert.rejects(
    () =>
      runResilientBolNoteExtraction(
        { transcript: 'Aarav wajan 8 kilo', roster: SEED_ROSTER },
        {
          parts: [{ text: 'Aarav wajan 8 kilo' }],
          systemInstruction: 'test',
          tools: [],
          isKeyConfigured: () => false,
        }
      ),
    (err: unknown) => err instanceof ZeroKeyStartupError && err.httpStatus === 503
  );
});

test('generateContentWithModelFallback retries same lite model without thinkingConfig on 400 error', async () => {
  const calls: Array<{ model: string; hasThinkingConfig: boolean }> = [];

  const mockResponse = {
    functionCalls: [
      {
        name: 'log_child_visit',
        args: {
          child_name: 'Aarav',
          age_group: '6m-3y',
          ration_given: 'THR',
          confidence: 0.95,
          readback_hindi: 'आरव, THR राशन दिया गया। सही है?',
        },
      },
    ],
  } as unknown as GenerateContentResponse;

  const { response, modelUsed } = await generateContentWithModelFallback(
    {
      contents: [{ role: 'user', parts: [{ text: 'test' }] }],
      config: {
        thinkingConfig: { thinkingLevel: 'LOW' as never },
      },
    },
    {
      models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      retryDelayMs: 0,
      generateContent: async (params) => {
        const hasThinkingConfig = params.config?.thinkingConfig !== undefined;
        calls.push({ model: params.model, hasThinkingConfig });

        if (params.model === 'gemini-4-hydrogen') {
          throw { status: 503, message: 'UNAVAILABLE: high demand' };
        }
        if (params.model === 'gemini-3.5-flash-lite' && hasThinkingConfig) {
          throw {
            status: 400,
            message: 'INVALID_ARGUMENT: thinkingConfig is not supported by this model',
          };
        }
        return mockResponse;
      },
    }
  );

  assert.equal(modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(response, mockResponse);
  assert.deepEqual(calls, [
    { model: 'gemini-4-hydrogen', hasThinkingConfig: true },
    { model: 'gemini-3.5-flash-lite', hasThinkingConfig: true },
    { model: 'gemini-3.5-flash-lite', hasThinkingConfig: false },
  ]);
});

test('runResilientBolNoteExtraction aborts hanging cloud calls and falls back locally without sleeping', async () => {
  const attemptedModels: string[] = [];
  let sawAbortSignal = false;
  const startedAt = Date.now();

  const result = await runResilientBolNoteExtraction(
    {
      transcript: 'Aarav, maa Sunita Devi, wajan 8.5 kilo, THR diya.',
      roster: SEED_ROSTER,
    },
    {
      parts: [{ text: 'test' }],
      systemInstruction: 'test',
      tools: [],
      isKeyConfigured: () => true,
    },
    {
      requestTimeoutMs: 50,
      generateContent: (params) => {
        attemptedModels.push(params.model);
        if (params.config?.abortSignal) {
          sawAbortSignal = true;
        }
        return new Promise(() => {
          // Intentionally hang forever until timeout / abortSignal fires
        });
      },
    }
  );

  const elapsedMs = Date.now() - startedAt;
  assert.equal(sawAbortSignal, true);
  assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.ok(elapsedMs < 1500, `Expected fast fallback, took ${elapsedMs}ms`);
  assert.equal(result.extractionSource, 'local_fallback');
  assert.equal(result.tool, 'log_child_visit');
  if (result.tool === 'log_child_visit') {
    assert.equal(result.args.child_name, 'Aarav');
    assert.equal(result.args.weight_kg, 8.5);
  }
});

test('runResilientBolNoteExtraction falls back locally on transient outages and parses visit + patch', async () => {
  const result = await runResilientBolNoteExtraction(
    {
      transcript: 'Aarav, maa Sunita Devi, dedh saal ka hai, wajan saadhe aath kilo, kad bahattar cm, THR ration diya.',
      roster: SEED_ROSTER,
    },
    {
      parts: [{ text: 'test' }],
      systemInstruction: 'test',
      tools: [],
      isKeyConfigured: () => true,
    },
    {
      retryDelayMs: 0,
      maxTransientRetriesPerModel: 0,
      generateContent: async () => {
        throw { status: 429, message: 'RESOURCE_EXHAUSTED' };
      },
    }
  );

  assert.equal(result.extractionSource, 'local_fallback');
  assert.equal(result.tool, 'log_child_visit');
  if (result.tool === 'log_child_visit') {
    assert.equal(result.args.child_name, 'Aarav');
    assert.equal(result.args.mother_name, 'Sunita Devi');
    assert.equal(result.args.weight_kg, 8.5);
    assert.equal(result.args.height_cm, 72);
    assert.equal(result.args.ration_given, 'THR');
  }

  const patched = parseHinglishVisitFallback({
    transcript: 'Nahi, wajan 8.2 kilo hai.',
    roster: SEED_ROSTER,
    activeDraft: {
      id: 'd-1',
      child_name: 'Aarav',
      mother_name: 'Sunita Devi',
      age_group: '6m-3y',
      weight_kg: 8.5,
      height_cm: 72,
      ration_given: 'THR',
      confidence: 0.9,
      readback_hindi: 'test',
      recordedAt: '2026-11-30T00:00:00.000Z',
    },
  });

  assert.equal(patched.extractionSource, 'local_fallback');
  assert.equal(patched.tool, 'patch_visit_field');
  if (patched.tool === 'patch_visit_field') {
    assert.equal(patched.args.field, 'weight_kg');
    assert.equal(patched.patchedDraft?.weight_kg, 8.2);
  }
});

test('runResilientBolNoteExtraction does not fall back on auth errors', async () => {
  await assert.rejects(
    () =>
      runResilientBolNoteExtraction(
        { transcript: 'Aarav, wajan 8 kilo', roster: SEED_ROSTER },
        {
          parts: [{ text: 'test' }],
          systemInstruction: 'test',
          tools: [],
          isKeyConfigured: () => true,
        },
        {
          retryDelayMs: 0,
          generateContent: async () => {
            throw { status: 401, message: 'API_KEY_INVALID' };
          },
        }
      ),
    (err: unknown) => Boolean(err && typeof err === 'object')
  );
});
