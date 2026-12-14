import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ClipForgeError, MediaValidationError } from '@clipforge/core';
import { loadConfig, type ApiConfig } from './config.js';
import { ClipForgeDatabase } from './db.js';
import { JobQueue } from './queue.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerMediaRoutes } from './routes/media.js';

export interface ClipForgeAppContext {
  app: FastifyInstance;
  db: ClipForgeDatabase;
  queue: JobQueue;
  config: ApiConfig;
}

export async function createApp(
  overrides: Partial<ApiConfig> = {},
): Promise<ClipForgeAppContext> {
  const config = loadConfig(overrides);
  const db = new ClipForgeDatabase(config.dbPath);
  const queue = new JobQueue(db, config.outputsDir, config.maxConcurrency);

  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(multipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof MediaValidationError) {
      return reply.code(422).send({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    if (err instanceof ClipForgeError) {
      return reply.code(500).send({
        error: {
          code: err.code,
          message: err.message,
        },
      });
    }

    const fastifyErr = err as { statusCode?: number; code?: string; message?: string };
    const statusCode = fastifyErr.statusCode && fastifyErr.statusCode >= 400 ? fastifyErr.statusCode : 500;
    return reply.code(statusCode).send({
      error: {
        code: fastifyErr.code ?? 'INTERNAL_ERROR',
        message: statusCode >= 500 ? 'Internal server error' : (fastifyErr.message ?? 'Request error'),
      },
    });
  });

  await registerHealthRoutes(app);
  await registerMediaRoutes(app, { db, config });
  await registerJobRoutes(app, { db, queue });

  queue.start();

  app.addHook('onClose', async () => {
    await queue.shutdown();
    db.close();
  });

  return { app, db, queue, config };
}
