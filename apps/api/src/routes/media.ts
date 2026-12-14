import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import {
  buildEditDecisionList,
  detectSilence,
  extractWaveformPeaks,
  generateSampleMedia,
  inspectMedia,
  parseSubtitles,
  serializeSrt,
  serializeVtt,
  shiftSubtitlesForEdl,
} from '@clipforge/core';
import type { ApiConfig } from '../config.js';
import type { ClipForgeDatabase, MediaAssetRecord } from '../db.js';
import { sendFileWithRange } from '../range.js';
import {
  SilenceOptionsSchema,
  UpdateChaptersSchema,
  UpdateSubtitlesSchema,
} from '../schemas.js';

export function serializeMediaDto(record: MediaAssetRecord) {
  return {
    id: record.id,
    originalName: record.originalName,
    mimeType: record.mimeType,
    durationSec: record.durationSec,
    sizeBytes: record.sizeBytes,
    hasVideo: record.hasVideo,
    hasAudio: record.hasAudio,
    width: record.width,
    height: record.height,
    fps: record.fps,
    video: record.metadata.video,
    audio: record.metadata.audio,
    streamUrl: `/api/media/${record.id}/stream`,
    hasWaveform: record.waveform !== null,
    lastEdl: record.lastEdl,
    chapters: record.chapters,
    subtitles: record.subtitles,
    createdAt: record.createdAt,
  };
}

function guessMediaMime(fileName: string, fallback?: string): string {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.mkv':
      return 'video/x-matroska';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
      return 'audio/ogg';
    default:
      return fallback || 'application/octet-stream';
  }
}

