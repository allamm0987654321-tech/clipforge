import type {
  AspectRatioPreset,
  ChapterDefinition,
  CropMode,
  EditDecisionList,
  HealthResponse,
  JobRecord,
  MediaAsset,
  SubtitleCue,
  WaveformData,
} from './types';

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) {
        message = body.error.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return handleResponse<HealthResponse>(await fetch('/api/health'));
}

export async function listMedia(): Promise<MediaAsset[]> {
  const res = await handleResponse<{ data: MediaAsset[] }>(await fetch('/api/media'));
  return res.data;
}

export async function uploadMediaFile(file: File): Promise<MediaAsset> {
  const form = new FormData();
  form.append('file', file);
  return handleResponse<MediaAsset>(
    await fetch('/api/media', {
      method: 'POST',
      body: form,
    }),
  );
}

export async function generateSampleMediaAsset(): Promise<MediaAsset> {
  return handleResponse<MediaAsset>(
    await fetch('/api/media/sample', { method: 'POST' }),
  );
}

export async function deleteMediaAsset(id: string): Promise<void> {
  await handleResponse<void>(await fetch(`/api/media/${id}`, { method: 'DELETE' }));
}

export async function fetchWaveform(mediaId: string, samples = 420): Promise<WaveformData> {
  return handleResponse<WaveformData>(
    await fetch(`/api/media/${mediaId}/waveform?samples=${samples}`),
  );
}

export async function analyzeMediaSilence(
  mediaId: string,
  params: {
    noiseThresholdDb: number;
    minSilenceDurationSec: number;
    paddingSec: number;
    preserveSilenceIds?: string[];
  },
): Promise<EditDecisionList> {
  const res = await handleResponse<{ edl: EditDecisionList }>(
    await fetch(`/api/media/${mediaId}/analyze-silence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),
  );
  return res.edl;
}

export async function saveChapters(
  mediaId: string,
  chapters: ChapterDefinition[],
): Promise<ChapterDefinition[]> {
  const res = await handleResponse<{ chapters: ChapterDefinition[] }>(
    await fetch(`/api/media/${mediaId}/chapters`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapters }),
    }),
  );
  return res.chapters;
}

export async function saveSubtitleCues(
  mediaId: string,
  cues: SubtitleCue[],
): Promise<SubtitleCue[]> {
  const res = await handleResponse<{ cues: SubtitleCue[] }>(
    await fetch(`/api/media/${mediaId}/subtitles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cues }),
    }),
  );
  return res.cues;
}

export async function uploadRawSubtitles(
  mediaId: string,
  rawContent: string,
  format?: 'srt' | 'vtt',
): Promise<SubtitleCue[]> {
  const res = await handleResponse<{ cues: SubtitleCue[] }>(
    await fetch(`/api/media/${mediaId}/subtitles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawContent, format }),
    }),
  );
  return res.cues;
}

export async function listJobs(): Promise<JobRecord[]> {
  const res = await handleResponse<{ data: JobRecord[] }>(
    await fetch('/api/jobs?page=1&pageSize=30'),
  );
  return res.data;
}

export async function enqueueTrimSilenceJob(
  mediaId: string,
  options: {
    noiseThresholdDb: number;
    minSilenceDurationSec: number;
    paddingSec: number;
    preserveSilenceIds: string[];
    alsoShiftSubtitles: boolean;
  },
): Promise<JobRecord> {
  return handleResponse<JobRecord>(
    await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'trim-silence',
        mediaId,
        options,
      }),
    }),
  );
}

export async function enqueueExtractClipsJob(
  mediaId: string,
  options: {
    chapters: ChapterDefinition[];
    aspectRatio: AspectRatioPreset;
    cropMode: CropMode;
  },
): Promise<JobRecord> {
  return handleResponse<JobRecord>(
    await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'extract-clips',
        mediaId,
        options,
      }),
    }),
  );
}

export async function enqueueBurnSubtitlesJob(
  mediaId: string,
  options: {
    fontSize: number;
    cues: SubtitleCue[];
  },
): Promise<JobRecord> {
  return handleResponse<JobRecord>(
    await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'burn-subtitles',
        mediaId,
        options,
      }),
    }),
  );
}

export async function cancelJob(jobId: string): Promise<JobRecord> {
  return handleResponse<JobRecord>(
    await fetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' }),
  );
}

export function subscribeToJobEvents(handlers: {
  onSnapshot: (jobs: JobRecord[]) => void;
  onJobUpdate: (job: JobRecord) => void;
}): () => void {
  const source = new EventSource('/api/jobs/events');

  source.addEventListener('snapshot', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as { jobs: JobRecord[] };
      handlers.onSnapshot(payload.jobs);
    } catch {
      // ignore malformed event
    }
  });

  source.addEventListener('job', (ev) => {
    try {
      const job = JSON.parse((ev as MessageEvent).data) as JobRecord;
      handlers.onJobUpdate(job);
    } catch {
      // ignore malformed event
    }
  });

  return () => {
    source.close();
  };
}
