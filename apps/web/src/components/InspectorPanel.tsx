import { useRef, useState } from 'react';
import {
  Download,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Subtitles,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatTimecode, previewShiftedCues } from '../lib/timecode';
import type {
  AspectRatioPreset,
  ChapterDefinition,
  CropMode,
  EditDecisionList,
  MediaAsset,
  SubtitleCue,
} from '../lib/types';

export type InspectorTab = 'silence' | 'clips' | 'subtitles';

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  media: MediaAsset | null;
  currentTime: number;
  // Silence controls
  noiseThresholdDb: number;
  minSilenceDurationSec: number;
  paddingSec: number;
  alsoShiftSubtitles: boolean;
  edl: EditDecisionList | null;
  analyzingSilence: boolean;
  onChangeNoiseThreshold: (v: number) => void;
  onChangeMinSilence: (v: number) => void;
  onChangePadding: (v: number) => void;
  onChangeAlsoShiftSubtitles: (v: boolean) => void;
  onReanalyzeSilence: () => void;
  onExportTrimmed: () => void;
  // Clips controls
  chapters: ChapterDefinition[];
  aspectRatio: AspectRatioPreset;
  cropMode: CropMode;
  onChangeAspectRatio: (a: AspectRatioPreset) => void;
  onChangeCropMode: (m: CropMode) => void;
  onChangeChapters: (next: ChapterDefinition[]) => void;
  onSaveChapters: () => void;
  onExportClips: () => void;
  // Subtitles controls
  subtitles: SubtitleCue[];
  onChangeSubtitles: (next: SubtitleCue[]) => void;
  onSaveSubtitles: () => void;
  onUploadSubtitleFile: (file: File) => void;
  onBurnSubtitles: (fontSize: number) => void;
  // Utility
  onSeek: (sec: number) => void;
  submittingJob: boolean;
}