export async function registerMediaRoutes(
  app: FastifyInstance,
  deps: { db: ClipForgeDatabase; config: ApiConfig },
): Promise<void> {
  const { db, config } = deps;

  app.get('/api/media', async (_req, reply) => {
    const items = db.listMedia().map(serializeMediaDto);
    return reply.send({ data: items });
  });

  app.post('/api/media', async (req, reply) => {
    const part = await req.file();
    if (!part) {
      return reply.code(400).send({
        error: {
          code: 'MISSING_FILE',
          message: 'Multipart form must include a media file field',
        },
      });
    }

    await mkdir(config.uploadsDir, { recursive: true });
    const id = `med_${randomUUID().slice(0, 12)}`;
    const safeExt = path.extname(part.filename || '.mp4').replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
    const storedPath = path.join(config.uploadsDir, `${id}${safeExt}`);

    try {
      await pipeline(part.file, createWriteStream(storedPath));
      const info = await inspectMedia(storedPath);
      const mimeType = guessMediaMime(part.filename || safeExt, part.mimetype);

      const record: MediaAssetRecord = {
        id,
        originalName: part.filename || `${id}${safeExt}`,
        storedPath,
        mimeType,
        durationSec: info.durationSec,
        sizeBytes: info.sizeBytes,
        hasVideo: info.hasVideo,
        hasAudio: info.hasAudio,
        width: info.video?.width ?? null,
        height: info.video?.height ?? null,
        fps: info.video?.fps ?? null,
        metadata: info,
        waveform: null,
        lastEdl: null,
        chapters: [],
        subtitles: [],
        createdAt: new Date().toISOString(),
      };

      db.insertMedia(record);
      return reply.code(201).send(serializeMediaDto(record));
    } catch (err: unknown) {
      await unlink(storedPath).catch(() => {});
      throw err;
    }
  });

  app.post('/api/media/sample', async (_req, reply) => {
    await mkdir(config.uploadsDir, { recursive: true });
    const id = `med_${randomUUID().slice(0, 12)}`;
    const storedPath = path.join(config.uploadsDir, `${id}-sample.mp4`);

    const sample = await generateSampleMedia(storedPath);
    const [waveform, silenceAnalysis] = await Promise.all([
      extractWaveformPeaks(storedPath, 420, { media: sample.media }),
      detectSilence(storedPath, {
        noiseThresholdDb: -35,
        minSilenceDurationSec: 0.5,
        paddingSec: 0.12,
      }),
    ]);

    const record: MediaAssetRecord = {
      id,
      originalName: 'clipforge-studio-sample.mp4',
      storedPath,
      mimeType: 'video/mp4',
      durationSec: sample.media.durationSec,
      sizeBytes: sample.media.sizeBytes,
      hasVideo: sample.media.hasVideo,
      hasAudio: sample.media.hasAudio,
      width: sample.media.video?.width ?? null,
      height: sample.media.video?.height ?? null,
      fps: sample.media.video?.fps ?? null,
      metadata: sample.media,
      waveform,
      lastEdl: silenceAnalysis.edl,
      chapters: sample.chapters,
      subtitles: sample.cues,
      createdAt: new Date().toISOString(),
    };

    db.insertMedia(record);
    return reply.code(201).send({
      ...serializeMediaDto(record),
      waveform,
    });
  });

  app.get<{ Params: { id: string } }>('/api/media/:id', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }
    return reply.send(serializeMediaDto(asset));
  });

  app.delete<{ Params: { id: string } }>('/api/media/:id', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }
    db.deleteMedia(asset.id);
    await unlink(asset.storedPath).catch(() => {});
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>('/api/media/:id/stream', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }
    return sendFileWithRange(req, reply, asset.storedPath, asset.mimeType);
  });

  app.get<{ Params: { id: string }; Querystring: { samples?: string } }>(
    '/api/media/:id/waveform',
    async (req, reply) => {
      const asset = db.getMediaById(req.params.id);
      if (!asset) {
        return reply.code(404).send({
          error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
        });
      }

      const requestedSamples = req.query.samples ? Number(req.query.samples) : 420;
      const samples =
        Number.isFinite(requestedSamples) && requestedSamples >= 32
          ? Math.min(2000, Math.round(requestedSamples))
          : 420;

      if (asset.waveform && asset.waveform.sampleCount === samples) {
        return reply.send(asset.waveform);
      }

      const waveform = await extractWaveformPeaks(asset.storedPath, samples, {
        media: asset.metadata,
      });
      db.updateMediaWaveform(asset.id, waveform);
      return reply.send(waveform);
    },
  );

  app.post<{ Params: { id: string } }>('/api/media/:id/analyze-silence', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }

    const parsed = SilenceOptionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid silence analysis parameters',
          details: parsed.error.flatten(),
        },
      });
    }

    const { preserveSilenceIds, ...detectOpts } = parsed.data;
    const { silences } = await detectSilence(asset.storedPath, detectOpts);
    const edl = buildEditDecisionList(asset.durationSec, silences, detectOpts, preserveSilenceIds);
    db.updateMediaEdl(asset.id, edl);

    return reply.send({ edl });
  });

  app.put<{ Params: { id: string } }>('/api/media/:id/chapters', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }

    const parsed = UpdateChaptersSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid chapters payload',
          details: parsed.error.flatten(),
        },
      });
    }

    db.updateMediaChapters(asset.id, parsed.data.chapters);
    return reply.send({ chapters: parsed.data.chapters });
  });

  app.put<{ Params: { id: string } }>('/api/media/:id/subtitles', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }

    const parsed = UpdateSubtitlesSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid subtitles payload',
          details: parsed.error.flatten(),
        },
      });
    }

    const cues =
      'cues' in parsed.data
        ? parsed.data.cues
        : parseSubtitles(parsed.data.rawContent, parsed.data.format).cues;

    db.updateMediaSubtitles(asset.id, cues);
    return reply.send({ cues });
  });

  app.get<{
    Params: { id: string };
    Querystring: { format?: 'srt' | 'vtt'; shifted?: string };
  }>('/api/media/:id/subtitles/export', async (req, reply) => {
    const asset = db.getMediaById(req.params.id);
    if (!asset) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: `Media asset "${req.params.id}" not found` },
      });
    }

    const format = req.query.format === 'vtt' ? 'vtt' : 'srt';
    const shouldShift = req.query.shifted === 'true' && asset.lastEdl !== null;
    const cues = shouldShift ? shiftSubtitlesForEdl(asset.subtitles, asset.lastEdl!) : asset.subtitles;
    const body = format === 'vtt' ? serializeVtt(cues) : serializeSrt(cues);
    const baseName = path.parse(asset.originalName).name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `${baseName}${shouldShift ? '-trimmed' : ''}.${format}`;

    reply.header(
      'Content-Type',
      format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
    );
    reply.header('Content-Disposition', `attachment; filename="${fileName}"`);
    return reply.send(body);
  });
}
