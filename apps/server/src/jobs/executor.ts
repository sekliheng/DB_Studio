import { modelSyncExecutor } from '../models/model-sync.js';
import { generateExecutor } from '../generate/executor.js';
import { automationExecutor } from '../automation/executor.js';
import type { DatabaseDriver, DriverSession } from '@dbstudio/drivers';
import type {
  BackupSpec,
  DataSyncSpec,
  ExportSpec,
  JobResult,
  RestoreSpec,
  ModelSyncSpec,
  GenerateSpec,
  AutomationRunSpec,
  MongoExportSpec,
  MongoImportSpec,
  StructureSyncSpec,
  ImportSpec,
  JobItem,
  JobLogEntry,
  JobPreview,
  Role,
  TransferSpec,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import type { ConnectionService } from '../services/connections.js';
import type { FileStore } from '../services/files.js';
import { mongoExportExecutor, mongoImportExecutor } from './mongo.js';
import { exportExecutor } from './export.js';
import { importExecutor } from './import.js';
import { transferExecutor } from './transfer.js';
import { backupExecutor } from '../sync/backup.js';
import { dataSyncExecutor } from '../sync/data.js';
import { restoreExecutor } from '../sync/restore.js';
import { structureSyncExecutor } from '../sync/structure.js';

export interface JobUser {
  id: string;
  role: Role;
}

/** What an executor gets while previewing or running a job. */
export interface JobRun {
  /** Job id ('preview' while previewing). */
  id: string;
  user: JobUser;
  signal: AbortSignal;
  files: FileStore;
  connections: ConnectionService;
  db: AppDb;
  log(level: JobLogEntry['level'], message: string, detail?: string): void;
  /** Record a statement in the audit log (only when the connection is audited). */
  audit(entry: {
    connectionId: string;
    database?: string;
    sql: string;
    durationMs: number;
    rowCount?: number | null;
    error?: string;
  }): Promise<void>;
  /** Mutable progress; call `changed()` after updating it. */
  progress: { done: number; total?: number; failed: number; items: JobItem[] };
  changed(): void;
  /**
   * Run `fn` on a session of the connection. A running job gets its own session per `role`
   * (closed when the job ends); previews use the connection's browsing session.
   */
  session<T>(
    connectionId: string,
    database: string | undefined,
    fn: (session: DriverSession, driver: DatabaseDriver) => Promise<T>,
    role?: string,
  ): Promise<T>;
  closeSessions(): Promise<void>;
}

export interface Executor<S> {
  title(spec: S): string;
  /** Whether the job changes a database (viewers may only run jobs that do not). */
  writes(spec: S): boolean;
  preview(ctx: JobRun, spec: S): Promise<JobPreview>;
  run(ctx: JobRun, spec: S): Promise<{ fileId?: string; result?: JobResult } | void>;
}

export const EXECUTORS: {
  export: Executor<ExportSpec>;
  import: Executor<ImportSpec>;
  transfer: Executor<TransferSpec>;
  structureSync: Executor<StructureSyncSpec>;
  dataSync: Executor<DataSyncSpec>;
  backup: Executor<BackupSpec>;
  restore: Executor<RestoreSpec>;
  modelSync: Executor<ModelSyncSpec>;
  generate: Executor<GenerateSpec>;
  automation: Executor<AutomationRunSpec>;
  mongoExport: Executor<MongoExportSpec>;
  mongoImport: Executor<MongoImportSpec>;
} = {
  export: exportExecutor,
  import: importExecutor,
  transfer: transferExecutor,
  structureSync: structureSyncExecutor,
  dataSync: dataSyncExecutor,
  backup: backupExecutor,
  restore: restoreExecutor,
  modelSync: modelSyncExecutor,
  generate: generateExecutor,
  automation: automationExecutor,
  mongoExport: mongoExportExecutor,
  mongoImport: mongoImportExecutor,
};
