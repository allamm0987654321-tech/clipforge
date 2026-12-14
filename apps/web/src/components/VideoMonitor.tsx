import { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimecode } from '../lib/timecode';
import type { AspectRatioPreset, MediaAsset, SubtitleCue } from '../lib/types';

export interface PreviewOutputState {
  label: string;
  streamUrl: string;
  mimeType: string;
}

interface VideoMonitorProps {
  media: MediaAsset | null;
  previewOutput: PreviewOutputState | null;
  onClearPreview: () => void;
  currentTime: number;
  seekVersion: number;
  onTimeUpdate: (time: number) => void;
  activeSubtitles: SubtitleCue[];
  aspectGuide: AspectRatioPreset;
  onUploadClick: (file: File) => void;
  onGenerateSample: () => void;
  generatingSample: boolean;
}

export function VideoMonitor({
  media,
  previewOutput,
  onClearPreview,
  currentTime,
  seekVersion,
  onTimeUpdate,
  activeSubtitles,
  aspectGuide,
  onUploadClick,
  onGenerateSample,
  generatingSample,
}: VideoMonitorProps) {
  const mediaElRef = useRef<HTMLVideoElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [duration, setDuration] = useState(0);

  const activeSrc = previewOutput ? previewOutput.streamUrl : media?.streamUrl ?? '';

  useEffect(() => {
    setPlaying(false);
    setDuration(previewOutput ? 0 : media?.durationSec ?? 0);
  }, [activeSrc, media?.durationSec, previewOutput]);

  useEffect(() => {
    const el = mediaElRef.current;
    if (!el || seekVersion === 0) return;
    if (Math.abs(el.currentTime - currentTime) > 0.06) {
      el.currentTime = currentTime;
    }
  }, [currentTime, seekVersion]);

  useEffect(() => {
    const el = mediaElRef.current;
    if (el) el.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.code === 'Space' && activeSrc) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const togglePlay = () => {
    const el = mediaElRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  };

  const stepBy = (delta: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    const next = Math.max(0, Math.min(el.duration || duration, el.currentTime + delta));
    el.currentTime = next;
    onTimeUpdate(next);
  };

  const activeCue = !previewOutput
    ? activeSubtitles.find((c) => currentTime >= c.start && currentTime <= c.end)
    : undefined;

  const guideAspectRatio =
    aspectGuide === '9:16'
      ? '9 / 16'
      : aspectGuide === '1:1'
        ? '1 / 1'
        : aspectGuide === '16:9'
          ? '16 / 9'
          : null;

  return (
    <section className="monitor-section">
      <div className="monitor-bar">
        <div className="monitor-source-toggle">
          <button
            type="button"
            className={`monitor-pill ${!previewOutput ? 'active' : ''}`}
            onClick={onClearPreview}
          >
            Source
          </button>
          {previewOutput && (
            <button type="button" className="monitor-pill output active">
              Output: {previewOutput.label}
            </button>
          )}
        </div>

        {media && (
          <div className="mono" style={{ color: 'var(--ink-secondary)', fontSize: 11.5 }}>
            {media.originalName}
            {media.video ? `  ${media.video.width}x${media.video.height} ${media.video.fps}fps` : ''}
          </div>
        )}
      </div>

      <div className="monitor-well">
        {!media ? (
          <div className="monitor-empty">
            <h1>Drop a recording to start editing</h1>
            <p>
              Detect and remove dead-air pauses, cut vertical clips, and keep subtitles synced
              automatically using FFmpeg.
            </p>
            <div className="monitor-empty-actions">
              <input
                ref={uploadInputRef}
                type="file"
                accept="video/*,audio/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    onUploadClick(file);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                className="btn"
                onClick={() => uploadInputRef.current?.click()}
              >
                <Upload size={14} />
                Choose video or audio
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={generatingSample}
                onClick={onGenerateSample}
              >
                <Sparkles size={14} />
                {generatingSample ? 'Synthesizing sample...' : 'Generate sample video'}
              </button>
            </div>
          </div>
        ) : (
          <div className="monitor-video-wrap">
            <video
              ref={mediaElRef}
              key={activeSrc}
              src={activeSrc}
              className="monitor-video"
              muted={muted}
              playsInline
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || media.durationSec);
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onTimeUpdate={(e) => {
                if (!previewOutput) {
                  onTimeUpdate(e.currentTarget.currentTime);
                }
              }}
            />

            {!previewOutput && guideAspectRatio && media.hasVideo && (
              <div className="aspect-guide-overlay">
                <div className="aspect-guide-box" style={{ aspectRatio: guideAspectRatio }}>
                  <span className="aspect-guide-tag">{aspectGuide}</span>
                </div>
              </div>
            )}

            {activeCue && <div className="monitor-caption">{activeCue.text}</div>}
          </div>
        )}
      </div>

      <div className="transport-bar">
        <div className="transport-group">
          <button
            type="button"
            className="btn btn-icon"
            disabled={!media}
            title="Back 2 seconds"
            onClick={() => stepBy(-2)}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-icon"
            disabled={!media}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            onClick={togglePlay}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="btn btn-icon"
            disabled={!media}
            title="Forward 2 seconds"
            onClick={() => stepBy(2)}
          >
            <RotateCw size={14} />
          </button>
        </div>

        <div className="timecode-readout">
          {formatTimecode(currentTime)}{' '}
          <span>/ {formatTimecode(duration || media?.durationSec || 0)}</span>
        </div>

        <div className="transport-group">
          <select
            aria-label="Playback speed"
            className="select mono"
            style={{ width: 68, height: 30, padding: '0 6px' }}
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
          >
            <option value={0.75}>0.75x</option>
            <option value={1}>1.0x</option>
            <option value={1.25}>1.25x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2.0x</option>
          </select>
          <button
            type="button"
            className="btn btn-icon"
            disabled={!media}
            title={muted ? 'Unmute' : 'Mute'}
            onClick={() => setMuted((m) => !m)}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        </div>
      </div>
    </section>
  );
}
