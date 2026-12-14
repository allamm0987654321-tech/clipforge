import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type ClipForgeAppContext } from '../src/app.js';

async function waitForJobTerminal(ctx: ClipForgeAppContext, jobId: string, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await ctx.app.inject({ method: 'GET', url: `/api/jobs/${jobId}` });
    const job = res.json();
    if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('ClipForge API end-to-end integration', () => {
  let tmpDir: string;
  let ctx: ClipForgeAppContext;
  let sampleMediaId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-api-test-'));
    ctx = await createApp({
      dataDir: tmpDir,
      maxConcurrency: 2,
    });
  }, 30_000);

  afterAll(async () => {
    await ctx.app.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('reports healthy status with detected FFmpeg and FFprobe versions', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.tools.ffmpeg).toContain('ffmpeg');
    expect(body.tools.ffprobe).toContain('ffprobe');
  });

  it('generates sample media, supports Range streaming, and returns waveform + EDL', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/media/sample' });
    expect(res.statusCode).toBe(201);

    const media = res.json();
    sampleMediaId = media.id;
    expect(media.durationSec).toBeGreaterThanOrEqual(17.5);
    expect(media.lastEdl.silences).toHaveLength(3);
    expect(media.chapters).toHaveLength(4);
    expect(media.subtitles).toHaveLength(4);
    expect(media.storedPath).toBeUndefined(); // internal path never leaked

    // HTTP 206 Partial Content check for video scrubbing
    const streamRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/media/${sampleMediaId}/stream`,
      headers: { range: 'bytes=0-1023' },
    });
    expect(streamRes.statusCode).toBe(206);
    expect(streamRes.headers['accept-ranges']).toBe('bytes');
    expect(streamRes.headers['content-range']).toMatch(/^bytes 0-1023\/\d+$/);
    expect(streamRes.rawPayload.byteLength).toBe(1024);
  }, 60_000);

  it('updates chapters, exports shifted WebVTT subtitles, and runs a real trim-silence job', async () => {
    // Export shifted VTT
    const vttRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/media/${sampleMediaId}/subtitles/export?format=vtt&shifted=true`,
    });
    expect(vttRes.statusCode).toBe(200);
    expect(vttRes.body.startsWith('WEBVTT')).toBe(true);

    // Enqueue trim-silence job
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: {
        type: 'trim-silence',
        mediaId: sampleMediaId,
        options: {
          noiseThresholdDb: -35,
          minSilenceDurationSec: 0.5,
          paddingSec: 0.12,
          alsoShiftSubtitles: true,
        },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const queued = createRes.json();

    const finished = await waitForJobTerminal(ctx, queued.id);
    expect(finished.status).toBe('COMPLETED');
    expect(finished.outputs).toHaveLength(3); // trimmed MP4 + EDL JSON + shifted SRT
    expect(finished.outputs[0].durationSec).toBeLessThan(13.5);

    // Stream rendered output
    const outRes = await ctx.app.inject({
      method: 'GET',
      url: finished.outputs[0].streamUrl,
    });
    expect(outRes.statusCode).toBe(200);
    expect(outRes.headers['content-type']).toBe('video/mp4');

    // Paginated job listing
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/jobs?page=1&pageSize=10&mediaId=${sampleMediaId}`,
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json();
    expect(listed.data.length).toBeGreaterThanOrEqual(1);
    expect(listed.pagination.totalItems).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('returns consistent error shapes for 404 and 422 boundary failures', async () => {
    const notFound = await ctx.app.inject({ method: 'GET', url: '/api/media/med_missing' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json().error.code).toBe('NOT_FOUND');

    const badJob = await ctx.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: { type: 'extract-clips', mediaId: sampleMediaId, options: { chapters: [] } },
    });
    expect(badJob.statusCode).toBe(422);
    expect(badJob.json().error.code).toBe('VALIDATION_ERROR');
  });
});
