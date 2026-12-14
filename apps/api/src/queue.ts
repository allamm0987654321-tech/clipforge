import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  batchExtractClips,
  buildEditDecisionList,
  burnSubtitles,
  detectSilence,
  JobCancelledError,
  MediaValidationError,
  renderTrimmedMedia,
  serializeSrt,
  shiftSubtitlesForEdl,
  type AspectRatioPreset,
  type ChapterDefinition,
  type CropMode,
  type ProgressEvent,
  type SilenceDetectionOptions,
  type SubtitleCue,
} from '@clipforge/core';
import type { ClipForgeDatabase, JobOutputFile, JobRecord } from './db.js';
import type { CreateJobInput } from './schemas.js';

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.wav':
      return 'audio/wav';
    case '.srt':
      return 'application/x-subrip; charset=utf-8';
    case '.vtt':
      return 'text/vtt; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

export class JobQueue {
  private readonly db: ClipForgeDatabase;
  private readonly outputsDir: string;
  private readonly maxConcurrency: number;
  private readonly pendingIds: string[] = [];
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly events = new EventEmitter();
  private closed = false;

  constructor(db: ClipForgeDatabase, outputsDir: string, maxConcurrency = 2) {
    this.db = db;
    this.outputsDir = outputsDir;
    this.maxConcurrency = Math.max(1, maxConcurrency);
    this.events.setMaxListeners(100);
  }

  public start(): void {
    const { pendingJobIds } = this.db.recoverJobsOnStartup();
    for (const id of pendingJobIds) {
      this.pendingIds.push(id);
    }
    this.drain();
  }

