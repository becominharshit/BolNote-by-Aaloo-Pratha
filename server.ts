import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  BOLNOTE_MODEL,
  extractChildVisitWithGemini,
  isGeminiKeyConfigured,
} from './src/server/bolnoteAiCore';
import type { ChildVisitDraft, RosterChild } from './src/core/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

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
      res.status(503).json({
        code: 'GEMINI_API_KEY_NOT_SET',
        error: 'GEMINI_API_KEY not set',
        message: 'GEMINI_API_KEY not set. Recordings can still be saved to the Offline Pending Sync queue.',
      });
      return;
    }

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
      transcript?: unknown;
      roster?: unknown;
      activeDraft?: unknown;
    };

    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined;
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : undefined;
    const transcript = typeof body.transcript === 'string' ? body.transcript : undefined;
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
        roster,
        activeDraft,
      });
      res.json(result);
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : 'Failed to extract voice note';
      console.error('[BolNote /api/extract]', rawMessage);
      if (rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
        res.status(401).json({
          code: 'API_KEY_INVALID',
          error: 'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in Settings > Secrets.',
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

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`BolNote server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BolNote server:', err);
  process.exit(1);
});
