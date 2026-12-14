import { useRef } from 'react';
import { Film, Layers, Sparkles, Upload } from 'lucide-react';
import type { HealthResponse } from '../lib/types';

interface TopBarProps {
  health: HealthResponse | null;
  healthChecking: boolean;
  uploading: boolean;
  generatingSample: boolean;
  activeJobCount: number;
  queueOpen: boolean;
  onUploadFile: (file: File) => void;
  onGenerateSample: () => void;
  onToggleQueue: () => void;
}

export function TopBar({
  health,
  healthChecking,
  uploading,
  generatingSample,
  activeJobCount,
  queueOpen,
  onUploadFile,
  onGenerateSample,
  onToggleQueue,
}: TopBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <Film size={16} strokeWidth={2} />
        </div>
        <span className="brand-name">ClipForge</span>
        <div
          className="engine-status"
          title={health?.tools.ffmpeg ?? 'Checking FFmpeg engine status'}
        >
          <span
            className={`status-dot ${health ? '' : healthChecking ? '' : 'offline'}`}
            style={healthChecking && !health ? { background: 'var(--accent-amber)' } : undefined}
          />
          <span>
            {health ? 'FFmpeg ready' : healthChecking ? 'Checking FFmpeg...' : 'Engine offline'}
          </span>
        </div>
      </div>

      <div className="topbar-actions">
        <input
          ref={inputRef}
          type="file"
          accept="video/*,audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onUploadFile(file);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          className="btn"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={14} />
          {uploading ? 'Uploading...' : 'Upload media'}
        </button>

        <button
          type="button"
          className="btn btn-primary"
          disabled={generatingSample}
          onClick={onGenerateSample}
        >
          <Sparkles size={14} />
          {generatingSample ? 'Synthesizing...' : 'Generate sample'}
        </button>

        <button
          type="button"
          className="btn"
          aria-expanded={queueOpen}
          onClick={onToggleQueue}
        >
          <Layers size={14} />
          Queue
          <span className={`queue-badge ${activeJobCount > 0 ? 'active' : ''}`}>
            {activeJobCount}
          </span>
        </button>
      </div>
    </header>
  );
}
