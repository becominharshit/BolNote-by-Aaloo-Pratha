import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiApp } from './src/server/apiApp.js';
import { BOLNOTE_MODEL, isGeminiKeyConfigured } from './src/server/bolnoteAiCore.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd =
  process.env.NODE_ENV === 'production' ||
  process.argv.includes('--prod') ||
  __filename.endsWith('.mjs') ||
  __filename.endsWith('.js');

function resolveDistPath(): string {
  const candidates = [
    path.resolve(__dirname, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  return (
    candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ??
    path.resolve(process.cwd(), 'dist')
  );
}

async function startServer() {
  const app = createApiApp();
  const port = Number(process.env.PORT) || 3000;

  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', error: 'API route not found' });
  });

  if (isProd) {
    const distPath = resolveDistPath();
    const indexFile = path.join(distPath, 'index.html');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexFile)) {
        res.status(503).send('BolNote production build not found. Run "npm run build" first.');
        return;
      }
      res.sendFile(indexFile);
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
    process.stdout.write(
      `BolNote server (${isProd ? 'production' : 'development'}) running on http://0.0.0.0:${port} (model: ${BOLNOTE_MODEL}, GEMINI_API_KEY configured: ${isGeminiKeyConfigured()})\n`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start BolNote server:', err);
  process.exit(1);
});
