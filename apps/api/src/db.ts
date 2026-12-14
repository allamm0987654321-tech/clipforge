import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ChapterDefinition,
  EditDecisionList,
  MediaInfo,
  ProgressEvent,
  SubtitleCue,
  WaveformData,
} from '@clipforge/core';

export type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type JobType = 'trim-silence' | 'extract-clips' | 'burn-subtitles';

export interface JobOutputFile {
  index: number;
  label: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
}

export interface MediaAssetRecord {
  id: string;
  originalName: string;
  storedPath: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  metadata: MediaInfo;
  waveform: WaveformData | null;
  lastEdl: EditDecisionList | null;
  chapters: ChapterDefinition[];
  subtitles: SubtitleCue[];
  createdAt: string;
}

export interface JobRecord {
  id: string;
  mediaId: string;
  type: JobType;
  status: JobStatus;
  payload: Record<string, unknown>;
  progress: ProgressEvent;
  outputs: JobOutputFile[];
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

interface RawMediaRow {
  id: string;
  original_name: string;
  stored_path: string;
  mime_type: string;
  duration_sec: number;
  size_bytes: number;
  has_video: number;
  has_audio: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  metadata_json: string;
  waveform_json: string | null;
  edl_json: string | null;
  chapters_json: string;
  subtitles_json: string;
  created_at: string;
}

interface RawJobRow {
  id: string;
  media_id: string;
  type: JobType;
  status: JobStatus;
  payload_json: string;
  progress_json: string;
  outputs_json: string;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

function mapMediaRow(row: RawMediaRow): MediaAssetRecord {
  return {
    id: row.id,
    originalName: row.original_name,
    storedPath: row.stored_path,
    mimeType: row.mime_type,
    durationSec: row.duration_sec,
    sizeBytes: row.size_bytes,
    hasVideo: row.has_video === 1,
    hasAudio: row.has_audio === 1,
    width: row.width,
    height: row.height,
    fps: row.fps,
    metadata: JSON.parse(row.metadata_json) as MediaInfo,
    waveform: row.waveform_json ? (JSON.parse(row.waveform_json) as WaveformData) : null,
    lastEdl: row.edl_json ? (JSON.parse(row.edl_json) as EditDecisionList) : null,
    chapters: JSON.parse(row.chapters_json) as ChapterDefinition[],
    subtitles: JSON.parse(row.subtitles_json) as SubtitleCue[],
    createdAt: row.created_at,
  };
}

function mapJobRow(row: RawJobRow): JobRecord {
  return {
    id: row.id,
    mediaId: row.media_id,
    type: row.type,
    status: row.status,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    progress: JSON.parse(row.progress_json) as ProgressEvent,
    outputs: JSON.parse(row.outputs_json) as JobOutputFile[],
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export class ClipForgeDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        original_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        duration_sec REAL NOT NULL,
        size_bytes INTEGER NOT NULL,
        has_video INTEGER NOT NULL,
        has_audio INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        fps REAL,
        metadata_json TEXT NOT NULL,
        waveform_json TEXT,
        edl_json TEXT,
        chapters_json TEXT NOT NULL DEFAULT '[]',
        subtitles_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        progress_json TEXT NOT NULL,
        outputs_json TEXT NOT NULL DEFAULT '[]',
        error_message TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        FOREIGN KEY (media_id) REFERENCES media_assets(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
      CREATE INDEX IF NOT EXISTS idx_jobs_media_id ON jobs(media_id);
    `);
  }

  public close(): void {
    this.db.close();
  }

  public insertMedia(asset: MediaAssetRecord): MediaAssetRecord {
    const stmt = this.db.prepare(`
      INSERT INTO media_assets (
        id, original_name, stored_path, mime_type, duration_sec, size_bytes,
        has_video, has_audio, width, height, fps, metadata_json,
        waveform_json, edl_json, chapters_json, subtitles_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      asset.id,
      asset.originalName,
      asset.storedPath,
      asset.mimeType,
      asset.durationSec,
      asset.sizeBytes,
      asset.hasVideo ? 1 : 0,
      asset.hasAudio ? 1 : 0,
      asset.width,
      asset.height,
      asset.fps,
      JSON.stringify(asset.metadata),
      asset.waveform ? JSON.stringify(asset.waveform) : null,
      asset.lastEdl ? JSON.stringify(asset.lastEdl) : null,
      JSON.stringify(asset.chapters),
      JSON.stringify(asset.subtitles),
      asset.createdAt,
    );

    return asset;
  }

  public listMedia(): MediaAssetRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM media_assets ORDER BY created_at DESC')
      .all() as unknown as RawMediaRow[];
    return rows.map(mapMediaRow);
  }

  public getMediaById(id: string): MediaAssetRecord | null {
    const row = this.db
      .prepare('SELECT * FROM media_assets WHERE id = ?')
      .get(id) as unknown as RawMediaRow | undefined;
    return row ? mapMediaRow(row) : null;
  }

  public updateMediaWaveform(id: string, waveform: WaveformData): void {
    this.db
      .prepare('UPDATE media_assets SET waveform_json = ? WHERE id = ?')
      .run(JSON.stringify(waveform), id);
  }

  public updateMediaEdl(id: string, edl: EditDecisionList): void {
    this.db
      .prepare('UPDATE media_assets SET edl_json = ? WHERE id = ?')
      .run(JSON.stringify(edl), id);
  }

  public updateMediaChapters(id: string, chapters: ChapterDefinition[]): void {
    this.db
      .prepare('UPDATE media_assets SET chapters_json = ? WHERE id = ?')
      .run(JSON.stringify(chapters), id);
  }

  public updateMediaSubtitles(id: string, subtitles: SubtitleCue[]): void {
    this.db
      .prepare('UPDATE media_assets SET subtitles_json = ? WHERE id = ?')
      .run(JSON.stringify(subtitles), id);
  }

  public deleteMedia(id: string): boolean {
    const res = this.db.prepare('DELETE FROM media_assets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public insertJob(job: JobRecord): JobRecord {
    this.db
      .prepare(`
        INSERT INTO jobs (
          id, media_id, type, status, payload_json, progress_json,
          outputs_json, error_message, created_at, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        job.id,
        job.mediaId,
        job.type,
        job.status,
        JSON.stringify(job.payload),
        JSON.stringify(job.progress),
        JSON.stringify(job.outputs),
        job.errorMessage,
        job.createdAt,
        job.startedAt,
        job.completedAt,
      );
    return job;
  }

  public getJobById(id: string): JobRecord | null {
    const row = this.db
      .prepare('SELECT * FROM jobs WHERE id = ?')
      .get(id) as unknown as RawJobRow | undefined;
    return row ? mapJobRow(row) : null;
  }

  public listJobs(params: {
    page: number;
    pageSize: number;
    status?: JobStatus;
    mediaId?: string;
  }): { data: JobRecord[]; totalItems: number } {
    const clauses: string[] = [];
    const args: Array<string | number> = [];

    if (params.status) {
      clauses.push('status = ?');
      args.push(params.status);
    }
    if (params.mediaId) {
      clauses.push('media_id = ?');
      args.push(params.mediaId);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) as total FROM jobs ${where}`)
      .get(...args) as unknown as { total: number };

    const offset = (params.page - 1) * params.pageSize;
    const rows = this.db
      .prepare(`SELECT * FROM jobs ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...args, params.pageSize, offset) as unknown as RawJobRow[];

    return {
      data: rows.map(mapJobRow),
      totalItems: Number(countRow.total),
    };
  }

  public updateJob(
    id: string,
    patch: Partial<
      Pick<JobRecord, 'status' | 'progress' | 'outputs' | 'errorMessage' | 'startedAt' | 'completedAt'>
    >,
  ): JobRecord | null {
    const existing = this.getJobById(id);
    if (!existing) return null;

    const updated: JobRecord = {
      ...existing,
      ...patch,
    };

    this.db
      .prepare(`
        UPDATE jobs
        SET status = ?, progress_json = ?, outputs_json = ?,
            error_message = ?, started_at = ?, completed_at = ?
        WHERE id = ?
      `)
      .run(
        updated.status,
        JSON.stringify(updated.progress),
        JSON.stringify(updated.outputs),
        updated.errorMessage,
        updated.startedAt,
        updated.completedAt,
        id,
      );

    return updated;
  }

  /**
   * Marks jobs left in RUNNING state across an unexpected server crash as FAILED.
   * Returns QUEUED job IDs that should be re-enqueued on boot.
   */
  public recoverJobsOnStartup(): { recoveredFailed: number; pendingJobIds: string[] } {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`
        UPDATE jobs
        SET status = 'FAILED',
            error_message = 'Job interrupted by server restart',
            completed_at = ?
        WHERE status = 'RUNNING'
      `)
      .run(now);

    const pendingRows = this.db
      .prepare("SELECT id FROM jobs WHERE status = 'QUEUED' ORDER BY created_at ASC")
      .all() as unknown as Array<{ id: string }>;

    return {
      recoveredFailed: Number(res.changes),
      pendingJobIds: pendingRows.map((r) => r.id),
    };
  }
}
