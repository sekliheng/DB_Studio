import { create } from 'zustand';
import i18n from '@/i18n';
import type {
  ApiError,
  CellValue,
  ConfirmReason,
  ExplainResult,
  ResultColumn,
  ServerMessage,
} from '@dbstudio/shared';

export interface ResultSet {
  index: number;
  sql: string;
  offset: number;
  columns: ResultColumn[];
  rows: CellValue[][];
  rowCount: number;
  affectedRows?: number;
  truncated: boolean;
  durationMs?: number;
  done: boolean;
  error?: ApiError['error'];
}

export interface LogLine {
  time: number;
  kind: 'info' | 'error' | 'notice';
  text: string;
  sql?: string;
}

export interface ErrorMarker {
  /** Offset in the editor text where the failing statement starts. */
  offset: number;
  /** 1-based position inside the statement, when the database reports one. */
  position?: number;
  length: number;
  message: string;
}

export interface TabRuntime {
  runId?: string;
  startedAt?: number;
  results: ResultSet[];
  log: LogLine[];
  inTransaction: boolean;
  /** Which bottom panel is showing: a result index, 'messages' or 'plan'. */
  panel: number | 'messages' | 'plan';
  progress?: { done: number; total: number; failed: number };
  plan?: { result?: ExplainResult; loading: boolean; error?: unknown; analyze: boolean };
  marker?: ErrorMarker;
  /** Base offset of the run's SQL in the editor (when running a selection). */
  baseOffset: number;
  /** The server asked for confirmation before running these statements. */
  confirm?: {
    items: { index: number; sql: string; reasons: ConfirmReason[] }[];
    retry: () => void;
  };
}

const EMPTY: TabRuntime = {
  results: [],
  log: [],
  inTransaction: false,
  panel: 'messages',
  baseOffset: 0,
};

interface RuntimeState {
  tabs: Record<string, TabRuntime>;
  get(tabId: string): TabRuntime;
  update(tabId: string, fn: (t: TabRuntime) => Partial<TabRuntime>): void;
  remove(tabId: string): void;
}

export const useQueryRuntime = create<RuntimeState>()((set, get) => ({
  tabs: {},
  get: (tabId) => get().tabs[tabId] ?? EMPTY,
  update: (tabId, fn) =>
    set((s) => {
      const cur = s.tabs[tabId] ?? EMPTY;
      return { tabs: { ...s.tabs, [tabId]: { ...cur, ...fn(cur) } } };
    }),
  remove: (tabId) =>
    set((s) => {
      const tabs = { ...s.tabs };
      delete tabs[tabId];
      return { tabs };
    }),
}));

export function useTabRuntime(tabId: string): TabRuntime {
  return useQueryRuntime((s) => s.tabs[tabId] ?? EMPTY);
}

/** Apply one server message to a tab's runtime state (pure, so it is unit-testable). */
export function reduceMessage(t: TabRuntime, msg: ServerMessage): Partial<TabRuntime> {
  const now = Date.now();
  switch (msg.type) {
    case 'query.statement':
      return {
        results: [
          ...t.results,
          {
            index: msg.index,
            sql: msg.sql,
            offset: msg.offset,
            columns: [],
            rows: [],
            rowCount: 0,
            truncated: false,
            done: false,
          },
        ],
      };
    case 'query.columns':
      return {
        results: t.results.map((r) => (r.index === msg.index ? { ...r, columns: msg.columns } : r)),
        // Show the first result set as soon as it has columns.
        panel:
          t.panel === 'messages' && !t.results.some((r) => r.columns.length) ? msg.index : t.panel,
      };
    case 'query.rows':
      return {
        results: t.results.map((r) => {
          if (r.index !== msg.index) return r;
          // Mutating-append keeps large results cheap; the array identity changes via the spread.
          r.rows.push(...msg.rows);
          return { ...r, rowCount: r.rows.length };
        }),
      };
    case 'query.statementDone': {
      const r = t.results.find((x) => x.index === msg.index);
      const ms = Math.round(msg.durationMs);
      const what =
        msg.affectedRows != null
          ? i18n.t('query.log.affected', { count: msg.affectedRows, ms })
          : i18n.t(msg.truncated ? 'query.log.returnedLimit' : 'query.log.returned', {
              count: msg.rowCount,
              ms,
            });
      return {
        results: t.results.map((x) =>
          x.index === msg.index
            ? {
                ...x,
                done: true,
                truncated: msg.truncated,
                durationMs: msg.durationMs,
                affectedRows: msg.affectedRows,
              }
            : x,
        ),
        log: [
          ...t.log,
          ...(msg.messages ?? []).map((text) => ({ time: now, kind: 'notice' as const, text })),
          { time: now, kind: 'info', text: what, sql: r?.sql },
        ],
      };
    }
    case 'query.error': {
      const marker =
        msg.offset != null
          ? {
              offset: t.baseOffset + msg.offset,
              position: msg.error.dbError?.position,
              length: msg.error.dbError?.statement?.length ?? 1,
              message: msg.error.message,
            }
          : t.marker;
      return {
        results: t.results.map((x) =>
          x.index === msg.index ? { ...x, done: true, error: msg.error } : x,
        ),
        log: [
          ...t.log,
          {
            time: now,
            kind: 'error',
            text: `${msg.error.dbError?.code ? `[${msg.error.dbError.code}] ` : ''}${msg.error.message}`,
            sql: msg.error.dbError?.statement,
          },
        ],
        panel: 'messages',
        marker,
      };
    }
    case 'query.progress':
      return { progress: { done: msg.done, total: msg.total, failed: msg.failed } };
    case 'query.done':
      return {
        runId: undefined,
        startedAt: undefined,
        inTransaction: msg.inTransaction,
        log: [
          ...t.log,
          {
            time: now,
            kind: msg.failed ? 'error' : 'info',
            text: msg.cancelled
              ? i18n.t('query.log.cancelled', { count: msg.executed })
              : i18n.t('query.log.finished', {
                  count: msg.executed,
                  failed: msg.failed,
                  ms: Math.round(msg.durationMs),
                }),
          },
        ],
      };
    default:
      return {};
  }
}
