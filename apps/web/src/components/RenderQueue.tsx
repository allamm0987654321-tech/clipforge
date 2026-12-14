import { ChevronDown, ChevronUp, Download, Eye, Square } from 'lucide-react';
import { formatBytes } from '../lib/timecode';
import type { JobOutputFile, JobRecord } from '../lib/types';

interface RenderQueueProps {
  jobs: JobRecord[];
  open: boolean;
  onToggleOpen: () => void;
  onCancelJob: (jobId: string) => void;
  onPreviewOutput: (output: JobOutputFile) => void;
}

function compactFileLabel(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return fileName.length > 20 ? `${fileName.slice(0, 17)}...` : fileName;
  }
  const stem = fileName.slice(0, dotIdx);
  const ext = fileName.slice(dotIdx);
  if (fileName.length <= 22) return fileName;

  // Preserve meaningful suffix (e.g. "-trimmed.mp4", "-edl.json", "-subtitled.mp4")
  const dashIdx = stem.lastIndexOf('-');
  if (dashIdx > 0 && stem.length - dashIdx <= 14) {
    return `${stem.slice(dashIdx + 1)}${ext}`;
  }
  return `${stem.slice(0, 12)}...${ext}`;
}
function formatJobType(type: JobRecord['type']): string {
  switch (type) {
    case 'trim-silence':
      return 'Silence trim';
    case 'extract-clips':
      return 'Batch clips';
    case 'burn-subtitles':
      return 'Burn subtitles';
  }
}

export function RenderQueue({
  jobs,
  open,
  onToggleOpen,
  onCancelJob,
  onPreviewOutput,
}: RenderQueueProps) {
  const activeCount = jobs.filter((j) => j.status === 'QUEUED' || j.status === 'RUNNING').length;

  return (
    <section className="queue-dock">
      <div
        className="queue-header"
        role="button"
        tabIndex={0}
        onClick={onToggleOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleOpen();
          }
        }}
      >
        <div className="queue-title">
          <span>Render queue</span>
          <span className={`queue-badge ${activeCount > 0 ? 'active' : ''}`}>
            {activeCount > 0 ? `${activeCount} running` : `${jobs.length} total`}
          </span>
        </div>
        {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
      </div>

      {open && (
        <div className="queue-list">
          {jobs.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', padding: '6px 0' }}>
              No renders yet. Export a silence-trimmed video, clips, or burned subtitles to watch
              live FFmpeg progress here.
            </div>
          ) : (
            jobs.map((job) => {
              const isRunning = job.status === 'RUNNING' || job.status === 'QUEUED';
              const isDone = job.status === 'COMPLETED';
              const isErr = job.status === 'FAILED' || job.status === 'CANCELLED';

              return (
                <div key={job.id} className="job-row">
                  <div className="job-meta">
                    <span className="job-type">{formatJobType(job.type)}</span>
                    <span className={`job-status ${job.status}`}>
                      {job.status}
                      {job.status === 'RUNNING' && job.progress.speed
                        ? ` ${job.progress.speed}x`
                        : ''}
                      {job.status === 'RUNNING' && job.progress.etaSec !== null
                        ? ` ETA ${job.progress.etaSec}s`
                        : ''}
                    </span>
                  </div>

                  <div>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${isDone ? 'done' : isErr ? 'err' : ''}`}
                        style={{ width: `${isDone ? 100 : job.progress.percent}%` }}
                      />
                    </div>
                    <div
                      className="mono"
                      style={{
                        marginTop: 4,
                        fontSize: 11,
                        color: isErr ? '#f08a7b' : 'var(--ink-muted)',
                      }}
                    >
                      {isErr
                        ? job.errorMessage ?? 'Job stopped'
                        : `${isDone ? 100 : job.progress.percent.toFixed(0)}%`}
                    </div>
                  </div>

                  <div className="job-outputs">
                    {isRunning && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onCancelJob(job.id)}
                      >
                        <Square size={11} />
                        Cancel
                      </button>
                    )}

                    {isDone &&
                      job.outputs.map((out) => {
                        const isPlayable =
                          out.mimeType.startsWith('video/') || out.mimeType.startsWith('audio/');
                        return (
                          <div key={out.index} style={{ display: 'flex', gap: 4 }}>
                            {isPlayable && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                title={`Preview ${out.fileName}`}
                                onClick={() => onPreviewOutput(out)}
                              >
                                <Eye size={12} />
                                Preview
                              </button>
                            )}
                            <a
                              className="btn btn-sm"
                              href={out.downloadUrl}
                              download={out.fileName}
                              title={`${out.label} (${formatBytes(out.sizeBytes)})`}
                              style={{ textDecoration: 'none' }}
                            >
                              <Download size={12} />
                              <span className="mono">{compactFileLabel(out.fileName)}</span>
                            </a>
                          </div>
                        );
                      })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
