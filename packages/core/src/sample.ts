import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runFfmpegWithProgress } from './ffmpeg.js';
import { inspectMedia } from './probe.js';
import { serializeSrt } from './subtitles.js';
import type { ChapterDefinition, MediaInfo, RenderOptions, SubtitleCue } from './types.js';

export const SAMPLE_CHAPTERS: ChapterDefinition[] = [
  { id: 'ch_1', title: 'Intro and Pipeline Overview', start: 0, end: 3.2 },
  { id: 'ch_2', title: 'Automated Silence Detection', start: 5.4, end: 8.8 },
  { id: 'ch_3', title: 'Subtitle Resync Across Cuts', start: 11.2, end: 14.4 },
  { id: 'ch_4', title: 'Batch Reels Export', start: 16.0, end: 18.0 },
];

export const SAMPLE_SUBTITLES: SubtitleCue[] = [
  {
    id: 'cue_1',
    index: 1,
    start: 0.15,
    end: 3.05,
    text: 'Welcome to ClipForge. This sample recording contains deliberate pauses.',
  },
  {
    id: 'cue_2',
    index: 2,
    start: 5.55,
    end: 8.65,
    text: 'Silence detection spots every dead-air gap and builds a clean edit timeline.',
  },
  {
    id: 'cue_3',
    index: 3,
    start: 11.35,
    end: 14.25,
    text: 'Subtitles automatically remap their timestamps when silences are removed.',
  },
  {
    id: 'cue_4',
    index: 4,
    start: 16.1,
    end: 17.85,
    text: 'Export tightened podcasts or 9:16 social clips in one click.',
  },
];

export interface SampleMediaResult {
  mediaPath: string;
  subtitlePath: string | null;
  media: MediaInfo;
  cues: SubtitleCue[];
  chapters: ChapterDefinition[];
}

/**
 * Generates a realistic 18-second 1280x720 30fps studio video with 4 distinct audible
 * segments separated by 3 silent pauses (2.2s, 2.4s, 1.6s = ~6.2s of dead air),
 * plus a live audio-reactive waveform video visual and matching SRT captions.
 */
export async function generateSampleMedia(
  outputPath: string,
  options: RenderOptions & { subtitleOutputPath?: string; width?: number; height?: number } = {},
): Promise<SampleMediaResult> {
  const resolvedOut = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedOut), { recursive: true });

  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const waveHeight = Math.round(height * 0.52);
  const waveY = Math.round((height - waveHeight) / 2);

  // 4 modulated warm tones + 3 crisp silences = 18.0s total
  const filterComplex = [
    `aevalsrc='0.35*sin(2*PI*240*t)*sin(2*PI*3*t)+0.22*sin(2*PI*360*t)':s=44100:d=3.2[s1]`,
    `anullsrc=r=44100:cl=mono,atrim=0:2.2[z1]`,
    `aevalsrc='0.34*sin(2*PI*293.7*t)*sin(2*PI*4*t)+0.22*sin(2*PI*440*t)':s=44100:d=3.4[s2]`,
    `anullsrc=r=44100:cl=mono,atrim=0:2.4[z2]`,
    `aevalsrc='0.35*sin(2*PI*329.6*t)*sin(2*PI*3.5*t)+0.2*sin(2*PI*493.9*t)':s=44100:d=3.2[s3]`,
    `anullsrc=r=44100:cl=mono,atrim=0:1.6[z3]`,
    `aevalsrc='0.36*sin(2*PI*392*t)*sin(2*PI*2.5*t)+0.22*sin(2*PI*587.3*t)':s=44100:d=2.0[s4]`,
    `[s1][z1][s2][z2][s3][z3][s4]concat=n=7:v=0:a=1,aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[avis][aout]`,
    `color=c=#15171A:s=${width}x${height}:r=30:d=18,drawgrid=w=64:h=64:t=1:c=#222730[bg]`,
    `[avis]showwaves=s=${width}x${waveHeight}:mode=cline:rate=30:colors=#2BB6A3|#F0A202[waves]`,
    `[bg][waves]overlay=0:${waveY},format=yuv420p[vout]`,
  ].join(';');

  const args = [
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-t',
    '18',
    resolvedOut,
  ];

  await runFfmpegWithProgress(args, 18, options);

  let subtitlePath: string | null = null;
  if (options.subtitleOutputPath) {
    subtitlePath = path.resolve(options.subtitleOutputPath);
    await mkdir(path.dirname(subtitlePath), { recursive: true });
    await writeFile(subtitlePath, serializeSrt(SAMPLE_SUBTITLES), 'utf8');
  }

  const media = await inspectMedia(resolvedOut, options.signal);

  return {
    mediaPath: resolvedOut,
    subtitlePath,
    media,
    cues: SAMPLE_SUBTITLES.map((c) => ({ ...c })),
    chapters: SAMPLE_CHAPTERS.map((c) => ({ ...c })),
  };
}
