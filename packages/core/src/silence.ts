import { mkdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MediaValidationError } from './errors.js';
import { runFfmpegWithProgress, runMediaProcess } from './ffmpeg.js';
import { inspectMedia } from './probe.js';
import type {
  EditDecisionList,
  MediaInfo,
  RenderOptions,
  ResolvedSilenceOptions,
  SilenceDetectionOptions,
  SilenceSegment,
  TimelineSegment,
} from './types.js';

export const DEFAULT_SILENCE_OPTIONS: ResolvedSilenceOptions = {
  noiseThresholdDb: -35,
  minSilenceDurationSec: 0.5,
  paddingSec: 0.12,
  minKeepSegmentSec: 0.2,
};

function roundTime(value: number): number {
  return Number(Math.max(0, value).toFixed(3));
}

export function resolveSilenceOptions(
  options?: SilenceDetectionOptions,
): ResolvedSilenceOptions {
  return {
    noiseThresholdDb: options?.noiseThresholdDb ?? DEFAULT_SILENCE_OPTIONS.noiseThresholdDb,
    minSilenceDurationSec:
      options?.minSilenceDurationSec ?? DEFAULT_SILENCE_OPTIONS.minSilenceDurationSec,
    paddingSec: options?.paddingSec ?? DEFAULT_SILENCE_OPTIONS.paddingSec,
    minKeepSegmentSec:
      options?.minKeepSegmentSec ?? DEFAULT_SILENCE_OPTIONS.minKeepSegmentSec,
  };
}

/**
 * Pure parser for FFmpeg silencedetect stderr logs.
 * Handles both complete silence ranges and trailing silence running to EOF.
 */
export function parseSilenceDetectStderr(
  stderr: string,
  totalDurationSec: number,
): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  let openStart: number | null = null;
  let seq = 1;

  const lines = stderr.split(/\r?\n/);
  for (const line of lines) {
    const startMatch = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (startMatch) {
      const val = Number(startMatch[1]);
      if (Number.isFinite(val)) {
        openStart = Math.max(0, Math.min(totalDurationSec, val));
      }
      continue;
    }

    const endMatch = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (endMatch && openStart !== null) {
      const rawEnd = Number(endMatch[1]);
      if (Number.isFinite(rawEnd)) {
        const end = Math.max(openStart, Math.min(totalDurationSec, rawEnd));
        const duration = roundTime(end - openStart);
        if (duration > 0) {
          segments.push({
            id: `sil_${seq++}`,
            start: roundTime(openStart),
            end: roundTime(end),
            duration,
          });
        }
      }
      openStart = null;
    }
  }

  // Silence extending to the very end of the media
  if (openStart !== null && totalDurationSec > openStart) {
    const duration = roundTime(totalDurationSec - openStart);
    if (duration > 0.05) {
      segments.push({
        id: `sil_${seq++}`,
        start: roundTime(openStart),
        end: roundTime(totalDurationSec),
        duration,
      });
    }
  }

  return segments;
}

/**
 * Builds an Edit Decision List (EDL) from raw detected silence ranges.
 * Applies speech padding so cuts sound natural, respects user-preserved silences,
 * merges touching keep intervals, and drops sub-threshold blips.
 */
export function buildEditDecisionList(
  durationSec: number,
  silences: SilenceSegment[],
  options?: SilenceDetectionOptions,
  preserveSilenceIds?: Iterable<string>,
): EditDecisionList {
  const resolved = resolveSilenceOptions(options);
  const preserved = new Set(preserveSilenceIds ?? []);

  // Compute effective cut intervals after speech padding
  const effectiveCuts: Array<{ start: number; end: number; silenceId: string }> = [];

  for (const silence of silences) {
    if (preserved.has(silence.id)) continue;

    // Leave natural breathing room on edges adjacent to speech (not media boundaries)
    const padLeft = silence.start > 0.01 ? resolved.paddingSec : 0;
    const padRight = silence.end < durationSec - 0.01 ? resolved.paddingSec : 0;

    const cutStart = roundTime(silence.start + padLeft);
    const cutEnd = roundTime(silence.end - padRight);

    if (cutEnd - cutStart >= 0.05) {
      effectiveCuts.push({ start: cutStart, end: cutEnd, silenceId: silence.id });
    }
  }

  effectiveCuts.sort((a, b) => a.start - b.start);

  // Build alternating keep/cut timeline
  const rawSegments: TimelineSegment[] = [];
  let cursor = 0;

  for (const cut of effectiveCuts) {
    const start = Math.max(cursor, cut.start);
    const end = Math.min(durationSec, cut.end);
    if (end <= start) continue;

    if (start > cursor + 0.001) {
      rawSegments.push({
        index: 0,
        start: roundTime(cursor),
        end: roundTime(start),
        duration: roundTime(start - cursor),
        kind: 'keep',
      });
    }

    rawSegments.push({
      index: 0,
      start: roundTime(start),
      end: roundTime(end),
      duration: roundTime(end - start),
      kind: 'cut',
      silenceId: cut.silenceId,
    });

    cursor = end;
  }

  if (durationSec > cursor + 0.001) {
    rawSegments.push({
      index: 0,
      start: roundTime(cursor),
      end: roundTime(durationSec),
      duration: roundTime(durationSec - cursor),
      kind: 'keep',
    });
  }

  // Filter tiny isolated keep blips shorter than minKeepSegmentSec unless it's the only speech
  const keepCount = rawSegments.filter((s) => s.kind === 'keep').length;
  const cleaned: TimelineSegment[] = [];

  for (const seg of rawSegments) {
    const isTinyBlip =
      seg.kind === 'keep' && keepCount > 1 && seg.duration < resolved.minKeepSegmentSec;
    const normalizedKind: 'keep' | 'cut' = isTinyBlip ? 'cut' : seg.kind;

    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.kind === normalizedKind) {
      prev.end = seg.end;
      prev.duration = roundTime(prev.end - prev.start);
    } else {
      cleaned.push({
        ...seg,
        kind: normalizedKind,
      });
    }
  }

  const allSegments = cleaned.map((seg, index) => ({ ...seg, index }));
  const keepSegments = allSegments
    .filter((seg) => seg.kind === 'keep')
    .map((seg, index) => ({ ...seg, index }));

  const outputDurationSec = roundTime(
    keepSegments.reduce((acc, seg) => acc + seg.duration, 0),
  );
  const removedDurationSec = roundTime(Math.max(0, durationSec - outputDurationSec));
  const savedPercent =
    durationSec > 0
      ? Number(((removedDurationSec / durationSec) * 100).toFixed(1))
      : 0;

  return {
    sourceDurationSec: roundTime(durationSec),
    outputDurationSec,
    removedDurationSec,
    savedPercent,
    options: resolved,
    silences,
    keepSegments,
    allSegments,
  };
}

