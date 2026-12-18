import type { DatabaseDriver, DriverSession } from '@dbstudio/drivers';
import type {
  ExportSpec,
  ImportSpec,
  JobItem,
  JobLogEntry,
  JobPreview,
  Role,
  TransferSpec,
} from '@dbstudio/shared';
import type { ConnectionService } from '../services/connections.js';
import type { FileStore } from '../services/files.js';
import { exportExecutor } from './export.js';
import { importExecutor } from './import.js';
import { transferExecutor } from './transfer.js';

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
  log(level: JobLogEntry['level'], message: string, detail?: string): void;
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
  preview(ctx: JobRun, spec: S): Promise<JobPreview>;
  run(ctx: JobRun, spec: S): Promise<{ fileId?: string } | void>;
}

export const EXECUTORS: {
  export: Executor<ExportSpec>;
  import: Executor<ImportSpec>;
  transfer: Executor<TransferSpec>;
} = {
  export: exportExecutor,
  import: importExecutor,
  transfer: transferExecutor,
};