  public async shutdown(): Promise<void> {
    this.closed = true;
    this.pendingIds.length = 0;
    for (const controller of this.activeControllers.values()) {
      controller.abort();
    }
    // Wait briefly for active workers to unwind
    const deadline = Date.now() + 3000;
    while (this.activeControllers.size > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  public subscribe(jobId: string, listener: (job: JobRecord) => void): () => void {
    const channel = `job:${jobId}`;
    this.events.on(channel, listener);
    return () => {
      this.events.off(channel, listener);
    };
  }

  public subscribeAll(listener: (job: JobRecord) => void): () => void {
    this.events.on('job:*', listener);
    return () => {
      this.events.off('job:*', listener);
    };
  }

  private broadcast(job: JobRecord): void {
    this.events.emit(`job:${job.id}`, job);
    this.events.emit('job:*', job);
  }

  public enqueue(input: CreateJobInput): JobRecord {
    const media = this.db.getMediaById(input.mediaId);
    if (!media) {
      throw new MediaValidationError(`Media asset "${input.mediaId}" not found`);
    }

    const job: JobRecord = {
      id: `job_${randomUUID().slice(0, 12)}`,
      mediaId: input.mediaId,
      type: input.type,
      status: 'QUEUED',
      payload: (input.options ?? {}) as Record<string, unknown>,
      progress: {
        percent: 0,
        processedSec: 0,
        totalSec: media.durationSec,
        speed: null,
        etaSec: null,
        frame: null,
      },
      outputs: [],
      errorMessage: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
    };

    this.db.insertJob(job);
    this.pendingIds.push(job.id);
    this.broadcast(job);
    this.drain();

    return job;
  }

  public cancel(jobId: string): JobRecord | null {
    const job = this.db.getJobById(jobId);
    if (!job) return null;

    if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
      return job;
    }

    const pendingIndex = this.pendingIds.indexOf(jobId);
    if (pendingIndex !== -1) {
      this.pendingIds.splice(pendingIndex, 1);
      const updated = this.db.updateJob(jobId, {
        status: 'CANCELLED',
        errorMessage: 'Cancelled by user before execution',
        completedAt: new Date().toISOString(),
      });
      if (updated) this.broadcast(updated);
      return updated;
    }

    const controller = this.activeControllers.get(jobId);
    if (controller) {
      controller.abort();
      const updated = this.db.updateJob(jobId, {
        status: 'CANCELLED',
        errorMessage: 'Cancelled by user',
        completedAt: new Date().toISOString(),
      });
      if (updated) this.broadcast(updated);
      return updated;
    }

    return job;
  }

  private drain(): void {
    if (this.closed) return;
    while (this.activeControllers.size < this.maxConcurrency && this.pendingIds.length > 0) {
      const nextId = this.pendingIds.shift()!;
      void this.runJob(nextId);
    }
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.db.getJobById(jobId);
    if (!job || job.status !== 'QUEUED') {
      return;
    }

    const media = this.db.getMediaById(job.mediaId);
    if (!media) {
      const failed = this.db.updateJob(jobId, {
        status: 'FAILED',
        errorMessage: 'Source media asset no longer exists',
        completedAt: new Date().toISOString(),
      });
      if (failed) this.broadcast(failed);
      return;
    }

    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    const started = this.db.updateJob(jobId, {
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
    });
    if (started) this.broadcast(started);

    let lastBroadcastAt = 0;
    const onProgress = (progress: ProgressEvent) => {
      const now = Date.now();
      if (progress.percent < 100 && now - lastBroadcastAt < 180) {
        return;
      }
      lastBroadcastAt = now;
      const updated = this.db.updateJob(jobId, { progress });
      if (updated) this.broadcast(updated);
    };

    try {
      const jobDir = path.join(this.outputsDir, jobId);
      await mkdir(jobDir, { recursive: true });
      const outputs: JobOutputFile[] = [];

      if (job.type === 'trim-silence') {
        const opts = job.payload as SilenceDetectionOptions & {
          preserveSilenceIds?: string[];
          alsoShiftSubtitles?: boolean;
        };

        const detected = await detectSilence(media.storedPath, opts, controller.signal);
        const edl = buildEditDecisionList(
          media.durationSec,
          detected.silences,
          opts,
          opts.preserveSilenceIds,
        );
        this.db.updateMediaEdl(media.id, edl);

        const baseName = path.parse(media.originalName).name.replace(/[^a-zA-Z0-9_-]/g, '_');
        const ext = media.hasVideo ? '.mp4' : '.m4a';
        const outPath = path.join(jobDir, `${baseName}-trimmed${ext}`);

        const trimmed = await renderTrimmedMedia(media.storedPath, outPath, edl, {
          media: media.metadata,
          signal: controller.signal,
          onProgress,
        });

        const fileStat = await stat(trimmed.outputPath);
        outputs.push({
          index: 0,
          label: `Trimmed media (${edl.savedPercent}% shorter)`,
          fileName: path.basename(trimmed.outputPath),
          filePath: trimmed.outputPath,
          mimeType: guessMime(trimmed.outputPath),
          sizeBytes: fileStat.size,
          durationSec: trimmed.outputDurationSec,
          width: media.width,
          height: media.height,
        });

        // Save EDL JSON artifact
        const edlPath = path.join(jobDir, `${baseName}-edl.json`);
        await writeFile(edlPath, JSON.stringify(edl, null, 2), 'utf8');
        const edlStat = await stat(edlPath);
        outputs.push({
          index: outputs.length,
          label: 'Edit Decision List (EDL JSON)',
          fileName: path.basename(edlPath),
          filePath: edlPath,
          mimeType: guessMime(edlPath),
          sizeBytes: edlStat.size,
          durationSec: null,
          width: null,
          height: null,
        });

        // Shift subtitles if present & requested
        if (opts.alsoShiftSubtitles !== false && media.subtitles.length > 0) {
          const shifted = shiftSubtitlesForEdl(media.subtitles, edl);
          const srtPath = path.join(jobDir, `${baseName}-trimmed.srt`);
          await writeFile(srtPath, serializeSrt(shifted), 'utf8');
          const srtStat = await stat(srtPath);
          outputs.push({
            index: outputs.length,
            label: `Resynced subtitles (${shifted.length} cues)`,
            fileName: path.basename(srtPath),
            filePath: srtPath,
            mimeType: guessMime(srtPath),
            sizeBytes: srtStat.size,
            durationSec: null,
            width: null,
            height: null,
          });
        }
      } else if (job.type === 'extract-clips') {
        const opts = job.payload as {
          chapters: ChapterDefinition[];
          aspectRatio?: AspectRatioPreset;
          cropMode?: CropMode;
        };

        const clips = await batchExtractClips(media.storedPath, jobDir, opts.chapters, {
          aspectRatio: opts.aspectRatio ?? 'original',
          cropMode: opts.cropMode ?? 'crop',
          media: media.metadata,
          signal: controller.signal,
          onProgress,
        });

        for (let i = 0; i < clips.length; i++) {
          const clip = clips[i]!;
          const clipStat = await stat(clip.outputPath);
          outputs.push({
            index: i,
            label: clip.title ?? `Clip ${i + 1}`,
            fileName: path.basename(clip.outputPath),
            filePath: clip.outputPath,
            mimeType: guessMime(clip.outputPath),
            sizeBytes: clipStat.size,
            durationSec: clip.durationSec,
            width: clip.width,
            height: clip.height,
          });
        }
      } else if (job.type === 'burn-subtitles') {
        const opts = job.payload as { fontSize?: number; cues?: SubtitleCue[] };
        const cues = opts.cues && opts.cues.length > 0 ? opts.cues : media.subtitles;
        if (cues.length === 0) {
          throw new MediaValidationError('No subtitle cues available to burn into video');
        }

        const baseName = path.parse(media.originalName).name.replace(/[^a-zA-Z0-9_-]/g, '_');
        const srtPath = path.join(jobDir, `${baseName}.srt`);
        await writeFile(srtPath, serializeSrt(cues), 'utf8');

        const outPath = path.join(jobDir, `${baseName}-subtitled.mp4`);
        const burned = await burnSubtitles(media.storedPath, srtPath, outPath, {
          media: media.metadata,
          fontSize: opts.fontSize ?? 22,
          signal: controller.signal,
          onProgress,
        });

        const fileStat = await stat(burned.outputPath);
        outputs.push({
          index: 0,
          label: 'Video with burned subtitles',
          fileName: path.basename(burned.outputPath),
          filePath: burned.outputPath,
          mimeType: guessMime(burned.outputPath),
          sizeBytes: fileStat.size,
          durationSec: burned.durationSec,
          width: media.width,
          height: media.height,
        });
      }

      const completed = this.db.updateJob(jobId, {
        status: 'COMPLETED',
        outputs,
        progress: {
          percent: 100,
          processedSec: media.durationSec,
          totalSec: media.durationSec,
          speed: null,
          etaSec: 0,
          frame: null,
        },
        completedAt: new Date().toISOString(),
      });
      if (completed) this.broadcast(completed);
    } catch (err: unknown) {
      if (err instanceof JobCancelledError || controller.signal.aborted) {
        const cancelled = this.db.updateJob(jobId, {
          status: 'CANCELLED',
          errorMessage: 'Cancelled by user',
          completedAt: new Date().toISOString(),
        });
        if (cancelled) this.broadcast(cancelled);
      } else {
        const message = err instanceof Error ? err.message : 'Unexpected processing error';
        const failed = this.db.updateJob(jobId, {
          status: 'FAILED',
          errorMessage: message,
          completedAt: new Date().toISOString(),
        });
        if (failed) this.broadcast(failed);
      }
    } finally {
      this.activeControllers.delete(jobId);
      this.drain();
    }
  }
}
