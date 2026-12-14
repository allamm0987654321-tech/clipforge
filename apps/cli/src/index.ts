#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Command } from 'commander';
import {
  batchExtractClips,
  burnSubtitles,
  checkFfmpegInstallation,
  detectSilence,
  generateSampleMedia,
  inspectMedia,
  parseSubtitles,
  renderTrimmedMedia,
  serializeSrt,
  serializeVtt,
  shiftSubtitlesForEdl,
  type AspectRatioPreset,
  type ChapterDefinition,
  type CropMode,
  type EditDecisionList,
} from '@clipforge/core';

const program = new Command();

function formatSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(2).padStart(5, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

program
  .name('clipforge')
  .description('Automated video & podcast processing engine (silence removal, clips, subtitles)')
  .version('0.1.0');

program
  .command('doctor')
  .description('Verify FFmpeg and FFprobe installation')
  .action(async () => {
    const versions = await checkFfmpegInstallation();
    console.log(`ffmpeg:  ${versions.ffmpeg}`);
    console.log(`ffprobe: ${versions.ffprobe}`);
  });

program
  .command('inspect <file>')
  .description('Inspect media streams, resolution, codec, and duration')
  .option('--json', 'Output machine-readable JSON')
  .action(async (file: string, opts: { json?: boolean }) => {
    const info = await inspectMedia(file);
    if (opts.json) {
      console.log(JSON.stringify(info, null, 2));
      return;
    }
    console.log(`File:     ${info.fileName}`);
    console.log(`Format:   ${info.formatName}`);
    console.log(`Duration: ${formatSec(info.durationSec)} (${info.durationSec}s)`);
    console.log(`Size:     ${(info.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
    if (info.video) {
      console.log(
        `Video:    ${info.video.codec} ${info.video.width}x${info.video.height} @ ${info.video.fps} fps`,
      );
    }
    if (info.audio) {
      console.log(
        `Audio:    ${info.audio.codec} ${info.audio.sampleRate} Hz (${info.audio.channels} ch)`,
      );
    }
  });

program
  .command('detect-silence <file>')
  .description('Analyze audio and output detected silent regions and EDL savings')
  .option('-t, --threshold <dB>', 'Silence threshold in dB (negative)', '-35')
  .option('-d, --min-duration <sec>', 'Minimum silence length in seconds', '0.5')
  .option('-p, --padding <sec>', 'Speech margin kept around cuts in seconds', '0.12')
  .option('--edl <file>', 'Write generated EDL JSON to a file')
  .option('--json', 'Print full JSON to stdout')
  .action(
    async (
      file: string,
      opts: { threshold: string; minDuration: string; padding: string; edl?: string; json?: boolean },
    ) => {
      const { silences, edl } = await detectSilence(file, {
        noiseThresholdDb: Number(opts.threshold),
        minSilenceDurationSec: Number(opts.minDuration),
        paddingSec: Number(opts.padding),
      });

      if (opts.edl) {
        await writeFile(path.resolve(opts.edl), JSON.stringify(edl, null, 2), 'utf8');
      }

      if (opts.json) {
        console.log(JSON.stringify(edl, null, 2));
        return;
      }

      console.log(
        `Detected ${silences.length} silence(s). Removing ${edl.removedDurationSec}s (${edl.savedPercent}% saved) -> new duration ${formatSec(edl.outputDurationSec)}.`,
      );
      for (const s of silences) {
        console.log(`  [${s.id}] ${formatSec(s.start)} -> ${formatSec(s.end)} (${s.duration}s)`);
      }
      if (opts.edl) {
        console.log(`EDL saved to ${path.resolve(opts.edl)}`);
      }
    },
  );

program
  .command('trim-silence <file>')
  .description('Detect silences and render a tightened video/audio file')
  .requiredOption('-o, --output <file>', 'Output media path')
  .option('-t, --threshold <dB>', 'Silence threshold in dB', '-35')
  .option('-d, --min-duration <sec>', 'Minimum silence duration in seconds', '0.5')
  .option('-p, --padding <sec>', 'Speech margin around cuts in seconds', '0.12')
  .option('--edl <file>', 'Also save the EDL JSON for subtitle shifting')
  .action(
    async (
      file: string,
      opts: {
        output: string;
        threshold: string;
        minDuration: string;
        padding: string;
        edl?: string;
      },
    ) => {
      const { media, edl } = await detectSilence(file, {
        noiseThresholdDb: Number(opts.threshold),
        minSilenceDurationSec: Number(opts.minDuration),
        paddingSec: Number(opts.padding),
      });

      if (opts.edl) {
        await writeFile(path.resolve(opts.edl), JSON.stringify(edl, null, 2), 'utf8');
      }

      console.log(
        `Trimming ${edl.removedDurationSec}s (${edl.savedPercent}% saved) across ${edl.keepSegments.length} segments...`,
      );

      const res = await renderTrimmedMedia(file, opts.output, edl, {
        media,
        onProgress: (p) => {
          process.stdout.write(
            `\rProgress: ${p.percent.toFixed(1)}% (${p.processedSec}s / ${p.totalSec}s${p.speed ? ` @ ${p.speed}x` : ''})   `,
          );
        },
      });
      process.stdout.write('\n');
      console.log(`Done -> ${res.outputPath} (${res.outputDurationSec}s)`);
    },
  );

program
  .command('clip <file>')
  .description('Batch-extract clips from a chapters JSON file with optional aspect ratio conversion')
  .requiredOption('-c, --chapters <json>', 'Path to chapters JSON array [{id, title, start, end}]')
  .requiredOption('-o, --out-dir <dir>', 'Output directory for clips')
  .option('-a, --aspect <ratio>', 'Aspect ratio preset: original | 16:9 | 9:16 | 1:1', 'original')
  .option('-m, --mode <mode>', 'Framing mode: crop | blur-pad', 'crop')
  .action(
    async (
      file: string,
      opts: { chapters: string; outDir: string; aspect: AspectRatioPreset; mode: CropMode },
    ) => {
      const raw = await readFile(path.resolve(opts.chapters), 'utf8');
      const chapters = JSON.parse(raw) as ChapterDefinition[];

      const results = await batchExtractClips(file, opts.outDir, chapters, {
        aspectRatio: opts.aspect,
        cropMode: opts.mode,
        onProgress: (p) => {
          process.stdout.write(`\rExporting clips: ${p.percent.toFixed(1)}%   `);
        },
      });
      process.stdout.write('\n');
      for (const clip of results) {
        console.log(
          `  OK  ${path.basename(clip.outputPath)} (${clip.durationSec}s${clip.width ? `, ${clip.width}x${clip.height}` : ''})`,
        );
      }
    },
  );

const subsCmd = program.command('subtitles').description('Subtitle shifting and burn-in utilities');

subsCmd
  .command('shift <subtitleFile>')
  .description('Remap SRT/VTT timestamps to match a silence-trimmed EDL JSON')
  .requiredOption('--edl <file>', 'EDL JSON file generated by detect-silence or trim-silence')
  .requiredOption('-o, --output <file>', 'Output shifted subtitle file (.srt or .vtt)')
  .action(async (subtitleFile: string, opts: { edl: string; output: string }) => {
    const [subRaw, edlRaw] = await Promise.all([
      readFile(path.resolve(subtitleFile), 'utf8'),
      readFile(path.resolve(opts.edl), 'utf8'),
    ]);
    const parsed = parseSubtitles(subRaw);
    const edl = JSON.parse(edlRaw) as EditDecisionList;
    const shifted = shiftSubtitlesForEdl(parsed.cues, edl);
    const outExt = path.extname(opts.output).toLowerCase();
    const content = outExt === '.vtt' ? serializeVtt(shifted) : serializeSrt(shifted);
    await writeFile(path.resolve(opts.output), content, 'utf8');
    console.log(`Shifted ${parsed.cues.length} -> ${shifted.length} cues -> ${path.resolve(opts.output)}`);
  });

subsCmd
  .command('burn <videoFile>')
  .description('Burn SRT/VTT subtitles directly onto a video')
  .requiredOption('-s, --subs <file>', 'Subtitle file (.srt or .vtt)')
  .requiredOption('-o, --output <file>', 'Output video path')
  .option('--font-size <px>', 'Font size', '22')
  .action(async (videoFile: string, opts: { subs: string; output: string; fontSize: string }) => {
    const res = await burnSubtitles(videoFile, opts.subs, opts.output, {
      fontSize: Number(opts.fontSize),
      onProgress: (p) => {
        process.stdout.write(`\rBurning subtitles: ${p.percent.toFixed(1)}%   `);
      },
    });
    process.stdout.write('\n');
    console.log(`Done -> ${res.outputPath} (${res.durationSec}s)`);
  });

program
  .command('generate-sample')
  .description('Synthesize a 18s test video with deliberate pauses and matching SRT captions')
  .option('-o, --output <file>', 'Output MP4 file', './sample.mp4')
  .option('-s, --subs <file>', 'Output SRT file', './sample.srt')
  .action(async (opts: { output: string; subs: string }) => {
    const res = await generateSampleMedia(opts.output, {
      subtitleOutputPath: opts.subs,
    });
    console.log(`Generated sample video: ${res.mediaPath} (${res.media.durationSec}s)`);
    if (res.subtitlePath) {
      console.log(`Generated sample SRT:   ${res.subtitlePath} (${res.cues.length} cues)`);
    }
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`clipforge error: ${message}`);
  process.exit(1);
});
