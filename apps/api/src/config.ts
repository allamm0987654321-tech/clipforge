import path from 'node:path';

export interface ApiConfig {
  port: number;
  host: string;
  dataDir: string;
  uploadsDir: string;
  outputsDir: string;
  dbPath: string;
  maxConcurrency: number;
  maxUploadBytes: number;
}

export function loadConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.CLIPFORGE_DATA_DIR ?? path.join(process.cwd(), '.data'),
  );

  return {
    port: overrides.port ?? Number(process.env.PORT ?? 4000),
    host: overrides.host ?? process.env.HOST ?? '127.0.0.1',
    dataDir,
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    outputsDir: overrides.outputsDir ?? path.join(dataDir, 'outputs'),
    dbPath: overrides.dbPath ?? path.join(dataDir, 'clipforge.sqlite'),
    maxConcurrency: overrides.maxConcurrency ?? Number(process.env.CLIPFORGE_CONCURRENCY ?? 2),
    maxUploadBytes:
      overrides.maxUploadBytes ?? Number(process.env.CLIPFORGE_MAX_UPLOAD_MB ?? 500) * 1024 * 1024,
  };
}
