import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createAppServer } from './server.ts';

const { app, server } = createAppServer();

if (process.env.NODE_ENV !== 'production') {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const distDir = path.resolve(import.meta.dirname, 'dist');
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'), (err) => {
      if (err && !res.headersSent) res.status(404).send('Application bundle not found.');
    });
  });
}

const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`MyScholar server listening on port ${port}`);
});
