import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildEditDecisionList,
  burnSubtitles,
  generateSampleMedia,
  parseSrt,
  parseSubtitles,
  parseVtt,
  SAMPLE_SUBTITLES,
  serializeSrt,
  serializeVtt,
  shiftSubtitlesForEdl,
} from '../src/index.js';

describe('SRT/VTT subtitle parsing, serialization, and EDL shifting', () => {
  it('round-trips SRT and WebVTT cleanly', () => {
    const srt = serializeSrt(SAMPLE_SUBTITLES);
    const parsedSrt = parseSrt(srt);
    expect(parsedSrt).toHaveLength(SAMPLE_SUBTITLES.length);
    expect(parsedSrt[0]?.text).toBe(SAMPLE_SUBTITLES[0]?.text);
    expect(parsedSrt[1]?.start).toBeCloseTo(5.55, 2);

    const vtt = serializeVtt(SAMPLE_SUBTITLES);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    const parsedVtt = parseVtt(vtt);
    expect(parsedVtt).toHaveLength(SAMPLE_SUBTITLES.length);
    expect(parsedVtt[3]?.end).toBeCloseTo(17.85, 2);

    const auto = parseSubtitles(vtt);
    expect(auto.format).toBe('vtt');
    expect(auto.cues).toHaveLength(4);
  });

  it('shifts subtitle timestamps accurately when silences are removed', () => {
    const silences = [
      { id: 'sil_1', start: 3.2, end: 5.4, duration: 2.2 },
      { id: 'sil_2', start: 8.8, end: 11.2, duration: 2.4 },
      { id: 'sil_3', start: 14.4, end: 16.0, duration: 1.6 },
    ];

    const edl = buildEditDecisionList(18.0, silences, { paddingSec: 0 });
    const shifted = shiftSubtitlesForEdl(SAMPLE_SUBTITLES, edl);

    expect(shifted).toHaveLength(4);
    // Cue 1 untouched
    expect(shifted[0]?.start).toBeCloseTo(0.15, 2);
    expect(shifted[0]?.end).toBeCloseTo(3.05, 2);
    // Cue 2 shifted left by 2.2s
    expect(shifted[1]?.start).toBeCloseTo(3.35, 2);
    expect(shifted[1]?.end).toBeCloseTo(6.45, 2);
    // Cue 3 shifted left by 4.6s (2.2 + 2.4)
    expect(shifted[2]?.start).toBeCloseTo(6.75, 2);
    // Cue 4 shifted left by 6.2s (2.2 + 2.4 + 1.6)
    expect(shifted[3]?.start).toBeCloseTo(9.9, 2);
  });

  it('drops cues completely contained inside removed silence regions', () => {
    const edl = buildEditDecisionList(
      10,
      [{ id: 'sil_1', start: 3, end: 7, duration: 4 }],
      { paddingSec: 0 },
    );
    const cues = [
      { id: 'c1', index: 1, start: 0.5, end: 2.0, text: 'Before silence' },
      { id: 'c2', index: 2, start: 4.0, end: 5.5, text: 'Ghost noise inside silence' },
      { id: 'c3', index: 3, start: 7.5, end: 9.0, text: 'After silence' },
    ];

    const shifted = shiftSubtitlesForEdl(cues, edl);
    expect(shifted).toHaveLength(2);
    expect(shifted[0]?.text).toBe('Before silence');
    expect(shifted[1]?.text).toBe('After silence');
    expect(shifted[1]?.start).toBeCloseTo(3.5, 2);
  });
});

describe('FFmpeg subtitle burn-in integration', () => {
  let tmpDir: string;
  let videoPath: string;
  let srtPath: string;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-subs-test-'));
    videoPath = path.join(tmpDir, 'sample.mp4');
    srtPath = path.join(tmpDir, 'sample.srt');
    await generateSampleMedia(videoPath, {
      subtitleOutputPath: srtPath,
      width: 320,
      height: 180,
    });
  }, 60_000);

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('burns SRT subtitles cleanly onto video with Windows-safe filter escaping', async () => {
    const outPath = path.join(tmpDir, 'burned.mp4');
    await writeFile(srtPath, serializeSrt(SAMPLE_SUBTITLES), 'utf8');

    const result = await burnSubtitles(videoPath, srtPath, outPath, { fontSize: 18 });
    expect(result.durationSec).toBeGreaterThanOrEqual(17.5);
  }, 60_000);
});
