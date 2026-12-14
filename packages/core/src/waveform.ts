import { MediaValidationError } from './errors.js';
import { runMediaBuffer } from './ffmpeg.js';
import { inspectMedia } from './probe.js';
import type { MediaInfo, WaveformData } from './types.js';

/**
 * Extracts normalized waveform peaks and RMS loudness buckets directly by streaming
 * mono 8kHz 16-bit PCM audio from FFmpeg (no temporary files required).
 */
export async function extractWaveformPeaks(
  filePath: string,
  targetSamples = 600,
  options?: { media?: MediaInfo; signal?: AbortSignal },
): Promise<WaveformData> {
  const media = options?.media ?? (await inspectMedia(filePath, options?.signal));
  if (!media.hasAudio) {
    throw new MediaValidationError('Cannot extract waveform: media file has no audio stream');
  }

  const buckets = Math.max(32, Math.min(4000, Math.round(targetSamples)));

  const { stdout } = await runMediaBuffer(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-i',
      media.filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '8000',
      '-f',
      's16le',
      'pipe:1',
    ],
    options?.signal,
  );

  const totalInt16 = Math.floor(stdout.byteLength / 2);
  if (totalInt16 === 0) {
    return {
      durationSec: media.durationSec,
      sampleCount: buckets,
      peaks: new Array<number>(buckets).fill(0),
      rms: new Array<number>(buckets).fill(0),
    };
  }

  const samplesPerBucket = totalInt16 / buckets;
  const peaks: number[] = new Array<number>(buckets);
  const rms: number[] = new Array<number>(buckets);

  for (let i = 0; i < buckets; i++) {
    const startIdx = Math.floor(i * samplesPerBucket);
    const endIdx = Math.min(totalInt16, Math.max(startIdx + 1, Math.floor((i + 1) * samplesPerBucket)));

    let maxAbs = 0;
    let sumSq = 0;
    const count = endIdx - startIdx;

    for (let s = startIdx; s < endIdx; s++) {
      const sample = stdout.readInt16LE(s * 2) / 32768;
      const abs = Math.abs(sample);
      if (abs > maxAbs) maxAbs = abs;
      sumSq += sample * sample;
    }

    peaks[i] = Number(Math.min(1, maxAbs).toFixed(4));
    rms[i] = Number(Math.min(1, Math.sqrt(sumSq / Math.max(1, count))).toFixed(4));
  }

  return {
    durationSec: media.durationSec,
    sampleCount: buckets,
    peaks,
    rms,
  };
}