export function InspectorPanel({
  activeTab,
  onChangeTab,
  media,
  currentTime,
  noiseThresholdDb,
  minSilenceDurationSec,
  paddingSec,
  alsoShiftSubtitles,
  edl,
  analyzingSilence,
  onChangeNoiseThreshold,
  onChangeMinSilence,
  onChangePadding,
  onChangeAlsoShiftSubtitles,
  onReanalyzeSilence,
  onExportTrimmed,
  chapters,
  aspectRatio,
  cropMode,
  onChangeAspectRatio,
  onChangeCropMode,
  onChangeChapters,
  onSaveChapters,
  onExportClips,
  subtitles,
  onChangeSubtitles,
  onSaveSubtitles,
  onUploadSubtitleFile,
  onBurnSubtitles,
  onSeek,
  submittingJob,
}: InspectorPanelProps) {
  const subInputRef = useRef<HTMLInputElement>(null);
  const [previewShifted, setPreviewShifted] = useState(false);
  const [fontSize, setFontSize] = useState(22);

  const displayedCues = previewShifted ? previewShiftedCues(subtitles, edl) : subtitles;

  const addChapterAtPlayhead = () => {
    if (!media) return;
    const start = Number(Math.max(0, Math.min(media.durationSec - 0.5, currentTime)).toFixed(2));
    const end = Number(Math.min(media.durationSec, start + 3.5).toFixed(2));
    const next: ChapterDefinition = {
      id: `ch_${Date.now().toString(36)}`,
      title: `Clip ${chapters.length + 1}`,
      start,
      end: end > start ? end : media.durationSec,
    };
    onChangeChapters([...chapters, next]);
  };

  const addSubtitleAtPlayhead = () => {
    if (!media) return;
    const start = Number(Math.max(0, Math.min(media.durationSec - 0.4, currentTime)).toFixed(2));
    const end = Number(Math.min(media.durationSec, start + 2.5).toFixed(2));
    const next: SubtitleCue = {
      id: `cue_${Date.now().toString(36)}`,
      index: subtitles.length + 1,
      start,
      end: end > start ? end : media.durationSec,
      text: 'New caption text',
    };
    onChangeSubtitles([...subtitles, next]);
  };

  return (
    <aside className="inspector">
      <div className="inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'silence'}
          className={`inspector-tab ${activeTab === 'silence' ? 'active' : ''}`}
          onClick={() => onChangeTab('silence')}
        >
          Silence cut
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'clips'}
          className={`inspector-tab ${activeTab === 'clips' ? 'active' : ''}`}
          onClick={() => onChangeTab('clips')}
        >
          Clips ({chapters.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'subtitles'}
          className={`inspector-tab ${activeTab === 'subtitles' ? 'active' : ''}`}
          onClick={() => onChangeTab('subtitles')}
        >
          Subtitles ({subtitles.length})
        </button>
      </div>

      {!media ? (
        <div className="inspector-body" style={{ color: 'var(--ink-muted)' }}>
          Select or upload a recording to configure silence cuts, clip exports, and subtitles.
        </div>
      ) : activeTab === 'silence' ? (
        <>
          <div className="inspector-body">
            {edl && (
              <div className="summary-strip">
                <div className="summary-cell">
                  <span className="summary-label">Source</span>
                  <span className="summary-val">{formatTimecode(edl.sourceDurationSec)}</span>
                </div>
                <div className="summary-cell">
                  <span className="summary-label">Trimmed</span>
                  <span className="summary-val">{formatTimecode(edl.outputDurationSec)}</span>
                </div>
                <div className="summary-cell">
                  <span className="summary-label">Saved</span>
                  <span className="summary-val teal">{edl.savedPercent}%</span>
                </div>
              </div>
            )}

            <div className="field">
              <div className="field-row">
                <label className="field-label" htmlFor="noise-slider">
                  Silence threshold
                </label>
                <span className="field-value">{noiseThresholdDb} dB</span>
              </div>
              <input
                id="noise-slider"
                type="range"
                min={-60}
                max={-15}
                step={1}
                value={noiseThresholdDb}
                onChange={(e) => onChangeNoiseThreshold(Number(e.target.value))}
              />
            </div>

            <div className="field">
              <div className="field-row">
                <label className="field-label" htmlFor="min-sil-slider">
                  Minimum pause length
                </label>
                <span className="field-value">{minSilenceDurationSec.toFixed(2)} s</span>
              </div>
              <input
                id="min-sil-slider"
                type="range"
                min={0.2}
                max={3.0}
                step={0.05}
                value={minSilenceDurationSec}
                onChange={(e) => onChangeMinSilence(Number(e.target.value))}
              />
            </div>

            <div className="field">
              <div className="field-row">
                <label className="field-label" htmlFor="pad-slider">
                  Speech margin (padding)
                </label>
                <span className="field-value">{paddingSec.toFixed(2)} s</span>
              </div>
              <input
                id="pad-slider"
                type="range"
                min={0}
                max={0.4}
                step={0.02}
                value={paddingSec}
                onChange={(e) => onChangePadding(Number(e.target.value))}
              />
            </div>

            <button
              type="button"
              className="btn"
              disabled={analyzingSilence}
              onClick={onReanalyzeSilence}
            >
              <RefreshCw size={13} />
              {analyzingSilence ? 'Analyzing audio...' : 'Re-analyze silences'}
            </button>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={alsoShiftSubtitles}
                onChange={(e) => onChangeAlsoShiftSubtitles(e.target.checked)}
              />
              <span>Also export resynced subtitles (.srt)</span>
            </label>
          </div>

          <div className="inspector-footer">
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={submittingJob || !edl || edl.keepSegments.length === 0}
              onClick={onExportTrimmed}
            >
              <Scissors size={14} />
              {submittingJob ? 'Queueing render...' : 'Export trimmed media'}
            </button>
          </div>
        </>
      ) : activeTab === 'clips' ? (
        <>
          <div className="inspector-body">
            <div className="field">
              <span className="field-label">Aspect ratio</span>
              <div className="segmented">
                {(['original', '16:9', '9:16', '1:1'] as AspectRatioPreset[]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`seg-btn mono ${aspectRatio === preset ? 'active' : ''}`}
                    onClick={() => onChangeAspectRatio(preset)}
                  >
                    {preset === 'original' ? 'Orig' : preset}
                  </button>
                ))}
              </div>
            </div>

            {aspectRatio !== 'original' && (
              <div className="field">
                <span className="field-label">Framing mode</span>
                <div className="segmented two">
                  <button
                    type="button"
                    className={`seg-btn ${cropMode === 'crop' ? 'active' : ''}`}
                    onClick={() => onChangeCropMode('crop')}
                  >
                    Center crop
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${cropMode === 'blur-pad' ? 'active' : ''}`}
                    onClick={() => onChangeCropMode('blur-pad')}
                  >
                    Blur backdrop
                  </button>
                </div>
              </div>
            )}

            <div className="field-row">
              <span className="field-label">Chapters / Clips</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={addChapterAtPlayhead}>
                  <Plus size={13} />
                  Add at playhead
                </button>
                <button type="button" className="btn btn-sm" onClick={onSaveChapters}>
                  Save
                </button>
              </div>
            </div>

            <div className="list-stack">
              {chapters.length === 0 ? (
                <div style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
                  No clips marked yet. Move the playhead and click &ldquo;Add at playhead&rdquo;.
                </div>
              ) : (
                chapters.map((ch) => (
                  <div key={ch.id} className="edit-row">
                    <div className="edit-row-top">
                      <input
                        className="input"
                        value={ch.title}
                        onChange={(e) =>
                          onChangeChapters(
                            chapters.map((c) =>
                              c.id === ch.id ? { ...c, title: e.target.value } : c,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        title="Jump to clip start"
                        onClick={() => onSeek(ch.start)}
                      >
                        <Play size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        title="Remove clip"
                        onClick={() => onChangeChapters(chapters.filter((c) => c.id !== ch.id))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="time-pair">
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={media.durationSec}
                        className="input mono"
                        aria-label="Clip start seconds"
                        value={ch.start}
                        onChange={(e) =>
                          onChangeChapters(
                            chapters.map((c) =>
                              c.id === ch.id ? { ...c, start: Number(e.target.value) } : c,
                            ),
                          )
                        }
                      />
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={media.durationSec}
                        className="input mono"
                        aria-label="Clip end seconds"
                        value={ch.end}
                        onChange={(e) =>
                          onChangeChapters(
                            chapters.map((c) =>
                              c.id === ch.id ? { ...c, end: Number(e.target.value) } : c,
                            ),
                          )
                        }
                      />
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {Math.max(0, ch.end - ch.start).toFixed(1)}s
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="inspector-footer">
            <button
              type="button"
              className="btn btn-teal btn-full"
              disabled={submittingJob || chapters.length === 0}
              onClick={onExportClips}
            >
              <Scissors size={14} />
              {submittingJob
                ? 'Queueing clips...'
                : `Export ${chapters.length} clip${chapters.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="inspector-body">
            <div className="field-row">
              <input
                ref={subInputRef}
                type="file"
                accept=".srt,.vtt,text/plain"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    onUploadSubtitleFile(f);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => subInputRef.current?.click()}
              >
                <Upload size={13} />
                Import SRT/VTT
              </button>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={addSubtitleAtPlayhead}>
                  <Plus size={13} />
                  Cue
                </button>
                <button type="button" className="btn btn-sm" onClick={onSaveSubtitles}>
                  Save
                </button>
              </div>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={previewShifted}
                disabled={!edl}
                onChange={(e) => setPreviewShifted(e.target.checked)}
              />
              <span>Preview timestamps after silence cuts</span>
            </label>

            <div className="field-row">
              <a
                className="btn btn-sm"
                href={`/api/media/${media.id}/subtitles/export?format=srt&shifted=${previewShifted}`}
                download
                style={{ textDecoration: 'none', flex: 1 }}
              >
                <Download size={12} />
                {previewShifted ? 'Export shifted SRT' : 'Export SRT'}
              </a>
              <a
                className="btn btn-sm"
                href={`/api/media/${media.id}/subtitles/export?format=vtt&shifted=${previewShifted}`}
                download
                style={{ textDecoration: 'none', flex: 1 }}
              >
                <Download size={12} />
                {previewShifted ? 'Export shifted VTT' : 'Export VTT'}
              </a>
            </div>

            <div className="field">
              <div className="field-row">
                <label className="field-label" htmlFor="font-size-slider">
                  Burn-in font size
                </label>
                <span className="field-value">{fontSize} px</span>
              </div>
              <input
                id="font-size-slider"
                type="range"
                min={14}
                max={40}
                step={1}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
              />
            </div>

            <div className="list-stack">
              {displayedCues.length === 0 ? (
                <div style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
                  Import an .srt/.vtt file or add cues manually to edit and burn captions.
                </div>
              ) : (
                displayedCues.map((cue) => (
                  <div key={cue.id} className="edit-row">
                    <div className="time-pair">
                      <input
                        type="number"
                        step="0.1"
                        disabled={previewShifted}
                        className="input mono"
                        value={cue.start}
                        onChange={(e) =>
                          onChangeSubtitles(
                            subtitles.map((c) =>
                              c.id === cue.id ? { ...c, start: Number(e.target.value) } : c,
                            ),
                          )
                        }
                      />
                      <input
                        type="number"
                        step="0.1"
                        disabled={previewShifted}
                        className="input mono"
                        value={cue.end}
                        onChange={(e) =>
                          onChangeSubtitles(
                            subtitles.map((c) =>
                              c.id === cue.id ? { ...c, end: Number(e.target.value) } : c,
                            ),
                          )
                        }
                      />
                      <div style={{ display: 'flex', gap: 2 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Jump to cue"
                          onClick={() => onSeek(cue.start)}
                        >
                          <Play size={12} />
                        </button>
                        {!previewShifted && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Delete cue"
                            onClick={() =>
                              onChangeSubtitles(subtitles.filter((c) => c.id !== cue.id))
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                    <textarea
                      className="textarea"
                      disabled={previewShifted}
                      value={cue.text}
                      onChange={(e) =>
                        onChangeSubtitles(
                          subtitles.map((c) =>
                            c.id === cue.id ? { ...c, text: e.target.value } : c,
                          ),
                        )
                      }
                    />
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="inspector-footer">
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={submittingJob || subtitles.length === 0 || !media.hasVideo}
              onClick={() => onBurnSubtitles(fontSize)}
            >
              <Subtitles size={14} />
              {submittingJob ? 'Queueing render...' : 'Burn subtitles into video'}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
