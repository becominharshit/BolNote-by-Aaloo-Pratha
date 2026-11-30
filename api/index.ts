import { createApiApp } from '../src/server/apiApp.js';

const app = createApiApp();

app.use('/api', (_req, res) => {
  res.status(404).json({ code: 'NOT_FOUND', error: 'API route not found' });
});

export default app;
