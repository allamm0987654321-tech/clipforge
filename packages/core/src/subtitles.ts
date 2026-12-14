import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { MediaValidationError } from './errors.js';
import { escapeFfmpegFilterPath, runFfmpegWithProgress } from './ffmpeg.js';
import { inspectMedia } from './probe.js';
import type {
  EditDecisionList,
  MediaInfo,
  RenderOptions,
  SubtitleCue,
  SubtitleFormat,
} from './types.js';

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function pad3(n: number): string {
  return String(Math.floor(n)).padStart(3, '0');
}

export function formatSubtitleTimestamp(seconds: number, separator: ',' | '.'): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);

  return `${pad2(hrs)}:${pad2(min)}:${pad2(sec)}${separator}${pad3(ms)}`;
}

export function parseSubtitleTimestamp(raw: string): number {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/);
  if (!match) {
    throw new MediaValidationError(`Invalid subtitle timestamp: "${raw}"`);
  }
  const hrs = match[1] ? Number(match[1]) : 0;
  const min = Number(match[2]);
  const sec = Number(match[3]);
  const ms = Number(match[4]!.padEnd(3, '0'));
  return Number((hrs * 3600 + min * 60 + sec + ms / 1000).toFixed(3));
}

export function parseSrt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx === -1) continue;

    const timingLine = lines[timingLineIdx]!;
    const [rawStart, rawEndPart] = timingLine.split('-->');
    if (!rawStart || !rawEndPart) continue;

    const rawEnd = rawEndPart.trim().split(/\s+/)[0] ?? '';
    const start = parseSubtitleTimestamp(rawStart);
    const end = parseSubtitleTimestamp(rawEnd);
    const text = lines
      .slice(timingLineIdx + 1)
      .join('\n')
      .trim();

    if (end > start && text) {
      const index = cues.length + 1;
      cues.push({
        id: `cue_${index}`,
        index,
        start,
        end,
        text,
      });
    }
  }

  return cues;
}

export function parseVtt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const withoutHeader = normalized.replace(/^WEBVTT[^\n]*\n+/, '');
  // Reuse block parser (ignoring NOTE / STYLE blocks that have no '-->')
  return parseSrt(withoutHeader);
}

export function parseSubtitles(
  content: string,
  explicitFormat?: SubtitleFormat,
): { format: SubtitleFormat; cues: SubtitleCue[] } {
  const trimmed = content.replace(/^\uFEFF/, '').trimStart();
  const format: SubtitleFormat =
    explicitFormat ?? (trimmed.startsWith('WEBVTT') ? 'vtt' : 'srt');
  const cues = format === 'vtt' ? parseVtt(content) : parseSrt(content);
  return { format, cues };
}

export function serializeSrt(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  return (
    sorted
      .map((cue, idx) => {
        const start = formatSubtitleTimestamp(cue.start, ',');
        const end = formatSubtitleTimestamp(cue.end, ',');
        return `${idx + 1}\n${start} --> ${end}\n${cue.text.trim()}`;
      })
      .join('\n\n') + (sorted.length > 0 ? '\n' : '')
  );
}

export function serializeVtt(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const body = sorted
    .map((cue) => {
      const start = formatSubtitleTimestamp(cue.start, '.');
      const end = formatSubtitleTimestamp(cue.end, '.');
      return `${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}${sorted.length > 0 ? '\n' : ''}`;
}

/**
 * Remaps subtitle cue timestamps from original media timeline onto the trimmed
 * timeline defined by an EditDecisionList. Cues that fall completely inside cut
 * silences are dropped; cues overlapping kept segments are clamped cleanly.
 */
export function shiftSubtitlesForEdl(
  cues: SubtitleCue[],
  edl: EditDecisionList,
): SubtitleCue[] {
  // Build cumulative output offsets for each kept segment
  const mappedKeeps: Array<{
    origStart: number;
    origEnd: number;
    outStart: number;
  }> = [];

  let outCursor = 0;
  for (const seg of edl.keepSegments) {
    mappedKeeps.push({
      origStart: seg.start,
      origEnd: seg.end,
      outStart: outCursor,
    });
    outCursor += seg.duration;
  }

  const shifted: SubtitleCue[] = [];

  for (const cue of cues) {
    let mappedStart: number | null = null;
    let mappedEnd: number | null = null;

    for (const seg of mappedKeeps) {
      const overlapStart = Math.max(cue.start, seg.origStart);
      const overlapEnd = Math.min(cue.end, seg.origEnd);
      if (overlapEnd <= overlapStart) continue;

      const outSegStart = seg.outStart + (overlapStart - seg.origStart);
      const outSegEnd = seg.outStart + (overlapEnd - seg.origStart);

      if (mappedStart === null || outSegStart < mappedStart) {
        mappedStart = outSegStart;
      }
      if (mappedEnd === null || outSegEnd > mappedEnd) {
        mappedEnd = outSegEnd;
      }
    }

    if (mappedStart !== null && mappedEnd !== null && mappedEnd - mappedStart >= 0.05) {
      const index = shifted.length + 1;
      shifted.push({
        id: cue.id || `cue_${index}`,
        index,
        start: Number(mappedStart.toFixed(3)),
        end: Number(mappedEnd.toFixed(3)),
        text: cue.text,
      });
    }
  }

  return shifted;
}

export async function burnSubtitles(
  videoPath: string,
  subtitlePath: string,
  outputPath: string,
  options: RenderOptions & { media?: MediaInfo; fontSize?: number } = {},
): Promise<{ outputPath: string; durationSec: number }> {
  const media = options.media ?? (await inspectMedia(videoPath, options.signal));
  if (!media.hasVideo) {
    throw new MediaValidationError('Cannot burn subtitles into an audio-only file');
  }

  const resolvedSub = path.resolve(subtitlePath);
  const resolvedOut = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedOut), { recursive: true });

  const escapedSub = escapeFfmpegFilterPath(resolvedSub);
  const fontSize = options.fontSize ?? 22;
  const style = `FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H0015171A,BorderStyle=1,Outline=2,Shadow=1,MarginV=28`;

  const args = [
    '-i',
    media.filePath,
    '-vf',
    `subtitles='${escapedSub}':force_style='${style}'`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  ];

  if (media.hasAudio) {
    args.push('-c:a', 'copy');
  }

  args.push(resolvedOut);

  await runFfmpegWithProgress(args, media.durationSec, options);

  const verified = await inspectMedia(resolvedOut, options.signal);
  return {
    outputPath: resolvedOut,
    durationSec: verified.durationSec,
  };
}
