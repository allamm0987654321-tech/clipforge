import { useState } from 'react';
import { AudioLines, Film, Trash2 } from 'lucide-react';
import { formatBytes, formatTimecode } from '../lib/timecode';
import type { MediaAsset } from '../lib/types';

interface MediaBinProps {
  items: MediaAsset[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onDropFile: (file: File) => void;
}

export function MediaBin({
  items,
  selectedId,
  onSelect,
  onDelete,
  onDropFile,
}: MediaBinProps) {
  const [dragging, setDragging] = useState(false);

  return (
    <aside
      className={`media-bin ${dragging ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onDropFile(file);
      }}
    >
      <div className="panel-header">
        <span>Media bin</span>
        <span className="panel-count">{items.length}</span>
      </div>

      <div className="media-list">
        {items.length === 0 ? (
          <div className="media-empty">
            Drop a video or podcast file here, or generate a sample recording to try the pipeline.
          </div>
        ) : (
          items.map((item) => {
            const isSelected = item.id === selectedId;
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                className={`media-item ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelect(item.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item.id);
                  }
                }}
              >
                <div style={{ marginTop: 2, color: item.hasVideo ? '#2BB6A3' : '#F0A202' }}>
                  {item.hasVideo ? <Film size={15} /> : <AudioLines size={15} />}
                </div>
                <div className="media-item-main">
                  <div className="media-item-title" title={item.originalName}>
                    {item.originalName}
                  </div>
                  <div className="media-item-meta mono">
                    <span>{formatTimecode(item.durationSec)}</span>
                    {item.width && item.height ? (
                      <span>
                        {item.width}x{item.height}
                      </span>
                    ) : (
                      <span>Audio</span>
                    )}
                    <span>{formatBytes(item.sizeBytes)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={`Delete ${item.originalName}`}
                  title="Delete media"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(item.id);
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
