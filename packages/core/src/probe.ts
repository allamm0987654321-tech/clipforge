import { stat } from 'node:fs/promises';
import path from 'node:path';
import { MediaValidationError } from './errors.js';
import { runMediaProcess } from './ffmpeg.js';
import type { AudioStreamInfo, MediaInfo, VideoStreamInfo } from './types.js';

interface RawFfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  pix_fmt?: string;
  sample_rate?: string;
  channels?: number;
  bit_rate?: string;
}

interface RawFfprobeOutput {
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams?: RawFfprobeStream[];
}

function parseFrameRate(rate?: string): number {
  if (!rate || rate === '0/0') return 0;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(3));
    }
  }
  const parsed = Number(rate);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(3)) : 0;
}

export async function inspectMedia(
  filePath: string,
  signal?: AbortSignal,
): Promise<MediaInfo> {
  const absolutePath = path.resolve(filePath);
  let fileStat;
  try {
    fileStat = await stat(absolutePath);
  } catch {
    throw new MediaValidationError(`Media file not found: ${absolutePath}`);
  }

  if (!fileStat.isFile()) {
    throw new MediaValidationError(`Path is not a file: ${absolutePath}`);
  }

  const { stdout } = await runMediaProcess(
    'ffprobe',
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      absolutePath,
    ],
    signal,
  );

  let parsed: RawFfprobeOutput;
  try {
    parsed = JSON.parse(stdout) as RawFfprobeOutput;
  } catch {
    throw new MediaValidationError('Failed to parse ffprobe JSON output');
  }

  const streams = parsed.streams ?? [];
  const rawVideo = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png');
  const rawAudio = streams.find((s) => s.codec_type === 'audio');

  if (!rawVideo && !rawAudio) {
    throw new MediaValidationError('File contains neither video nor audio streams');
  }

  const durationSec = Number(parsed.format?.duration ?? 0);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new MediaValidationError('Could not determine positive media duration');
  }

  const video: VideoStreamInfo | null = rawVideo
    ? {
        codec: rawVideo.codec_name ?? 'unknown',
        width: Number(rawVideo.width ?? 0),
        height: Number(rawVideo.height ?? 0),
        fps: parseFrameRate(rawVideo.avg_frame_rate) || parseFrameRate(rawVideo.r_frame_rate),
        pixelFormat: rawVideo.pix_fmt ?? null,
      }
    : null;

  const audio: AudioStreamInfo | null = rawAudio
    ? {
        codec: rawAudio.codec_name ?? 'unknown',
        sampleRate: Number(rawAudio.sample_rate ?? 0),
        channels: Number(rawAudio.channels ?? 0),
        bitRate: rawAudio.bit_rate ? Number(rawAudio.bit_rate) : null,
      }
    : null;

  const bitRateRaw = parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : null;

  return {
    filePath: absolutePath,
    fileName: path.basename(absolutePath),
    formatName: parsed.format?.format_name ?? 'unknown',
    durationSec: Number(durationSec.toFixed(3)),
    sizeBytes: fileStat.size,
    bitRate: bitRateRaw !== null && Number.isFinite(bitRateRaw) ? bitRateRaw : null,
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    video,
    audio,
  };
}
