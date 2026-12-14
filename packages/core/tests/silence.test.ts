import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildEditDecisionList,
  detectSilence,
  generateSampleMedia,
  parseSilenceDetectStderr,
  renderTrimmedMedia,
} from '../src/index.js';

describe('silence detection and EDL math', () => {
  it('parses FFmpeg silencedetect stderr including trailing EOF silence', () => {
    const sampleLog = [
      '[silencedetect @ 0x1] silence_start: 3.180',
      '[silencedetect @ 0x1] silence_end: 5.420 | silence_duration: 2.240',
      '[silencedetect @ 0x1] silence_start: 16.500',
    ].join('\n');

    const silences = parseSilenceDetectStderr(sampleLog, 18.0);
    expect(silences).toHaveLength(2);
    expect(silences[0]).toMatchObject({ id: 'sil_1', start: 3.18, end: 5.42, duration: 2.24 });
    expect(silences[1]).toMatchObject({ id: 'sil_2', start: 16.5, end: 18, duration: 1.5 });
  });

  it('applies speech padding and honors user-preserved silence IDs', () => {
    const silences = [
      { id: 'sil_1', start: 3.0, end: 5.0, duration: 2.0 },
      { id: 'sil_2', start: 8.0, end: 10.0, duration: 2.0 },
    ];

    const fullCut = buildEditDecisionList(12, silences, { paddingSec: 0.15 });
    expect(fullCut.keepSegments).toHaveLength(3);
    expect(fullCut.keepSegments[0]).toMatchObject({ start: 0, end: 3.15 });
    expect(fullCut.keepSegments[1]).toMatchObject({ start: 4.85, end: 8.15 });
    expect(fullCut.keepSegments[2]).toMatchObject({ start: 9.85, end: 12 });
    expect(fullCut.removedDurationSec).toBeCloseTo(3.4, 2);

    const partialCut = buildEditDecisionList(12, silences, { paddingSec: 0.15 }, ['sil_2']);
    expect(partialCut.keepSegments).toHaveLength(2);
    expect(partialCut.removedDurationSec).toBeCloseTo(1.7, 2);
  });
});

describe('FFmpeg silence detection & rendering integration', () => {
  let tmpDir: string;
  let sampleVideo: string;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-silence-test-'));
    sampleVideo = path.join(tmpDir, 'sample.mp4');
    await generateSampleMedia(sampleVideo, { width: 320, height: 180 });
  }, 60_000);

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('detects all 3 synthetic silence gaps and trims the video accurately', async () => {
    const { media, silences, edl } = await detectSilence(sampleVideo, {
      noiseThresholdDb: -35,
      minSilenceDurationSec: 0.5,
      paddingSec: 0.1,
    });

    expect(media.durationSec).toBeGreaterThanOrEqual(17.5);
    expect(silences).toHaveLength(3);
    expect(edl.keepSegments).toHaveLength(4);
    expect(edl.removedDurationSec).toBeGreaterThan(5.0);

    const trimmedPath = path.join(tmpDir, 'trimmed.mp4');
    const progressEvents: number[] = [];

    const result = await renderTrimmedMedia(sampleVideo, trimmedPath, edl, {
      media,
      onProgress: (ev) => progressEvents.push(ev.percent),
    });

    expect(result.outputDurationSec).toBeCloseTo(edl.outputDurationSec, 0);
    expect(result.outputDurationSec).toBeLessThan(13.5);
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1]).toBe(100);
  }, 60_000);
});
