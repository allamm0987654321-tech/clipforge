import { spawn } from 'node:child_process';
import {
  FfmpegExecutionError,
  FfmpegNotFoundError,
  JobCancelledError,
} from './errors.js';
import type { FfmpegToolVersions, ProgressEvent, RenderOptions } from './types.js';

export function resolveBinary(binary: 'ffmpeg' | 'ffprobe'): string {
  if (binary === 'ffmpeg' && process.env.FFMPEG_PATH) {
    return process.env.FFMPEG_PATH;
  }
  if (binary === 'ffprobe' && process.env.FFPROBE_PATH) {
    return process.env.FFPROBE_PATH;
  }
  return binary;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
}

export async function runMediaProcess(
  binary: 'ffmpeg' | 'ffprobe',
  args: string[],
  signal?: AbortSignal,
): Promise<ProcessResult> {
  if (signal?.aborted) {
    throw new JobCancelledError();
  }

  const exe = resolveBinary(binary);

  return new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      child.kill('SIGKILL');
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      signal?.removeEventListener('abort', onAbort);
      if (err.code === 'ENOENT') {
        reject(new FfmpegNotFoundError(binary));
      } else {
        reject(new FfmpegExecutionError(err.message, null, stderr));
      }
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new JobCancelledError());
        return;
      }
      if (code !== 0) {
        const tail = stderr
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(-3)
          .join(' | ');
        reject(
          new FfmpegExecutionError(
            `${binary} exited with code ${code ?? 'unknown'}${tail ? `: ${tail}` : ''}`,
            code,
            stderr.trim(),
          ),
        );
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export async function runMediaBuffer(
  binary: 'ffmpeg' | 'ffprobe',
  args: string[],
  signal?: AbortSignal,
): Promise<{ stdout: Buffer; stderr: string }> {
  if (signal?.aborted) {
    throw new JobCancelledError();
  }

  const exe = resolveBinary(binary);

  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const chunks: Buffer[] = [];
    let stderr = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      child.kill('SIGKILL');
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      signal?.removeEventListener('abort', onAbort);
      if (err.code === 'ENOENT') {
        reject(new FfmpegNotFoundError(binary));
      } else {
        reject(new FfmpegExecutionError(err.message, null, stderr));
      }
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new JobCancelledError());
        return;
      }
      if (code !== 0) {
        const tail = stderr
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(-3)
          .join(' | ');
        reject(
          new FfmpegExecutionError(
            `${binary} exited with code ${code ?? 'unknown'}${tail ? `: ${tail}` : ''}`,
            code,
            stderr.trim(),
          ),
        );
        return;
      }
      resolve({ stdout: Buffer.concat(chunks), stderr });
    });
  });
}

export async function checkFfmpegInstallation(): Promise<FfmpegToolVersions> {
  const [ffmpegRes, ffprobeRes] = await Promise.all([
    runMediaProcess('ffmpeg', ['-version']),
    runMediaProcess('ffprobe', ['-version']),
  ]);

  const ffmpegLine = ffmpegRes.stdout.split(/\r?\n/)[0]?.trim() ?? 'unknown';
  const ffprobeLine = ffprobeRes.stdout.split(/\r?\n/)[0]?.trim() ?? 'unknown';

  return {
    ffmpeg: ffmpegLine,
    ffprobe: ffprobeLine,
  };
}

export function parseTimeStringToSeconds(value: string): number | null {
  const match = value.trim().match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

export async function runFfmpegWithProgress(
  args: string[],
  totalDurationSec: number,
  options: RenderOptions = {},
): Promise<{ stderr: string }> {
  const { signal, onProgress } = options;

  if (signal?.aborted) {
    throw new JobCancelledError();
  }

  const exe = resolveBinary('ffmpeg');
  const finalArgs = ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args];

  return new Promise((resolve, reject) => {
    const child = spawn(exe, finalArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stderr = '';
    let buffer = '';
    let aborted = false;

    const current: Record<string, string> = {};

    const emitProgress = (forceDone = false) => {
      if (!onProgress) return;

      let processedSec = 0;
      if (current.out_time_us && current.out_time_us !== 'N/A') {
        const us = Number(current.out_time_us);
        if (Number.isFinite(us) && us >= 0) {
          processedSec = us / 1_000_000;
        }
      } else if (current.out_time) {
        const parsed = parseTimeStringToSeconds(current.out_time);
        if (parsed !== null) {
          processedSec = parsed;
        }
      }

      const speedMatch = current.speed?.match(/([\d.]+)x/);
      const speed = speedMatch ? Number(speedMatch[1]) : null;
      const frameNum = current.frame ? Number(current.frame) : null;
      const frame = frameNum !== null && Number.isFinite(frameNum) ? frameNum : null;

      const safeTotal = Math.max(totalDurationSec, 0.001);
      const rawPercent = forceDone ? 100 : (processedSec / safeTotal) * 100;
      const percent = Math.max(0, Math.min(100, Number(rawPercent.toFixed(1))));

      let etaSec: number | null = null;
      if (forceDone) {
        etaSec = 0;
      } else if (speed && speed > 0 && totalDurationSec > processedSec) {
        etaSec = Number(((totalDurationSec - processedSec) / speed).toFixed(1));
      }

      onProgress({
        percent,
        processedSec: Number(Math.min(processedSec, totalDurationSec).toFixed(2)),
        totalSec: Number(totalDurationSec.toFixed(2)),
        speed: speed !== null && Number.isFinite(speed) ? Number(speed.toFixed(2)) : null,
        etaSec,
        frame,
      });
    };

    const onAbort = () => {
      aborted = true;
      child.kill('SIGKILL');
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const eqIdx = line.indexOf('=');
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();
        current[key] = val;

        if (key === 'progress') {
          emitProgress(val === 'end');
        }
      }
    });

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      signal?.removeEventListener('abort', onAbort);
      if (err.code === 'ENOENT') {
        reject(new FfmpegNotFoundError('ffmpeg'));
      } else {
        reject(new FfmpegExecutionError(err.message, null, stderr));
      }
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new JobCancelledError());
        return;
      }
      if (code !== 0) {
        const tail = stderr
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(-3)
          .join(' | ');
        reject(
          new FfmpegExecutionError(
            `ffmpeg exited with code ${code ?? 'unknown'}${tail ? `: ${tail}` : ''}`,
            code,
            stderr.trim(),
          ),
        );
        return;
      }
      emitProgress(true);
      resolve({ stderr });
    });
  });
}

/**
 * Escapes a filesystem path for use inside an FFmpeg filter argument (e.g., subtitles='...').
 * Handles Windows drive letters (C:) and backslashes cleanly.
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}
