import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  batchExtractClips,
  extractClip,
  extractWaveformPeaks,
  generateSampleMedia,
  SAMPLE_CHAPTERS,
} from '../src/index.js';

describe('clips, aspect ratios, and waveform extraction', () => {
  let tmpDir: string;
  let sampleVideo: string;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-clips-test-'));
    sampleVideo = path.join(tmpDir, 'sample.mp4');
    await generateSampleMedia(sampleVideo, { width: 640, height: 360 });
  }, 60_000);

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('extracts a 9:16 vertical clip with blur-pad background', async () => {
    const outPath = path.join(tmpDir, 'reel-9x16.mp4');
    const clip = await extractClip(sampleVideo, outPath, {
      startSec: 0,
      endSec: 3.2,
      aspectRatio: '9:16',
      cropMode: 'blur-pad',
    });

    expect(clip.width).toBe(720);
    expect(clip.height).toBe(1280);
    expect(clip.durationSec).toBeCloseTo(3.2, 0);
  }, 60_000);

  it('batch-extracts multiple chapters with 1:1 crop', async () => {
    const outDir = path.join(tmpDir, 'chapters');
    const clips = await batchExtractClips(sampleVideo, outDir, SAMPLE_CHAPTERS.slice(0, 2), {
      aspectRatio: '1:1',
      cropMode: 'crop',
    });

    expect(clips).toHaveLength(2);
    expect(clips[0]?.width).toBe(720);
    expect(clips[0]?.height).toBe(720);
    expect(clips[1]?.title).toBe(SAMPLE_CHAPTERS[1]?.title);
  }, 60_000);

  it('extracts normalized waveform peaks distinguishing active tone from silence', async () => {
    const waveform = await extractWaveformPeaks(sampleVideo, 180);
    expect(waveform.sampleCount).toBe(180);
    expect(waveform.peaks).toHaveLength(180);

    // Sample bucket ~15 corresponds to ~1.5s (loud tone)
    const activePeak = waveform.peaks[15] ?? 0;
    // Sample bucket ~43 corresponds to ~4.3s (middle of 3.2s-5.4s silence)
    const silentPeak = waveform.peaks[43] ?? 1;

    expect(activePeak).toBeGreaterThan(0.2);
    expect(silentPeak).toBeLessThan(0.02);
  }, 30_000);
});
