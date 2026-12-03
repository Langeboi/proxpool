import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { config } from './config.js';
import { migrate } from './db.js';
import { safeEqual, signSession, verifySession } from './lib/crypto.js';
import { handlers } from './jobs/handlers.js';
import { startWorker } from './jobs/queue.js';
import { consoleRoutes } from './routes/console.js';
import { infraRoutes } from './routes/infra.js';
import { manageRoutes } from './routes/manage.js';
import { startSyncLoop } from './sync/inventory.js';
import { startAutoRebalance } from './scheduler/service.js';

const app = Fastify({ logger: { level: 'info' } });
await app.register(websocket);

app.setErrorHandler((err: any, _req, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: 'invalid request', issues: err.issues });
  const code = err.statusCode ?? 500;
  if (code >= 500) app.log.error(err);
  reply.code(code).send({ error: err.message });
});

app.post('/api/auth/login', async (req, reply) => {
  const { user, password } = (req.body ?? {}) as { user?: string; password?: string };
  if (!user || !password || !safeEqual(user, config.adminUser) || !safeEqual(password, config.adminPassword)) {
    return reply.code(401).send({ error: 'wrong username or password' });
  }
  return { token: signSession(user), user };
});

await app.register(async api => {
  // Every API call needs a session: Bearer header, or ?token= for websockets.
  api.addHook('onRequest', async (req, reply) => {
    const header = req.headers.authorization?.replace(/^Bearer /, '');
    const token = header ?? (req.query as any)?.token;
    if (!verifySession(token)) return reply.code(401).send({ error: 'not signed in' });
  });
  await api.register(infraRoutes);
  await api.register(manageRoutes);
  await api.register(consoleRoutes);
}, { prefix: '/api' });

app.get('/healthz', async () => ({ ok: true }));

// In the Docker image the API also serves the built web UI (WEB_DIR), with SPA fallback.
const webDir = process.env.WEB_DIR && path.resolve(process.env.WEB_DIR);
if (webDir && existsSync(path.join(webDir, 'index.html'))) {
  await app.register(fastifyStatic, { root: webDir, wildcard: false });
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api')) return reply.code(404).send({ error: 'not found' });
    return reply.sendFile('index.html');
  });
}

await migrate();
startWorker(handlers);
startSyncLoop(config.syncIntervalSeconds, msg => app.log.warn(msg));
startAutoRebalance(msg => app.log.info(msg));
await app.listen({ port: config.port, host: '0.0.0.0' });
