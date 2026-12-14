import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { MediaValidationError } from './errors.js';
import { runFfmpegWithProgress } from './ffmpeg.js';
import { inspectMedia } from './probe.js';
import type {
  AspectRatioPreset,
  ChapterDefinition,
  CropMode,
  MediaInfo,
  RenderOptions,
} from './types.js';

export interface ExtractClipOptions extends RenderOptions {
  startSec: number;
  endSec: number;
  aspectRatio?: AspectRatioPreset;
  cropMode?: CropMode;
  media?: MediaInfo;
}

export interface ClipResult {
  chapterId?: string;
  title?: string;
  outputPath: string;
  durationSec: number;
  width: number | null;
  height: number | null;
}

export function getTargetDimensions(
  preset: AspectRatioPreset,
  sourceWidth?: number,
  sourceHeight?: number,
): { width: number; height: number } | null {
  if (preset === 'original') return null;

  const isHighRes = Math.max(sourceWidth ?? 0, sourceHeight ?? 0) >= 1600;
  switch (preset) {
    case '16:9':
      return isHighRes ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
    case '9:16':
      return isHighRes ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
    case '1:1':
      return isHighRes ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  }
}

export function slugifyFilename(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'clip';
}

export async function extractClip(
  inputPath: string,
  outputPath: string,
  options: ExtractClipOptions,
): Promise<ClipResult> {
  const media = options.media ?? (await inspectMedia(inputPath, options.signal));
  const start = Math.max(0, options.startSec);
  const end = Math.min(media.durationSec, options.endSec);

  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.1) {
    throw new MediaValidationError(
      `Invalid clip time range: start=${options.startSec}, end=${options.endSec}`,
    );
  }

  const clipDuration = Number((end - start).toFixed(3));
  const resolvedOut = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedOut), { recursive: true });

  const aspectRatio = options.aspectRatio ?? 'original';
  const cropMode = options.cropMode ?? 'crop';
  const targetDims = media.hasVideo
    ? getTargetDimensions(aspectRatio, media.video?.width, media.video?.height)
    : null;

  const args: string[] = [
    '-ss',
    start.toFixed(3),
    '-i',
    media.filePath,
    '-t',
    clipDuration.toFixed(3),
  ];

  if (media.hasVideo && targetDims) {
    const { width: w, height: h } = targetDims;
    if (cropMode === 'blur-pad') {
      const filterComplex = [
        `[0:v]split=2[bg][fg]`,
        `[bg]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=20:5,eq=brightness=-0.12[bgblur]`,
        `[fg]scale=${w}:${h}:force_original_aspect_ratio=decrease[fgfit]`,
        `[bgblur][fgfit]overlay=(W-w)/2:(H-h)/2,setsar=1[vout]`,
      ].join(';');
      args.push('-filter_complex', filterComplex, '-map', '[vout]');
      if (media.hasAudio) {
        args.push('-map', '0:a?');
      }
    } else {
      args.push(
        '-vf',
        `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`,
      );
    }
  }

  if (media.hasVideo) {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    );
  }

  if (media.hasAudio) {
    const ext = path.extname(resolvedOut).toLowerCase();
    if (!media.hasVideo && ext === '.mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', '192k');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k');
    }
  }

  args.push(resolvedOut);

  await runFfmpegWithProgress(args, clipDuration, {
    signal: options.signal,
    onProgress: options.onProgress,
  });

  const probed = await inspectMedia(resolvedOut, options.signal);
  return {
    outputPath: resolvedOut,
    durationSec: probed.durationSec,
    width: probed.video?.width ?? null,
    height: probed.video?.height ?? null,
  };
}

export async function batchExtractClips(
  inputPath: string,
  outputDir: string,
  chapters: ChapterDefinition[],
  options: RenderOptions & {
    aspectRatio?: AspectRatioPreset;
    cropMode?: CropMode;
    media?: MediaInfo;
  } = {},
): Promise<ClipResult[]> {
  if (chapters.length === 0) {
    throw new MediaValidationError('At least one chapter/clip range is required');
  }

  const media = options.media ?? (await inspectMedia(inputPath, options.signal));
  const resolvedDir = path.resolve(outputDir);
  await mkdir(resolvedDir, { recursive: true });

  const ext = media.hasVideo ? '.mp4' : '.m4a';
  const totalDuration = chapters.reduce(
    (sum, ch) => sum + Math.max(0.1, Math.min(media.durationSec, ch.end) - Math.max(0, ch.start)),
    0,
  );

  let completedDuration = 0;
  const results: ClipResult[] = [];

  for (let i = 0; i < chapters.length; i++) {
    const chapter = chapters[i]!;
    const idxPrefix = String(i + 1).padStart(2, '0');
    const filename = `${idxPrefix}-${slugifyFilename(chapter.title)}${ext}`;
    const outPath = path.join(resolvedDir, filename);
    const clipLen = Math.max(
      0.1,
      Math.min(media.durationSec, chapter.end) - Math.max(0, chapter.start),
    );

    const clip = await extractClip(media.filePath, outPath, {
      startSec: chapter.start,
      endSec: chapter.end,
      aspectRatio: options.aspectRatio,
      cropMode: options.cropMode,
      media,
      signal: options.signal,
      onProgress: (p) => {
        if (!options.onProgress) return;
        const aggProcessed = completedDuration + p.processedSec;
        const percent = Math.max(
          0,
          Math.min(100, Number(((aggProcessed / Math.max(totalDuration, 0.001)) * 100).toFixed(1))),
        );
        options.onProgress({
          percent,
          processedSec: Number(aggProcessed.toFixed(2)),
          totalSec: Number(totalDuration.toFixed(2)),
          speed: p.speed,
          etaSec:
            p.speed && p.speed > 0
              ? Number((Math.max(0, totalDuration - aggProcessed) / p.speed).toFixed(1))
              : null,
          frame: p.frame,
        });
      },
    });

    completedDuration += clipLen;
    results.push({
      ...clip,
      chapterId: chapter.id,
      title: chapter.title,
    });
  }

  return results;
}
