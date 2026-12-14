import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Streams a media file with proper HTTP Range (206 Partial Content) support
 * so browser <video> and <audio> elements can scrub smoothly.
 */
export async function sendFileWithRange(
  req: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  mimeType: string,
  downloadName?: string,
): Promise<FastifyReply> {
  const fileStat = await stat(filePath);
  const totalSize = fileStat.size;

  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Type', mimeType);
  if (downloadName) {
    reply.header('Content-Disposition', `attachment; filename="${downloadName.replace(/"/g, '')}"`);
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
    const start = rawStart ? Number(rawStart) : 0;
    const end = rawEnd ? Math.min(totalSize - 1, Number(rawEnd)) : totalSize - 1;

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start ||
      start >= totalSize
    ) {
      reply.header('Content-Range', `bytes */${totalSize}`);
      return reply.code(416).send();
    }

    const chunkSize = end - start + 1;
    reply.code(206);
    reply.header('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    reply.header('Content-Length', chunkSize);
    return reply.send(createReadStream(filePath, { start, end }));
  }

  reply.code(200);
  reply.header('Content-Length', totalSize);
  return reply.send(createReadStream(filePath));
}
