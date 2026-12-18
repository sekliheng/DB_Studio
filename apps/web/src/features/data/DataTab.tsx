import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Filter,
  Hash,
  RefreshCw,
} from 'lucide-react';
import {
  DEFAULT_PAGE_SIZE,
  type FilterGroup,
  type ObjectType,
  type SortSpec,
  type TableTarget,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { Select } from '@/components/ui/form';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { useMe } from '@/features/auth/hooks';
import { useConnection, useTableStructure } from '@/features/connections/api';
import { fetchCount, useDataPage } from './api';
import { keyColumns } from './columns';
import { FilterBuilder } from './FilterBuilder';
import { isDirty } from './pending';
import { usePending } from './store';
import { TableEditor, type ReadOnlyReason, type TableEditorView } from './TableEditor';
import { activeConditions } from './view';

export interface DataTabState {
  connectionId: string;
  database?: string;
  schema?: string;
  table: string;
  objectType?: ObjectType;
  filter?: FilterGroup;
  where?: string;
  sort?: SortSpec[];
  page?: number;
  pageSize?: number;
  showFilter?: boolean;
  view?: TableEditorView;
}

const PAGE_SIZES = [100, 500, 1000, 5000];

/** Table data viewer / editor with server-side paging. */
export default function DataTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = tab.state as unknown as DataTabState;
  const patch = (next: Partial<DataTabState>) =>
    useWorkspace.getState().updateTab(tab.id, { state: next as Record<string, unknown> });
  const conn = useConnection(s.connectionId);
  const me = useMe();
  const pending = usePending(tab.id);
  const dirty = isDirty(pending);
  const [count, setCount] = useState<{ value?: number; loading?: boolean; error?: unknown }>({});

  const table: TableTarget = { database: s.database, schema: s.schema, name: s.table };
  const structure = useTableStructure(s.connectionId, table);
  const pageSize = s.pageSize ?? DEFAULT_PAGE_SIZE;
  const page = s.page ?? 0;
  const sort = s.sort ?? [];
  const pk = structure.data?.primaryKey?.columns;
  const query = {
    table,
    filter: activeConditions(s.filter) ? s.filter : undefined,
    where: s.where,
    sort,
    tiebreak: pk,
    offset: page * pageSize,
    limit: pageSize,
    sessionKey: tab.id,
  };
  const data = useDataPage(s.connectionId, query, !structure.isLoading);
  const rows = data.data?.rows ?? [];
  const columns = data.data?.columns ?? [];
  const keys = keyColumns(
    structure.data,
    columns.map((c) => c.name),
  );

  const readOnlyReason: ReadOnlyReason | undefined =
    s.objectType && s.objectType !== 'table'
      ? 'notTable'
      : conn?.readOnly
        ? 'readOnlyConnection'
        : me.data?.role === 'viewer'
          ? 'viewer'
          : structure.data && !keys
            ? 'noKey'
            : undefined;

  const refresh = () => {
    setCount({});
    void qc.invalidateQueries({ queryKey: ['data', s.connectionId] });
  };
  const goPage = (n: number) => patch({ page: Math.max(0, n) });
  const loadCount = async () => {
    setCount({ loading: true });
    try {
      setCount({ value: (await fetchCount(s.connectionId, query)).count });
    } catch (e) {
      setCount({ error: e });
    }
  };

  const onHeaderClick = (column: string, e: React.MouseEvent) => {
    if (dirty) return;
    const existing = sort.find((x) => x.column === column);
    const nextDir = !existing ? 'asc' : existing.dir === 'asc' ? 'desc' : undefined;
    let next: SortSpec[];
    if (e.shiftKey) {
      next = sort.filter((x) => x.column !== column);
      if (nextDir)
        next = existing
          ? sort.map((x) => (x.column === column ? { column, dir: nextDir } : x))
          : [...sort, { column, dir: nextDir }];
    } else next = nextDir ? [{ column, dir: nextDir }] : [];
    patch({ sort: next, page: 0 });
  };
  const headerSuffix = (column: string) => {
    const i = sort.findIndex((x) => x.column === column);
    if (i < 0) return null;
    const Icon = sort[i]!.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <span
        className="ml-auto flex items-center text-primary"
        aria-label={t(`data.sort.${sort[i]!.dir}`)}
      >
        <Icon className="size-3" />
        {sort.length > 1 && <span className="text-[10px]">{i + 1}</span>}
      </span>
    );
  };

  const nFilters = activeConditions(s.filter) + (s.where ? 1 : 0);
  const lastPage =
    count.value !== undefined ? Math.max(0, Math.ceil(count.value / pageSize) - 1) : undefined;
  const pagingBlocked = dirty ? t('data.applyFirst') : undefined;

  return (
    <div className="flex h-full flex-col" data-testid="data-tab">
      <div className="min-h-0 flex-1">
        <TableEditor
          editKey={tab.id}
          globalShortcuts
          widthScope={`${s.connectionId}:${s.database ?? ''}:${s.schema ?? ''}:${s.table}`}
          target={{ connectionId: s.connectionId, table, sessionKey: tab.id, keyColumns: keys }}
          resultColumns={columns}
          baseRows={rows}
          structure={structure.data}
          readOnlyReason={readOnlyReason}
          view={s.view ?? {}}
          onViewChange={(view) => patch({ view })}
          onApplied={refresh}
          onHeaderClick={onHeaderClick}
          headerSuffix={headerSuffix}
          onKeyDown={(e) => {
            if (e.key === 'F5' && !dirty) {
              e.preventDefault();
              refresh();
              return true;
            }
          }}
          leading={
            <>
              <Button
                size="sm"
                variant={s.showFilter ? 'secondary' : 'ghost'}
                onClick={() => patch({ showFilter: !s.showFilter })}
                aria-pressed={Boolean(s.showFilter)}
              >
                <Filter /> {t('data.filter')}
                {nFilters > 0 && (
                  <span className="rounded bg-primary px-1 text-[10px] text-primary-foreground">
                    {nFilters}
                  </span>
                )}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('common.refresh')}
                title={pagingBlocked ?? `${t('common.refresh')} (F5)`}
                disabled={dirty || data.isFetching}
                onClick={refresh}
              >
                <RefreshCw className={data.isFetching ? 'animate-spin' : undefined} />
              </Button>
              <span className="mx-1 h-4 w-px bg-border" />
            </>
          }
          banner={
            <>
              {s.showFilter && columns.length > 0 && (
                <FilterBuilder
                  key={JSON.stringify([s.filter, s.where])}
                  columns={columns.map((c) => c.name)}
                  value={{ filter: s.filter, where: s.where }}
                  onApply={(v) => {
                    setCount({});
                    patch({ filter: v.filter, where: v.where, page: 0 });
                  }}
                />
              )}
              <ErrorBox error={structure.error ?? data.error} className="m-2" />
            </>
          }
        />
      </div>
      <footer
        className="flex shrink-0 items-center gap-1 border-t bg-panel px-2 py-0.5 text-[11px] text-muted-foreground"
        data-testid="data-footer"
      >
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.firstPage')}
          disabled={page === 0 || dirty}
          title={pagingBlocked}
          onClick={() => goPage(0)}
        >
          <ChevronFirst />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.prevPage')}
          disabled={page === 0 || dirty}
          title={pagingBlocked}
          onClick={() => goPage(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="tabular-nums" data-testid="page-label">
          {t('data.pageLabel', { page: page + 1 })}
          {lastPage !== undefined && ` / ${lastPage + 1}`}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.nextPage')}
          disabled={!data.data?.hasMore || dirty}
          title={pagingBlocked}
          onClick={() => goPage(page + 1)}
        >
          <ChevronRight />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.lastPage')}
          disabled={lastPage === undefined || page >= lastPage || dirty}
          title={pagingBlocked}
          onClick={() => lastPage !== undefined && goPage(lastPage)}
        >
          <ChevronLast />
        </Button>
        <Select
          aria-label={t('data.pageSize')}
          value={pageSize}
          disabled={dirty}
          onChange={(e) => patch({ pageSize: Number(e.target.value), page: 0 })}
          className="h-6 w-auto px-1 text-[11px]"
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {t('data.perPage', { count: n })}
            </option>
          ))}
        </Select>
        <span className="ml-2 tabular-nums">
          {rows.length > 0 &&
            t('data.rowsRange', {
              from: (page * pageSize + 1).toLocaleString(),
              to: (page * pageSize + rows.length).toLocaleString(),
            })}
        </span>
        <span className="tabular-nums" data-testid="row-count">
          {count.value !== undefined ? (
            t('data.totalRows', { count: count.value, n: count.value.toLocaleString() })
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="h-5 px-1 text-[11px]"
              disabled={count.loading}
              onClick={() => void loadCount()}
            >
              <Hash className="size-3" />{' '}
              {count.loading ? t('common.loading') : t('data.countRows')}
            </Button>
          )}
        </span>
        {count.error != null && (
          <span className="text-destructive">{(count.error as Error).message}</span>
        )}
        <span className="ml-auto truncate font-mono" title={data.data?.sql}>
          {data.data && `${Math.round(data.data.durationMs)} ms · ${data.data.sql}`}
        </span>
      </footer>
    </div>
  );
}
