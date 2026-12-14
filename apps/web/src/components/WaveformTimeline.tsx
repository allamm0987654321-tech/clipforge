import { useEffect, useRef } from 'react';
import { formatTimecode } from '../lib/timecode';
import type {
  ChapterDefinition,
  EditDecisionList,
  WaveformData,
} from '../lib/types';

interface WaveformTimelineProps {
  durationSec: number;
  currentTime: number;
  waveform: WaveformData | null;
  edl: EditDecisionList | null;
  preservedSilenceIds: Set<string>;
  chapters: ChapterDefinition[];
  loadingWaveform: boolean;
  onSeek: (sec: number) => void;
  onToggleSilence: (silenceId: string) => void;
}

export function WaveformTimeline({
  durationSec,
  currentTime,
  waveform,
  edl,
  preservedSilenceIds,
  chapters,
  loadingWaveform,
  onSeek,
  onToggleSilence,
}: WaveformTimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Well background
      ctx.fillStyle = '#0F1114';
      ctx.fillRect(0, 0, width, height);

      const rulerH = 22;
      const chapterH = 22;
      const waveTop = rulerH + 4;
      const waveBottom = height - chapterH - 4;
      const waveH = Math.max(20, waveBottom - waveTop);
      const waveMid = waveTop + waveH / 2;

      // Top ruler bar
      ctx.fillStyle = '#16191E';
      ctx.fillRect(0, 0, width, rulerH);
      ctx.strokeStyle = '#2B3038';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, rulerH + 0.5);
      ctx.lineTo(width, rulerH + 0.5);
      ctx.stroke();

      if (durationSec <= 0) {
        ctx.fillStyle = '#697485';
        ctx.font = '12px "IBM Plex Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Load media to inspect audio waveform and silence cuts', width / 2, waveMid + 4);
        return;
      }

      const timeToX = (t: number) => (t / durationSec) * width;

      // Time ruler ticks
      const tickStep =
        durationSec <= 25 ? 2 : durationSec <= 90 ? 10 : durationSec <= 300 ? 30 : 60;
      ctx.font = '10.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      for (let t = 0; t <= durationSec; t += tickStep) {
        const x = Math.round(timeToX(t)) + 0.5;
        ctx.strokeStyle = '#333944';
        ctx.beginPath();
        ctx.moveTo(x, rulerH - 6);
        ctx.lineTo(x, rulerH);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(43, 48, 56, 0.35)';
        ctx.beginPath();
        ctx.moveTo(x, waveTop);
        ctx.lineTo(x, waveBottom);
        ctx.stroke();

        if (x < width - 38) {
          ctx.fillStyle = '#7E8898';
          ctx.fillText(formatTimecode(t), x + 3, 14);
        }
      }

      // Silence overlays
      if (edl) {
        for (const sil of edl.silences) {
          const x1 = timeToX(sil.start);
          const x2 = timeToX(sil.end);
          const isPreserved = preservedSilenceIds.has(sil.id);
          ctx.fillStyle = isPreserved
            ? 'rgba(240, 162, 2, 0.14)'
            : 'rgba(224, 90, 71, 0.22)';
          ctx.fillRect(x1, waveTop, Math.max(2, x2 - x1), waveH);

          ctx.strokeStyle = isPreserved
            ? 'rgba(240, 162, 2, 0.65)'
            : 'rgba(224, 90, 71, 0.65)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x1 + 0.5, waveTop);
          ctx.lineTo(x1 + 0.5, waveBottom);
          ctx.moveTo(x2 - 0.5, waveTop);
          ctx.lineTo(x2 - 0.5, waveBottom);
          ctx.stroke();
        }
      }

      // Center zero line
      ctx.strokeStyle = '#252A32';
      ctx.beginPath();
      ctx.moveTo(0, Math.round(waveMid) + 0.5);
      ctx.lineTo(width, Math.round(waveMid) + 0.5);
      ctx.stroke();

      // Waveform bars
      if (waveform && waveform.peaks.length > 0) {
        const count = waveform.peaks.length;
        const barStep = width / count;
        const barWidth = Math.max(1, barStep - 0.6);

        for (let i = 0; i < count; i++) {
          const peak = waveform.peaks[i] ?? 0;
          const t = ((i + 0.5) / count) * durationSec;
          const inCut = edl?.allSegments.some(
            (seg) => seg.kind === 'cut' && t >= seg.start && t <= seg.end,
          );

          const h = Math.max(2, peak * (waveH * 0.92));
          const x = i * barStep;
          const y = waveMid - h / 2;

          ctx.fillStyle = inCut ? 'rgba(224, 90, 71, 0.65)' : '#2BB6A3';
          ctx.fillRect(x, y, barWidth, h);
        }
      } else if (loadingWaveform) {
        ctx.fillStyle = '#9AA4B2';
        ctx.font = '12px "IBM Plex Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Extracting audio waveform...', width / 2, waveMid + 4);
      }

      // Chapters track along bottom
      ctx.fillStyle = '#14171C';
      ctx.fillRect(0, height - chapterH, width, chapterH);
      ctx.strokeStyle = '#2B3038';
      ctx.beginPath();
      ctx.moveTo(0, height - chapterH + 0.5);
      ctx.lineTo(width, height - chapterH + 0.5);
      ctx.stroke();

      chapters.forEach((ch, idx) => {
        const x1 = timeToX(ch.start);
        const x2 = timeToX(ch.end);
        const w = Math.max(4, x2 - x1);
        ctx.fillStyle = idx % 2 === 0 ? 'rgba(43, 182, 163, 0.22)' : 'rgba(240, 162, 2, 0.18)';
        ctx.fillRect(x1, height - chapterH + 3, w, chapterH - 6);
        ctx.strokeStyle = idx % 2 === 0 ? '#2BB6A3' : '#F0A202';
        ctx.strokeRect(x1 + 0.5, height - chapterH + 3.5, Math.max(1, w - 1), chapterH - 7);

        if (w > 46) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x1 + 4, height - chapterH + 3, w - 8, chapterH - 6);
          ctx.clip();
          ctx.fillStyle = '#ECEFF4';
          ctx.font = '10.5px "IBM Plex Sans", sans-serif';
          ctx.fillText(ch.title, x1 + 6, height - 7);
          ctx.restore();
        }
      });

      // Playhead needle
      const px = Math.max(0, Math.min(width, timeToX(currentTime)));
      ctx.strokeStyle = '#F0A202';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();

      // Playhead top cap
      ctx.fillStyle = '#F0A202';
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [durationSec, currentTime, waveform, edl, preservedSilenceIds, chapters, loadingWaveform]);

  const scrubFromClientX = (clientX: number) => {
    const container = containerRef.current;
    if (!container || durationSec <= 0) return;
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(Number((ratio * durationSec).toFixed(3)));
  };

  return (
    <section className="timeline-section">
      <div className="timeline-toolbar">
        <div className="timeline-legend">
          <span className="legend-item">
            <span className="legend-swatch speech" />
            Kept audio
          </span>
          <span className="legend-item">
            <span className="legend-swatch cut" />
            Silence to cut
          </span>
          <span className="legend-item">
            <span className="legend-swatch keep-silence" />
            Preserved pause
          </span>
        </div>

        {edl && (
          <div className="mono" style={{ color: 'var(--accent-teal)', fontSize: 12 }}>
            -{edl.removedDurationSec.toFixed(1)}s removed ({edl.savedPercent}% tighter)
          </div>
        )}
      </div>

      <div
        ref={containerRef}
        className="timeline-canvas-wrap"
        onMouseDown={(e) => {
          draggingRef.current = true;
          scrubFromClientX(e.clientX);
        }}
        onMouseMove={(e) => {
          if (draggingRef.current) {
            scrubFromClientX(e.clientX);
          }
        }}
        onMouseUp={() => {
          draggingRef.current = false;
        }}
        onMouseLeave={() => {
          draggingRef.current = false;
        }}
      >
        <canvas ref={canvasRef} className="timeline-canvas" />
      </div>

      <div className="silence-strip">
        <span className="silence-strip-label">Detected silences (click to keep or cut):</span>
        {!edl || edl.silences.length === 0 ? (
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            {durationSec > 0 ? 'None flagged at current threshold' : 'Waiting for media'}
          </span>
        ) : (
          edl.silences.map((sil) => {
            const preserved = preservedSilenceIds.has(sil.id);
            return (
              <button
                key={sil.id}
                type="button"
                className={`silence-chip ${preserved ? 'preserved' : ''}`}
                title="Click to toggle cutting or preserving this pause"
                onClick={() => onToggleSilence(sil.id)}
              >
                <span>
                  {formatTimecode(sil.start)}-{formatTimecode(sil.end)}
                </span>
                <span>{preserved ? 'Keep' : 'Cut'}</span>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
