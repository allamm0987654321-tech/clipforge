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

export interface ResolvedSilenceOptions {
  noiseThresholdDb: number;
  minSilenceDurationSec: number;
  paddingSec: number;
  minKeepSegmentSec: number;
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

export interface WaveformData {
  durationSec: number;
  sampleCount: number;
  peaks: number[];
  rms: number[];
}

export interface MediaAsset {
  id: string;
  originalName: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
  streamUrl: string;
  hasWaveform: boolean;
  lastEdl: EditDecisionList | null;
  chapters: ChapterDefinition[];
  subtitles: SubtitleCue[];
  createdAt: string;
  waveform?: WaveformData;
}

export type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type JobType = 'trim-silence' | 'extract-clips' | 'burn-subtitles';

export interface ProgressEvent {
  percent: number;
  processedSec: number;
  totalSec: number;
  speed: number | null;
  etaSec: number | null;
  frame: number | null;
}

export interface JobOutputFile {
  index: number;
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  streamUrl: string;
  downloadUrl: string;
}

export interface JobRecord {
  id: string;
  mediaId: string;
  type: JobType;
  status: JobStatus;
  payload: Record<string, unknown>;
  progress: ProgressEvent;
  outputs: JobOutputFile[];
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface HealthResponse {
  status: string;
  uptimeSec: number;
  tools: {
    ffmpeg: string;
    ffprobe: string;
  };
}
