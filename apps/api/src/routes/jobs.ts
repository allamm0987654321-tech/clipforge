import type { FastifyInstance } from 'fastify';
import type { ClipForgeDatabase, JobRecord } from '../db.js';
import type { JobQueue } from '../queue.js';
import { sendFileWithRange } from '../range.js';
import { CreateJobSchema, ListJobsQuerySchema } from '../schemas.js';

export function serializeJobDto(job: JobRecord) {
  return {
    id: job.id,
    mediaId: job.mediaId,
    type: job.type,
    status: job.status,
    payload: job.payload,
    progress: job.progress,
    outputs: job.outputs.map((out) => ({
      index: out.index,
      label: out.label,
      fileName: out.fileName,
      mimeType: out.mimeType,
      sizeBytes: out.sizeBytes,
      durationSec: out.durationSec,
      width: out.width,
      height: out.height,
      streamUrl: `/api/jobs/${job.id}/outputs/${out.index}`,
      downloadUrl: `/api/jobs/${job.id}/outputs/${out.index}?download=1`,
    })),
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  };
}

export async function registerJobRoutes(
  app: FastifyInstance,
  deps: { db: ClipForgeDatabase; queue: JobQueue },
): Promise<void> {
  const { db, queue } = deps;

  app.get('/api/jobs', async (req, reply) => {
    const parsed = ListJobsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid job listing query parameters',
          details: parsed.error.flatten(),
        },
      });
    }

    const { page, pageSize, status, mediaId } = parsed.data;
    const { data, totalItems } = db.listJobs({ page, pageSize, status, mediaId });

    return reply.send({
      data: data.map(serializeJobDto),
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
      },
    });
  });

  app.post('/api/jobs', async (req, reply) => {
    const parsed = CreateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid job request payload',
          details: parsed.error.flatten(),
        },
      });
    }

    const media = db.getMediaById(parsed.data.mediaId);
    if (!media) {
      return reply.code(404).send({
        error: {
          code: 'NOT_FOUND',
          message: `Media asset "${parsed.data.mediaId}" not found`,
        },
      });
    }

    const job = queue.enqueue(parsed.data);
    return reply.code(201).send(serializeJobDto(job));
  });

  // Global SSE stream for live render queue updates
  app.get('/api/jobs/events', async (req, reply) => {
    reply.hijack();
    const raw = reply.raw;

    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': req.headers.origin ?? '*',
    });

    const writeEvent = (event: string, data: unknown) => {
      if (!raw.writableEnded) {
        raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const initial = db.listJobs({ page: 1, pageSize: 25 }).data.map(serializeJobDto);
    writeEvent('snapshot', { jobs: initial });

    const unsubscribe = queue.subscribeAll((job) => {
      writeEvent('job', serializeJobDto(job));
    });

    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) {
        raw.write(': keep-alive\n\n');
      }
    }, 15_000);

    req.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!raw.writableEnded) {
        raw.end();
      }
    });
  });

  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = db.getJobById(req.params.id);
    if (!job) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Job "${req.params.id}" not found` },
      });
    }
    return reply.send(serializeJobDto(job));
  });

  app.post<{ Params: { id: string } }>('/api/jobs/:id/cancel', async (req, reply) => {
    const cancelled = queue.cancel(req.params.id);
    if (!cancelled) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Job "${req.params.id}" not found` },
      });
    }
    return reply.send(serializeJobDto(cancelled));
  });

  // Per-job SSE progress stream
  app.get<{ Params: { id: string } }>('/api/jobs/:id/events', async (req, reply) => {
    const existing = db.getJobById(req.params.id);
    if (!existing) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Job "${req.params.id}" not found` },
      });
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': req.headers.origin ?? '*',
    });

    const send = (job: JobRecord) => {
      if (!raw.writableEnded) {
        raw.write(`event: job\ndata: ${JSON.stringify(serializeJobDto(job))}\n\n`);
      }
    };

    send(existing);
    if (
      existing.status === 'COMPLETED' ||
      existing.status === 'FAILED' ||
      existing.status === 'CANCELLED'
    ) {
      raw.end();
      return;
    }

    const unsubscribe = queue.subscribe(existing.id, (updated) => {
      send(updated);
      if (
        updated.status === 'COMPLETED' ||
        updated.status === 'FAILED' ||
        updated.status === 'CANCELLED'
      ) {
        cleanup();
      }
    });

    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) {
        raw.write(': keep-alive\n\n');
      }
    }, 15_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!raw.writableEnded) {
        raw.end();
      }
    };

    req.raw.on('close', cleanup);
  });

  app.get<{
    Params: { id: string; index: string };
    Querystring: { download?: string };
  }>('/api/jobs/:id/outputs/:index', async (req, reply) => {
    const job = db.getJobById(req.params.id);
    if (!job) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Job "${req.params.id}" not found` },
      });
    }

    const idx = Number(req.params.index);
    const output = Number.isInteger(idx) ? job.outputs[idx] : undefined;
    if (!output) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Output index "${req.params.index}" not found` },
      });
    }

    return sendFileWithRange(
      req,
      reply,
      output.filePath,
      output.mimeType,
      req.query.download === '1' ? output.fileName : undefined,
    );
  });
}
