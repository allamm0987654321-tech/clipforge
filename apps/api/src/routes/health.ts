import type { FastifyInstance } from 'fastify';
import { checkFfmpegInstallation } from '@clipforge/core';

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  const startedAt = Date.now();

  app.get('/api/health', async (_req, reply) => {
    try {
      const tools = await checkFfmpegInstallation();
      return reply.send({
        status: 'ok',
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        tools,
      });
    } catch (err: unknown) {
      return reply.code(503).send({
        error: {
          code: 'FFMPEG_UNAVAILABLE',
          message: err instanceof Error ? err.message : 'FFmpeg health check failed',
        },
      });
    }
  });
}
