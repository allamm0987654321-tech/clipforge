export class ClipForgeError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ClipForgeError';
    this.code = code;
    this.details = details;
  }
}

export class FfmpegNotFoundError extends ClipForgeError {
  constructor(binary: 'ffmpeg' | 'ffprobe') {
    super(
      'FFMPEG_NOT_FOUND',
      `Required binary "${binary}" was not found on PATH. Install FFmpeg to use ClipForge.`,
      { binary },
    );
    this.name = 'FfmpegNotFoundError';
  }
}

export class FfmpegExecutionError extends ClipForgeError {
  public readonly exitCode: number | null;
  public readonly stderr: string;

  constructor(message: string, exitCode: number | null, stderr: string) {
    super('FFMPEG_EXECUTION_ERROR', message, { exitCode, stderr });
    this.name = 'FfmpegExecutionError';
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export class JobCancelledError extends ClipForgeError {
  constructor(message = 'Operation was cancelled') {
    super('JOB_CANCELLED', message);
    this.name = 'JobCancelledError';
  }
}

export class MediaValidationError extends ClipForgeError {
  constructor(message: string, details?: unknown) {
    super('MEDIA_VALIDATION_ERROR', message, details);
    this.name = 'MediaValidationError';
  }
}
