import express from 'express';
import {
  BOLNOTE_MODEL,
  extractChildVisitFromImageWithGemini,
  extractChildVisitWithGemini,
  getZeroKeyHttpResponse,
  isAuthGeminiError,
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

function parseFormOutputLanguage(raw: unknown): SupportedLanguageId {
  return isSupportedLanguageId(raw) ? raw : 'en';
}

function parseReadbackMode(raw: unknown): ReadbackMode {
  if (raw === 'match_spoken') return 'match_spoken';
  return isSupportedLanguageId(raw) ? raw : 'match_spoken';
}

function parseCustomVocabulary(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item ?? '').trim()).filter(Boolean).slice(0, 60);
}

function handleExtractionError(res: express.Response, err: unknown, routeTag: string): void {
  if (err instanceof ZeroKeyStartupError) {
    res.status(err.httpStatus).json(err.payload);
    return;
  }

  const rawMessage = err instanceof Error ? err.message : 'Failed to extract visit';
  console.error(routeTag, rawMessage);
  if (isAuthGeminiError(err)) {
    res.status(401).json({
      code: 'API_KEY_INVALID',
      error:
        'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in your environment variables.',
    });
    return;
  }
  let friendly = rawMessage;
  try {
    const parsed = JSON.parse(rawMessage) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      friendly = parsed.error.message;
    }
  } catch {
    // Keep rawMessage when not JSON
  }
  res.status(502).json({
    code: 'EXTRACTION_FAILED',
    error: friendly,
  });
}

export function createApiApp(): express.Express {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'BolNote',
      model: BOLNOTE_MODEL,
      apiKeyConfigured: isGeminiKeyConfigured(),
      groqConfigured: isGroqKeyConfigured(),
    });
  });

  app.post('/api/extract', async (req, res) => {
    if (!isGeminiKeyConfigured()) {
      const zeroKey = getZeroKeyHttpResponse();
      res.status(zeroKey.statusCode).json(zeroKey.body);
      return;
    }

    const body = (req.body ?? {}) as {
      audioBase64?: unknown;
      mimeType?: unknown;
      transcript?: unknown;
      language?: unknown;
      formOutputLanguage?: unknown;
      readbackMode?: unknown;
      customVocabulary?: unknown;
      roster?: unknown;
      activeDraft?: unknown;
    };

    // Defensive: older clients (and clips already sitting in workers' offline queues) may
    // send a full data URL instead of raw base64. Gemini rejects that, so strip the header.
    const audioBase64 =
      typeof body.audioBase64 === 'string'
        ? body.audioBase64.replace(/^data:[^,]*,/, '')
        : undefined;
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : undefined;
    const transcript = typeof body.transcript === 'string' ? body.transcript : undefined;
    const language =
      typeof body.language === 'string' && body.language.trim()
        ? getLanguageOption(body.language).id
        : undefined;
    const formOutputLanguage = parseFormOutputLanguage(body.formOutputLanguage);
    const readbackMode = parseReadbackMode(body.readbackMode);
    const customVocabulary = parseCustomVocabulary(body.customVocabulary);
    const roster = Array.isArray(body.roster) ? (body.roster as RosterChild[]) : [];
    const activeDraft =
      body.activeDraft && typeof body.activeDraft === 'object'
        ? (body.activeDraft as ChildVisitDraft)
        : null;

    if (!audioBase64 && (!transcript || !transcript.trim())) {
      res.status(400).json({
        code: 'EMPTY_INPUT',
        error: 'Please provide an audio clip or spoken transcript.',
      });
      return;
    }

    try {
      const result = await extractChildVisitWithGemini({
        audioBase64,
        mimeType,
        transcript,
        language,
        formOutputLanguage,
        readbackMode,
        customVocabulary,
        roster,
        activeDraft,
      });
      res.json(result);
    } catch (err: unknown) {
      handleExtractionError(res, err, '[BolNote /api/extract]');
    }
  });

  app.post('/api/extract-image', async (req, res) => {
    if (!isGeminiKeyConfigured()) {
      const zeroKey = getZeroKeyHttpResponse();
      res.status(zeroKey.statusCode).json(zeroKey.body);
      return;
    }

    const body = (req.body ?? {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
      formOutputLanguage?: unknown;
      readbackMode?: unknown;
      customVocabulary?: unknown;
      roster?: unknown;
    };

    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : undefined;
    const formOutputLanguage = parseFormOutputLanguage(body.formOutputLanguage);
    const readbackMode = parseReadbackMode(body.readbackMode);
    const customVocabulary = parseCustomVocabulary(body.customVocabulary);
    const roster = Array.isArray(body.roster) ? (body.roster as RosterChild[]) : [];

    if (!imageBase64) {
      res.status(400).json({
        code: 'EMPTY_IMAGE',
        error: 'Please upload or capture a clear photo of the scale or register.',
      });
      return;
    }

    try {
      const result = await extractChildVisitFromImageWithGemini({
        imageBase64,
        mimeType,
        formOutputLanguage,
        readbackMode,
        customVocabulary,
        roster,
      });
      res.json(result);
    } catch (err: unknown) {
      handleExtractionError(res, err, '[BolNote /api/extract-image]');
    }
  });

  return app;
}
