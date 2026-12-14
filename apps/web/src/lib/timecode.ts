import type { EditDecisionList, SubtitleCue } from './types';

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);

  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Pure client-side preview of how subtitle cues remap when EDL silences are cut.
 */
export function previewShiftedCues(cues: SubtitleCue[], edl: EditDecisionList | null): SubtitleCue[] {
  if (!edl) return cues;

  const mapped: Array<{ origStart: number; origEnd: number; outStart: number }> = [];
  let cursor = 0;
  for (const seg of edl.keepSegments) {
    mapped.push({ origStart: seg.start, origEnd: seg.end, outStart: cursor });
    cursor += seg.duration;
  }

  const shifted: SubtitleCue[] = [];
  for (const cue of cues) {
    let start: number | null = null;
    let end: number | null = null;
    for (const seg of mapped) {
      const ovStart = Math.max(cue.start, seg.origStart);
      const ovEnd = Math.min(cue.end, seg.origEnd);
      if (ovEnd <= ovStart) continue;
      const s = seg.outStart + (ovStart - seg.origStart);
      const e = seg.outStart + (ovEnd - seg.origStart);
      if (start === null || s < start) start = s;
      if (end === null || e > end) end = e;
    }
    if (start !== null && end !== null && end - start >= 0.05) {
      shifted.push({
        ...cue,
        index: shifted.length + 1,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
      });
    }
  }
  return shifted;
}
