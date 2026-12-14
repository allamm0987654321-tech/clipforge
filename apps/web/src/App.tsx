import { useCallback, useEffect, useMemo, useState } from 'react';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import { MediaBin } from './components/MediaBin';
import { RenderQueue } from './components/RenderQueue';
import { TopBar } from './components/TopBar';
import { VideoMonitor, type PreviewOutputState } from './components/VideoMonitor';
import { WaveformTimeline } from './components/WaveformTimeline';
import {
  analyzeMediaSilence,
  cancelJob,
  deleteMediaAsset,
  enqueueBurnSubtitlesJob,
  enqueueExtractClipsJob,
  enqueueTrimSilenceJob,
  fetchHealth,
  fetchWaveform,
  generateSampleMediaAsset,
  listJobs,
  listMedia,
  saveChapters,
  saveSubtitleCues,
  subscribeToJobEvents,
  uploadMediaFile,
  uploadRawSubtitles,
} from './lib/api';
import type {
  AspectRatioPreset,
  ChapterDefinition,
  CropMode,
  EditDecisionList,
  HealthResponse,
  JobOutputFile,
  JobRecord,
  MediaAsset,
  SubtitleCue,
  WaveformData,
} from './lib/types';

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthChecking, setHealthChecking] = useState(true);
  const [mediaList, setMediaList] = useState<MediaAsset[]>([]);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [waveform, setWaveform] = useState<WaveformData | null>(null);
  const [loadingWaveform, setLoadingWaveform] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);
  const [seekVersion, setSeekVersion] = useState(0);
  const [previewOutput, setPreviewOutput] = useState<PreviewOutputState | null>(null);

  const [activeTab, setActiveTab] = useState<InspectorTab>('silence');

  // Silence controls
  const [noiseThresholdDb, setNoiseThresholdDb] = useState(-35);
  const [minSilenceDurationSec, setMinSilenceDurationSec] = useState(0.5);
  const [paddingSec, setPaddingSec] = useState(0.12);
  const [alsoShiftSubtitles, setAlsoShiftSubtitles] = useState(true);
  const [edl, setEdl] = useState<EditDecisionList | null>(null);
  const [preservedSilenceIds, setPreservedSilenceIds] = useState<Set<string>>(new Set());
  const [analyzingSilence, setAnalyzingSilence] = useState(false);

  // Clips controls
  const [chapters, setChapters] = useState<ChapterDefinition[]>([]);
  const [aspectRatio, setAspectRatio] = useState<AspectRatioPreset>('original');
  const [cropMode, setCropMode] = useState<CropMode>('blur-pad');

  // Subtitles controls
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);

  // Jobs & status
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [queueOpen, setQueueOpen] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [generatingSample, setGeneratingSample] = useState(false);
  const [submittingJob, setSubmittingJob] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const notify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4200);
  }, []);

  const selectedMedia = useMemo(
    () => mediaList.find((m) => m.id === selectedMediaId) ?? null,
    [mediaList, selectedMediaId],
  );

  // Initial load + SSE job subscription
  useEffect(() => {
    void fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null))
      .finally(() => setHealthChecking(false));

    void listMedia()
      .then((items) => {
        setMediaList(items);
        if (items[0]) {
          setSelectedMediaId(items[0].id);
        }
      })
      .catch((err) => notify(err instanceof Error ? err.message : 'Failed to load media', true));

    void listJobs()
      .then(setJobs)
      .catch(() => {});

    const unsubscribe = subscribeToJobEvents({
      onSnapshot: (snapshotJobs) => setJobs(snapshotJobs),
      onJobUpdate: (updated) => {
        setJobs((prev) => {
          const exists = prev.some((j) => j.id === updated.id);
          if (!exists) return [updated, ...prev];
          return prev.map((j) => (j.id === updated.id ? updated : j));
        });
      },
    });

    return unsubscribe;
  }, [notify]);

  // Load waveform, EDL, chapters, and subtitles when selected media changes
  useEffect(() => {
    setPreviewOutput(null);
    setCurrentTime(0);
    setPreservedSilenceIds(new Set());

    if (!selectedMedia) {
      setWaveform(null);
      setEdl(null);
      setChapters([]);
      setSubtitles([]);
      return;
    }

    setChapters(selectedMedia.chapters);
    setSubtitles(selectedMedia.subtitles);
    setEdl(selectedMedia.lastEdl);

    if (selectedMedia.waveform) {
      setWaveform(selectedMedia.waveform);
    } else if (selectedMedia.hasAudio) {
      setWaveform(null);
      setLoadingWaveform(true);
      void fetchWaveform(selectedMedia.id, 420)
        .then(setWaveform)
        .catch(() => {})
        .finally(() => setLoadingWaveform(false));
    }

    if (!selectedMedia.lastEdl && selectedMedia.hasAudio) {
      setAnalyzingSilence(true);
      void analyzeMediaSilence(selectedMedia.id, {
        noiseThresholdDb,
        minSilenceDurationSec,
        paddingSec,
      })
        .then(setEdl)
        .catch(() => {})
        .finally(() => setAnalyzingSilence(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMediaId]);

  const handleSeek = (sec: number) => {
    setPreviewOutput(null);
    setCurrentTime(sec);
    setSeekVersion((v) => v + 1);
  };

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    try {
      const created = await uploadMediaFile(file);
      setMediaList((prev) => [created, ...prev]);
      setSelectedMediaId(created.id);
      notify(`Loaded ${created.originalName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed', true);
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateSample = async () => {
    setGeneratingSample(true);
    try {
      const created = await generateSampleMediaAsset();
      setMediaList((prev) => [created, ...prev]);
      setSelectedMediaId(created.id);
      if (created.waveform) setWaveform(created.waveform);
      if (created.lastEdl) setEdl(created.lastEdl);
      setChapters(created.chapters);
      setSubtitles(created.subtitles);
      notify('Sample studio recording synthesized with 3 silences and captions');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sample synthesis failed', true);
    } finally {
      setGeneratingSample(false);
    }
  };

  const handleDeleteMedia = async (id: string) => {
    try {
      await deleteMediaAsset(id);
      setMediaList((prev) => {
        const next = prev.filter((m) => m.id !== id);
        if (selectedMediaId === id) {
          setSelectedMediaId(next[0]?.id ?? null);
        }
        return next;
      });
      notify('Media deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const runSilenceAnalysis = async (nextPreserved?: Set<string>) => {
    if (!selectedMedia) return;
    setAnalyzingSilence(true);
    try {
      const preservedList = Array.from(nextPreserved ?? preservedSilenceIds);
      const nextEdl = await analyzeMediaSilence(selectedMedia.id, {
        noiseThresholdDb,
        minSilenceDurationSec,
        paddingSec,
        preserveSilenceIds: preservedList,
      });
      setEdl(nextEdl);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Silence analysis failed', true);
    } finally {
      setAnalyzingSilence(false);
    }
  };

  const handleToggleSilence = (silenceId: string) => {
    const next = new Set(preservedSilenceIds);
    if (next.has(silenceId)) {
      next.delete(silenceId);
    } else {
      next.add(silenceId);
    }
    setPreservedSilenceIds(next);
    void runSilenceAnalysis(next);
  };

  const handleExportTrimmed = async () => {
    if (!selectedMedia) return;
    setSubmittingJob(true);
    try {
      await enqueueTrimSilenceJob(selectedMedia.id, {
        noiseThresholdDb,
        minSilenceDurationSec,
        paddingSec,
        preserveSilenceIds: Array.from(preservedSilenceIds),
        alsoShiftSubtitles,
      });
      setQueueOpen(true);
      notify('Silence trim render queued');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to queue trim job', true);
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleSaveChapters = async () => {
    if (!selectedMedia) return;
    try {
      const saved = await saveChapters(selectedMedia.id, chapters);
      setChapters(saved);
      setMediaList((prev) =>
        prev.map((m) => (m.id === selectedMedia.id ? { ...m, chapters: saved } : m)),
      );
      notify('Chapters saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save chapters', true);
    }
  };

  const handleExportClips = async () => {
    if (!selectedMedia || chapters.length === 0) return;
    setSubmittingJob(true);
    try {
      await saveChapters(selectedMedia.id, chapters);
      await enqueueExtractClipsJob(selectedMedia.id, {
        chapters,
        aspectRatio,
        cropMode,
      });
      setQueueOpen(true);
      notify(`Queued ${chapters.length} clip export(s)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to queue clip export', true);
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleSaveSubtitles = async () => {
    if (!selectedMedia) return;
    try {
      const saved = await saveSubtitleCues(selectedMedia.id, subtitles);
      setSubtitles(saved);
      setMediaList((prev) =>
        prev.map((m) => (m.id === selectedMedia.id ? { ...m, subtitles: saved } : m)),
      );
      notify('Subtitles saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save subtitles', true);
    }
  };

  const handleUploadSubtitleFile = async (file: File) => {
    if (!selectedMedia) return;
    try {
      const text = await file.text();
      const format = file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
      const saved = await uploadRawSubtitles(selectedMedia.id, text, format);
      setSubtitles(saved);
      setMediaList((prev) =>
        prev.map((m) => (m.id === selectedMedia.id ? { ...m, subtitles: saved } : m)),
      );
      notify(`Imported ${saved.length} subtitle cues`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Subtitle import failed', true);
    }
  };

  const handleBurnSubtitles = async (fontSize: number) => {
    if (!selectedMedia || subtitles.length === 0) return;
    setSubmittingJob(true);
    try {
      await saveSubtitleCues(selectedMedia.id, subtitles);
      await enqueueBurnSubtitlesJob(selectedMedia.id, { fontSize, cues: subtitles });
      setQueueOpen(true);
      notify('Subtitle burn-in queued');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to queue burn-in', true);
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      await cancelJob(jobId);
      notify('Job cancelled');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cancel failed', true);
    }
  };

  const handlePreviewOutput = (output: JobOutputFile) => {
    setPreviewOutput({
      label: output.label,
      streamUrl: output.streamUrl,
      mimeType: output.mimeType,
    });
  };

  const activeJobCount = jobs.filter(
    (j) => j.status === 'QUEUED' || j.status === 'RUNNING',
  ).length;

  return (
    <div className="studio-shell">
      <TopBar
        health={health}
        healthChecking={healthChecking}
        uploading={uploading}
        generatingSample={generatingSample}
        activeJobCount={activeJobCount}
        queueOpen={queueOpen}
        onUploadFile={(f) => void handleUploadFile(f)}
        onGenerateSample={() => void handleGenerateSample()}
        onToggleQueue={() => setQueueOpen((o) => !o)}
      />

      <main className="workspace-grid">
        <MediaBin
          items={mediaList}
          selectedId={selectedMediaId}
          onSelect={setSelectedMediaId}
          onDelete={(id) => void handleDeleteMedia(id)}
          onDropFile={(f) => void handleUploadFile(f)}
        />

        <div className="center-stage">
          <VideoMonitor
            media={selectedMedia}
            previewOutput={previewOutput}
            onClearPreview={() => setPreviewOutput(null)}
            currentTime={currentTime}
            seekVersion={seekVersion}
            onTimeUpdate={setCurrentTime}
            activeSubtitles={subtitles}
            aspectGuide={activeTab === 'clips' ? aspectRatio : 'original'}
            onUploadClick={(f) => void handleUploadFile(f)}
            onGenerateSample={() => void handleGenerateSample()}
            generatingSample={generatingSample}
          />

          <WaveformTimeline
            durationSec={selectedMedia?.durationSec ?? 0}
            currentTime={currentTime}
            waveform={waveform}
            edl={edl}
            preservedSilenceIds={preservedSilenceIds}
            chapters={chapters}
            loadingWaveform={loadingWaveform}
            onSeek={handleSeek}
            onToggleSilence={handleToggleSilence}
          />
        </div>

        <InspectorPanel
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          media={selectedMedia}
          currentTime={currentTime}
          noiseThresholdDb={noiseThresholdDb}
          minSilenceDurationSec={minSilenceDurationSec}
          paddingSec={paddingSec}
          alsoShiftSubtitles={alsoShiftSubtitles}
          edl={edl}
          analyzingSilence={analyzingSilence}
          onChangeNoiseThreshold={setNoiseThresholdDb}
          onChangeMinSilence={setMinSilenceDurationSec}
          onChangePadding={setPaddingSec}
          onChangeAlsoShiftSubtitles={setAlsoShiftSubtitles}
          onReanalyzeSilence={() => void runSilenceAnalysis()}
          onExportTrimmed={() => void handleExportTrimmed()}
          chapters={chapters}
          aspectRatio={aspectRatio}
          cropMode={cropMode}
          onChangeAspectRatio={setAspectRatio}
          onChangeCropMode={setCropMode}
          onChangeChapters={setChapters}
          onSaveChapters={() => void handleSaveChapters()}
          onExportClips={() => void handleExportClips()}
          subtitles={subtitles}
          onChangeSubtitles={setSubtitles}
          onSaveSubtitles={() => void handleSaveSubtitles()}
          onUploadSubtitleFile={(f) => void handleUploadSubtitleFile(f)}
          onBurnSubtitles={(size) => void handleBurnSubtitles(size)}
          onSeek={handleSeek}
          submittingJob={submittingJob}
        />
      </main>

      <RenderQueue
        jobs={jobs}
        open={queueOpen}
        onToggleOpen={() => setQueueOpen((o) => !o)}
        onCancelJob={(id) => void handleCancelJob(id)}
        onPreviewOutput={handlePreviewOutput}
      />

      {toast && (
        <div role="status" className={`toast-banner ${toast.isError ? 'error' : ''}`}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
