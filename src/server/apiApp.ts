import express from 'express';
import {
  BOLNOTE_MODEL,
  extractChildVisitWithGemini,
  getZeroKeyHttpResponse,
  isAuthGeminiError,
  isGeminiKeyConfigured,
  ZeroKeyStartupError,
} from './bolnoteAiCore.js';
import type { ChildVisitDraft, RosterChild, SupportedLangCode } from '../core/types.js';

export function createApiApp(): express.Express {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'BolNote',
      model: BOLNOTE_MODEL,
      apiKeyConfigured: isGeminiKeyConfigured(),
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
      body.language === 'hi-IN' ||
      body.language === 'mr-IN' ||
      body.language === 'ta-IN' ||
      body.language === 'or-IN'
        ? (body.language as SupportedLangCode)
        : undefined;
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
        roster,
        activeDraft,
      });
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof ZeroKeyStartupError) {
        res.status(err.httpStatus).json(err.payload);
        return;
      }

      const rawMessage = err instanceof Error ? err.message : 'Failed to extract voice note';
      console.error('[BolNote /api/extract]', rawMessage);
      if (isAuthGeminiError(err)) {
        res.status(401).json({
          code: 'API_KEY_INVALID',
          error: 'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in your environment variables.',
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
  });

  return app;
}
