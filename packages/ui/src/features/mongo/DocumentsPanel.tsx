import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileUp,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatMongo, type MongoDoc, type MongoFind } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { selectionBounds, type GridSelection } from '@/components/grid/selection';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useCanWrite, useChange } from '@/features/nosql/useChange';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';
import type { MongoTabState } from './actions';
import { findDocs, mongoKey, useCount, useFind } from './api';
import { DocEditor } from './DocEditor';
import { DocViews, ModePicker } from './DocViews';
import { ExportDialog, ImportDialog } from './FileDialogs';
import { parseDoc, parseDocs, parsePart, type DocMode } from './text';

const PARTS = ['filter', 'projection', 'sort'] as const;
const LIMITS = [20, 50, 100, 500, 1000];

type Query = Pick<MongoFind, 'filter' | 'projection' | 'sort'>;

/** Query bar, documents (grid, tree, text), and editing. */
export function DocumentsPanel({ tabId, state }: { tabId: string; state: MongoTabState }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { connectionId, database, collection } = state;
  const ref = { database, collection };
  const canWrite = useCanWrite(connectionId);
  const change = useChange(connectionId, 'mongo');
  const [text, setText] = useState({
    filter: state.filter ?? '',
    projection: state.projection ?? '',
    sort: state.sort ?? '',
  });
  const [parseError, setParseError] = useState<string>();
  const [query, setQuery] = useState<Query>(() => {
    try {
      return {
        filter: parsePart(text.filter) ?? {},
        projection: parsePart(text.projection),
        sort: parsePart(text.sort),
      };
    } catch {
      return { filter: {} };
    }
  });
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(50);
  const [mode, setMode] = useState<DocMode>('grid');
  const [sel, setSel] = useState<GridSelection | null>(null);
  const [editing, setEditing] = useState<MongoDoc | 'new'>();
  const [file, setFile] = useState<'import' | 'export'>();
  const q: MongoFind = { ...ref, ...query, skip: page * limit, limit };
  const docs = useFind(connectionId, q);
  const count = useCount(connectionId, q);
  const list = docs.data?.docs ?? [];

  const reload = () => {
    setSel(null);
    void qc.invalidateQueries({ queryKey: mongoKey(connectionId, ref) });
  };
  const run = (e?: React.FormEvent) => {
    e?.preventDefault();
    for (const p of PARTS) {
      try {
        parsePart(text[p]);
      } catch (err) {
        setParseError(`${t(`mongo.${p}`)}: ${(err as Error).message}`);
        return;
      }
    }
    setParseError(undefined);
    setQuery({
      filter: parsePart(text.filter) ?? {},
      projection: parsePart(text.projection),
      sort: parsePart(text.sort),
    });
    setPage(0);
    useWorkspace.getState().updateTab(tabId, { state: text });
    reload();
  };

  // The grid may show a projection or an old version: edit the whole, current document.
  const edit = async (d: MongoDoc) => {
    if (!d.id || !canWrite) return;
    try {
      const filter = JSON.parse(d.id) as Record<string, unknown>;
      const fresh = (await findDocs(connectionId, { ...ref, filter, limit: 1 })).docs[0];
      if (fresh) setEditing(fresh);
      else toast.error(t('mongo.gone'));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const submit = async (value: string) => {
    const done = () => {
      setEditing(undefined);
      reload();
    };
    if (editing === 'new')
      return change.start(
        t('mongo.insert'),
        { change: { ...ref, kind: 'insert', docs: parseDocs(value) } },
        done,
      );
    const d = editing!;
    return change.start(
      t('mongo.edit'),
      { change: { ...ref, kind: 'update', id: d.id!, before: d.doc, after: parseDoc(value) } },
      done,
    );
  };
  const remove = (targets: MongoDoc[]) => {
    const ids = targets.flatMap((d) => (d.id ? [d.id] : []));
    if (ids.length)
      change.tryStart(
        t('mongo.deleteCount', { count: ids.length }),
        { change: { ...ref, kind: 'delete', ids } },
        reload,
      );
  };
  const b = sel && mode === 'grid' ? selectionBounds(sel) : undefined;
  const selected = b ? list.slice(b.r0, b.r1 + 1) : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form onSubmit={run} className="flex flex-wrap items-end gap-2 border-b px-3 py-2">
        {PARTS.map((p) => (
          <label
            key={p}
            className={`text-[11px] text-muted-foreground ${p === 'filter' ? 'min-w-64 flex-[2]' : 'min-w-36 flex-1'}`}
          >
            {t(`mongo.${p}`)}
            <Input
              className="h-7 font-mono text-xs text-foreground"
              value={text[p]}
              placeholder={t(`mongo.${p}Placeholder`)}
              onChange={(e) => setText({ ...text, [p]: e.target.value })}
            />
          </label>
        ))}
        <Button type="submit" size="sm">
          <Play /> {t('mongo.find')}
        </Button>
      </form>
      {parseError && <ErrorBox error={parseError} className="m-2" />}
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1">
        <ModePicker mode={mode} onChange={setMode} />
        {canWrite && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditing('new')}>
              <Plus /> {t('mongo.insert')}
            </Button>
            {mode === 'grid' && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selected.length !== 1}
                  onClick={() => void edit(selected[0]!)}
                >
                  <Pencil /> {t('mongo.edit')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!selected.length}
                  onClick={() => remove(selected)}
                >
                  <Trash2 /> {t('mongo.delete')}
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => setFile('import')}>
              <FileUp /> {t('mongo.import')}
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={() => setFile('export')}>
          <FileDown /> {t('mongo.export')}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground" data-testid="mongo-range">
          {list.length > 0 &&
            t('mongo.range', {
              from: page * limit + 1,
              to: page * limit + list.length,
              total: count.data?.toLocaleString() ?? '…',
            })}
        </span>
        <Select
          aria-label={t('mongo.pageSize')}
          className="h-7 w-20 text-xs"
          value={limit}
          onChange={(e) => {
            setLimit(Number(e.target.value));
            setPage(0);
          }}
        >
          {LIMITS.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </Select>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('mongo.previous')}
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('mongo.next')}
          disabled={!docs.data?.hasMore}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {docs.error ? (
          <ErrorBox error={docs.error} className="m-3" />
        ) : docs.data ? (
          <DocViews
            docs={list}
            mode={mode}
            first={page * limit}
            selection={sel}
            onSelectionChange={setSel}
            onEdit={canWrite ? (d) => void edit(d) : undefined}
            onDelete={canWrite ? remove : undefined}
          />
        ) : (
          <p className="p-4 text-sm text-muted-foreground">{t('common.loading')}</p>
        )}
      </div>
      {editing && (
        <DocEditor
          title={t(editing === 'new' ? 'mongo.insert' : 'mongo.edit')}
          initial={editing === 'new' ? '' : formatMongo(editing.doc)}
          onSubmit={submit}
          onClose={() => setEditing(undefined)}
        />
      )}
      {file === 'export' && (
        <ExportDialog
          connectionId={connectionId}
          target={ref}
          filter={query.filter}
          sort={query.sort}
          onClose={() => setFile(undefined)}
        />
      )}
      {file === 'import' && (
        <ImportDialog
          connectionId={connectionId}
          target={ref}
          onClose={() => {
            setFile(undefined);
            reload();
          }}
        />
      )}
      {change.dialog}
    </div>
  );
}
