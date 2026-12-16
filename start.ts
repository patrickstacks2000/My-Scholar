import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createMyScholarServer } from './server.ts';

const port = Number(process.env.PORT) || 3000;
const distDir = path.resolve(import.meta.dirname, 'dist');
const vite = process.env.NODE_ENV !== 'production'
  ? await import('vite').then(({ createServer }) => createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    }))
  : null;

const server = createMyScholarServer((app) => {
  if (vite) {
    app.use(vite.middlewares);
    return;
  }

  app.use(express.static(distDir));
  app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
});

server.listen(port, '0.0.0.0', () => {
  console.log(`MyScholar server listening on http://localhost:${port}`);
});
