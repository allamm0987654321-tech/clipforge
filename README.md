# ClipForge

ClipForge is a TypeScript monorepo for automated video and podcast post-production powered by FFmpeg. It combines a reusable media-processing core, a terminal CLI, a persistent SQLite job-queue API with live SSE progress streaming, and a browser-based NLE studio with an interactive waveform timeline.

## Architecture

```text
clipforge/
├── packages/core   # Pure FFmpeg/FFprobe engine (EDL silence trimming, clips, SRT/VTT resync, PCM waveform)
├── apps/cli        # Terminal CLI (`clipforge`) wrapping @clipforge/core
├── apps/api        # Fastify REST API + node:sqlite persistent job queue + SSE progress + HTTP Range streaming
└── apps/web        # React + Vite Web Studio (Canvas waveform, silence toggle, 9:16 guides, live render queue)
```

### Key Technical Highlights

- **Non-destructive Edit Decision Lists (EDL):** Silence detection parses FFmpeg `silencedetect` logs, adds configurable speech breathing margins (padding), supports per-segment Cut/Keep overrides, and compiles a single FFmpeg filtergraph.
- **Subtitle Time-Remapping:** Parses and serializes SRT and WebVTT, automatically shifting cue timestamps to match cut timelines and burning styled subtitles into video with cross-platform path escaping.
- **Streaming PCM Waveform Extraction:** Decodes mono 8 kHz `s16le` PCM directly over stdout pipes (no temporary WAV files) to compute peak/RMS visualization buckets.
- **Persistent Job Queue + Live SSE:** Uses Node's native `node:sqlite` (WAL mode) with configurable worker concurrency, `AbortController` job cancellation, crash recovery on startup, and Server-Sent Events (`/api/jobs/events`) streaming FFmpeg speed, progress percentage, and ETA.
- **HTTP Range Media Streaming:** RFC 7233 `206 Partial Content` streaming for smooth browser scrubbing on both source uploads and rendered outputs.
- **Zero-Fixture FFmpeg Integration Tests:** Automated Vitest suites synthesize deterministic media via FFmpeg `lavfi` at test time—no large binary fixtures committed to Git.

## Prerequisites

- **Node.js** `>= 22.13` (tested on Node 24)
- **pnpm** `10+`
- **FFmpeg** and **FFprobe** available on `PATH` (or configured via `FFMPEG_PATH` / `FFPROBE_PATH`)

Verify FFmpeg:

```bash
ffmpeg -version
ffprobe -version
```

## Quick Start

```bash
pnpm install
pnpm build
pnpm dev
```

- **Web Studio:** `http://127.0.0.1:5173`
- **API Server:** `http://127.0.0.1:4000`

Click **Generate sample** in the studio to synthesize an 18-second recording with three deliberate silent gaps, chapters, and SRT captions—ready to trim, preview, and export immediately.

## CLI Usage

```bash
# Verify FFmpeg setup
pnpm cli doctor

# Generate a synthetic sample video + SRT file
pnpm cli generate-sample -o ./tmp/sample.mp4 -s ./tmp/sample.srt

# Inspect streams, codec, resolution, and duration
pnpm cli inspect ./tmp/sample.mp4

# Detect silences and export an EDL JSON
pnpm cli detect-silence ./tmp/sample.mp4 --threshold -35 --min-duration 0.5 --edl ./tmp/edl.json

# Trim silences into a tightened video
pnpm cli trim-silence ./tmp/sample.mp4 -o ./tmp/trimmed.mp4 --edl ./tmp/edl.json

# Remap SRT/VTT captions to match the trimmed timeline
pnpm cli subtitles shift ./tmp/sample.srt --edl ./tmp/edl.json -o ./tmp/trimmed.srt

# Burn subtitles onto a video
pnpm cli subtitles burn ./tmp/trimmed.mp4 --subs ./tmp/trimmed.srt -o ./tmp/final.mp4

# Batch-extract vertical 9:16 Reels/Shorts with blurred backdrop
pnpm cli clip ./tmp/sample.mp4 --chapters ./chapters.json -o ./tmp/clips --aspect 9:16 --mode blur-pad
```

## API Overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | FFmpeg/FFprobe availability and uptime |
| `GET` | `/api/media` | List uploaded and generated media assets |
| `POST` | `/api/media` | Upload video/audio via multipart form |
| `POST` | `/api/media/sample` | Generate synthetic demo video with waveform, EDL, chapters, and SRT |
| `GET` | `/api/media/:id/stream` | Stream media with HTTP `Range` (`206`) support |
| `GET` | `/api/media/:id/waveform` | Extract/return cached audio peak & RMS buckets |
| `POST` | `/api/media/:id/analyze-silence` | Detect silences and compute EDL with optional preserved pause IDs |
| `PUT` | `/api/media/:id/chapters` | Save chapter/clip markers |
| `PUT` | `/api/media/:id/subtitles` | Save cues or import raw SRT/VTT |
| `GET` | `/api/media/:id/subtitles/export` | Export `.srt` or `.vtt` (`?shifted=true` remaps to current EDL) |
| `GET` | `/api/jobs` | Paginated render job history (`page`, `pageSize`, `status`, `mediaId`) |
| `POST` | `/api/jobs` | Enqueue `trim-silence`, `extract-clips`, or `burn-subtitles` job |
| `POST` | `/api/jobs/:id/cancel` | Cancel a queued or running FFmpeg render |
| `GET` | `/api/jobs/events` | Global Server-Sent Events stream for real-time queue progress |
| `GET` | `/api/jobs/:id/outputs/:index` | Stream or download rendered artifacts (`?download=1`) |

## Testing & Verification

```bash
pnpm typecheck
pnpm test
```

## Roadmap

Planned areas for active iteration:

- [ ] **Local Speech-to-Text (`whisper.cpp` / Faster-Whisper):** Automatic word-level transcription and auto-chaptering directly in the pipeline.
- [ ] **Loudness Normalization (`loudnorm`):** Two-pass EBU R128 (`-16 LUFS` podcast / `-14 LUFS` YouTube) audio mastering step.
- [ ] **Smart Face/Speaker Tracking Crop:** Dynamic `9:16` reframing that follows the active speaker instead of static center crop.
- [ ] **Watch-Folder Batch Processor:** Daemon mode in CLI that automatically processes dropped recordings using reusable JSON presets.
- [ ] **Keyboard-First NLE Shortcuts:** `I`/`O` in-out clip marking, `J`/`K`/`L` shuttle playback, and zoomable multi-resolution waveforms.
- [ ] **S3 / R2 Artifact Storage Adapter:** Pluggable storage backend alongside local disk for cloud worker deployments.