export async function detectSilence(
  filePath: string,
  options?: SilenceDetectionOptions,
  signal?: AbortSignal,
): Promise<{ media: MediaInfo; silences: SilenceSegment[]; edl: EditDecisionList }> {
  const media = await inspectMedia(filePath, signal);
  if (!media.hasAudio) {
    throw new MediaValidationError('Cannot detect silence: input file has no audio stream');
  }

  const resolved = resolveSilenceOptions(options);
  const filter = `silencedetect=noise=${resolved.noiseThresholdDb}dB:d=${resolved.minSilenceDurationSec}`;

  const { stderr } = await runMediaProcess(
    'ffmpeg',
    ['-hide_banner', '-i', media.filePath, '-af', filter, '-f', 'null', '-'],
    signal,
  );

  const silences = parseSilenceDetectStderr(stderr, media.durationSec);
  const edl = buildEditDecisionList(media.durationSec, silences, resolved);

  return { media, silences, edl };
}

export function buildTrimFilterGraph(
  keepSegments: TimelineSegment[],
  hasVideo: boolean,
  hasAudio: boolean,
): { filterGraph: string; mapArgs: string[] } {
  const lines: string[] = [];
  const concatInputs: string[] = [];

  keepSegments.forEach((seg, idx) => {
    const start = seg.start.toFixed(3);
    const end = seg.end.toFixed(3);

    if (hasVideo) {
      lines.push(`[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${idx}]`);
      concatInputs.push(`[v${idx}]`);
    }
    if (hasAudio) {
      lines.push(`[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${idx}]`);
      concatInputs.push(`[a${idx}]`);
    }
  });

  const vFlag = hasVideo ? 1 : 0;
  const aFlag = hasAudio ? 1 : 0;
  const outStreams = `${hasVideo ? '[outv]' : ''}${hasAudio ? '[outa]' : ''}`;
  lines.push(
    `${concatInputs.join('')}concat=n=${keepSegments.length}:v=${vFlag}:a=${aFlag}${outStreams}`,
  );

  const mapArgs: string[] = [];
  if (hasVideo) mapArgs.push('-map', '[outv]');
  if (hasAudio) mapArgs.push('-map', '[outa]');

  return {
    filterGraph: lines.join(';\n'),
    mapArgs,
  };
}

export async function renderTrimmedMedia(
  inputPath: string,
  outputPath: string,
  edl: EditDecisionList,
  options: RenderOptions & { media?: MediaInfo } = {},
): Promise<{ outputPath: string; outputDurationSec: number }> {
  if (edl.keepSegments.length === 0) {
    throw new MediaValidationError(
      'Cannot render trimmed media: no speech segments remain after silence removal',
    );
  }

  const media = options.media ?? (await inspectMedia(inputPath, options.signal));
  const resolvedOut = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedOut), { recursive: true });

  const { filterGraph, mapArgs } = buildTrimFilterGraph(
    edl.keepSegments,
    media.hasVideo,
    media.hasAudio,
  );

  // Use inline -filter_complex for universal FFmpeg 4..9 compatibility;
  // fall back to -/filter_complex script file only for massive graphs (>24 KB).
  let filterScriptPath: string | null = null;
  let filterArgs: string[];
  if (filterGraph.length > 24_000) {
    filterScriptPath = path.join(os.tmpdir(), `clipforge-filter-${randomUUID()}.txt`);
    await writeFile(filterScriptPath, filterGraph, 'utf8');
    filterArgs = ['-/filter_complex', filterScriptPath];
  } else {
    filterArgs = ['-filter_complex', filterGraph.replace(/\n/g, '')];
  }

  try {
    const codecArgs: string[] = [];
    if (media.hasVideo) {
      codecArgs.push(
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
        codecArgs.push('-c:a', 'libmp3lame', '-b:a', '192k');
      } else if (!media.hasVideo && ext === '.wav') {
        codecArgs.push('-c:a', 'pcm_s16le');
      } else {
        codecArgs.push('-c:a', 'aac', '-b:a', '192k');
      }
    }

    const args = ['-i', media.filePath, ...filterArgs, ...mapArgs, ...codecArgs, resolvedOut];

    await runFfmpegWithProgress(args, edl.outputDurationSec, options);

    const verified = await inspectMedia(resolvedOut, options.signal);
    return {
      outputPath: resolvedOut,
      outputDurationSec: verified.durationSec,
    };
  } finally {
    if (filterScriptPath) {
      await unlink(filterScriptPath).catch(() => {});
    }
  }
}
