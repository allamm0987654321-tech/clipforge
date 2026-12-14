export interface VideoStreamInfo {
  codec: string;
  width: number;
  height: number;
  fps: number;
  pixelFormat: string | null;
}

export interface AudioStreamInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  bitRate: number | null;
}

export interface MediaInfo {
  filePath: string;
  fileName: string;
  formatName: string;
  durationSec: number;
  sizeBytes: number;
  bitRate: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
}

export interface SilenceDetectionOptions {
  /** Noise threshold in decibels (negative number, e.g. -35). */
  noiseThresholdDb?: number;
  /** Minimum contiguous silence length in seconds to flag (e.g. 0.5). */
  minSilenceDurationSec?: number;
  /** Natural speech breathing margin kept on both sides of speech segments (seconds). */
  paddingSec?: number;
  /** Minimum duration of a kept segment; tiny isolated blips shorter than this are dropped. */
  minKeepSegmentSec?: number;
}

export interface ResolvedSilenceOptions {
  noiseThresholdDb: number;
  minSilenceDurationSec: number;
  paddingSec: number;
  minKeepSegmentSec: number;
}

export interface SilenceSegment {
  id: string;
  start: number;
  end: number;
  duration: number;
}

export interface TimelineSegment {
  index: number;
  start: number;
  end: number;
  duration: number;
  kind: 'keep' | 'cut';
  silenceId?: string;
}

export interface EditDecisionList {
  sourceDurationSec: number;
  outputDurationSec: number;
  removedDurationSec: number;
  savedPercent: number;
  options: ResolvedSilenceOptions;
  silences: SilenceSegment[];
  keepSegments: TimelineSegment[];
  allSegments: TimelineSegment[];
}

export type AspectRatioPreset = 'original' | '16:9' | '9:16' | '1:1';
export type CropMode = 'crop' | 'blur-pad';

export interface ChapterDefinition {
  id: string;
  title: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  index: number;
  start: number;
  end: number;
  text: string;
}

export type SubtitleFormat = 'srt' | 'vtt';

export interface WaveformData {
  durationSec: number;
  sampleCount: number;
  peaks: number[];
  rms: number[];
}

export interface ProgressEvent {
  percent: number;
  processedSec: number;
  totalSec: number;
  speed: number | null;
  etaSec: number | null;
  frame: number | null;
}

export interface FfmpegToolVersions {
  ffmpeg: string;
  ffprobe: string;
}

export interface RenderOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ProgressEvent) => void;
}
