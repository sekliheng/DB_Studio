import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  CircleSlash,
  Folder,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { HistoryEntry, SavedQuery, Snippet, SnippetInput } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { openQueryTab } from './actions';
import { ItemSharing } from '@/features/sharing/ItemSharing';
import { savedKeys } from './useSaveQuery';
import { snippetText } from './snippets';

type Side = 'history' | 'saved' | 'snippets' | 'ai';

export function SidePanel(p: {
  side: Side;
  connectionId?: string;
  onClose(): void;
  onChangeSide(s: Side): void;
  onInsert(text: string): void;
  /** The assistant; absent when it is not available to this user. */
  ai?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const sides: Side[] = ['history', 'saved', 'snippets', ...(p.ai ? (['ai'] as const) : [])];
  return (
    <aside
      className="flex w-80 shrink-0 flex-col border-l bg-panel"
      aria-label={t(`query.${p.side}`)}
    >
      <div className="flex h-8 shrink-0 items-center border-b text-xs">
        {sides.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => p.onChangeSide(s)}
            className={cn(
              'h-full px-3',
              p.side === s
                ? 'font-semibold text-foreground shadow-[inset_0_-2px_0_var(--primary)]'
                : 'text-muted-foreground',
            )}
          >
            {t(`query.${s}`)}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={p.onClose}
          className="ml-auto px-2 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {p.side === 'history' && (
          <HistoryList connectionId={p.connectionId} onInsert={p.onInsert} />
        )}
        {p.side === 'saved' && <SavedList connectionId={p.connectionId} />}
        {p.side === 'ai' && p.ai}
        {p.side === 'snippets' && <SnippetList onInsert={p.onInsert} />}
      </div>
    </aside>
  );
}

function HistoryList({
  connectionId,
  onInsert,
}: {
  connectionId?: string;
  onInsert(s: string): void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const history = useQuery({
    queryKey: ['history', connectionId ?? '', search],
    queryFn: async () => {
      const q = new URLSearchParams({ limit: '200' });
      if (connectionId) q.set('connectionId', connectionId);
      if (search) q.set('search', search);
      return (await api<{ entries: HistoryEntry[] }>('GET', `/history?${q}`)).entries;
    },
    refetchInterval: 5000,
  });
  const clear = useMutation({
    mutationFn: () => api('DELETE', '/history'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['history'] }),
  });
  return (
    <div>
      <div className="flex items-center gap-1 border-b p-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-7 pl-7 text-xs"
            placeholder={t('query.searchHistory')}
            aria-label={t('query.searchHistory')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('query.clearHistory')}
          onClick={() => clear.mutate()}
        >
          <Trash2 />
        </Button>
      </div>
      <ErrorBox error={history.error} className="m-2" />
      {history.data?.length === 0 && (
        <p className="p-3 text-xs text-muted-foreground">{t('query.noHistory')}</p>
      )}
      {history.data?.map((h) => (
        <button
          key={h.id}
          type="button"
          title={h.error ?? h.sql}
          onDoubleClick={() => onInsert(h.sql)}
          className="block w-full border-b px-2 py-1.5 text-left text-xs hover:bg-muted"
          data-testid="history-entry"
        >
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {h.status === 'ok' ? (
              <CheckCircle2 className="size-3 text-emerald-600" />
            ) : h.status === 'error' ? (
              <AlertCircle className="size-3 text-destructive" />
            ) : (
              <CircleSlash className="size-3" />
            )}
            {new Date(h.createdAt).toLocaleString()}
            <span className="ml-auto tabular-nums">{h.durationMs} ms</span>
          </div>
          <div className="mt-0.5 line-clamp-3 break-all font-mono text-[11px]">{h.sql}</div>
        </button>
      ))}
      <p className="p-2 text-[11px] text-muted-foreground">{t('query.historyHint')}</p>
    </div>
  );
}

function SavedList({ connectionId }: { connectionId?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [del, setDel] = useState<SavedQuery | null>(null);
  const saved = useQuery({
    queryKey: [...savedKeys.all, connectionId ?? ''],
    queryFn: async () => {
      const q = connectionId ? `?connectionId=${connectionId}` : '';
      return (await api<{ queries: SavedQuery[] }>('GET', `/saved-queries${q}`)).queries;
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api('DELETE', `/saved-queries/${id}`),
    onSuccess: () => {
      setDel(null);
      void qc.invalidateQueries({ queryKey: savedKeys.all });
    },
  });
  const folders = useMemo(() => {
    const m = new Map<string, SavedQuery[]>();
    for (const q of saved.data ?? []) m.set(q.folder, [...(m.get(q.folder) ?? []), q]);
    return [...m.entries()];
  }, [saved.data]);
  return (
    <div className="py-1">
      <ErrorBox error={saved.error} className="m-2" />
      {saved.data?.length === 0 && (
        <p className="p-3 text-xs text-muted-foreground">{t('query.noSaved')}</p>
      )}
      {folders.map(([folder, list]) => (
        <div key={folder}>
          {folder && (
            <div className="flex items-center gap-1.5 px-2 pt-2 text-[11px] font-semibold text-muted-foreground">
              <Folder className="size-3.5" /> {folder}
            </div>
          )}
          {list.map((q) => (
            <div
              key={q.id}
              className="group flex items-center gap-1 px-2 py-1 text-xs hover:bg-muted"
            >
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left"
                title={q.sql}
                onClick={() =>
                  openQueryTab({
                    title: q.name,
                    savedQueryId: q.id,
                    sql: q.sql,
                    connectionId: q.connectionId ?? undefined,
                    database: q.database ?? undefined,
                    schema: q.schema ?? undefined,
                  })
                }
              >
                {q.name}
              </button>
              <ItemSharing kind="query" item={q} />
              {q.mine && (
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                  onClick={() => setDel(q)}
                >
                  <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
      {del && (
        <ConfirmDialog
          title={t('query.deleteSaved')}
          confirmLabel={t('common.delete')}
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setDel(null)}
          onConfirm={() => remove.mutate(del.id)}
        >
          {t('query.deleteSavedConfirm', { name: del.name })}
        </ConfirmDialog>
      )}
    </div>
  );
}

function SnippetList({ onInsert }: { onInsert(s: string): void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<SnippetInput>({
    name: '',
    prefix: '',
    body: '',
    description: '',
  });
  const snippets = useQuery({
    queryKey: ['snippets'],
    queryFn: async () => (await api<{ snippets: Snippet[] }>('GET', '/snippets')).snippets,
  });
  const create = useMutation({
    mutationFn: (s: SnippetInput) => api('POST', '/snippets', s),
    onSuccess: () => {
      setAdding(false);
      setForm({ name: '', prefix: '', body: '', description: '' });
      void qc.invalidateQueries({ queryKey: ['snippets'] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api('DELETE', `/snippets/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['snippets'] }),
  });
  return (
    <div>
      <div className="flex items-center justify-between border-b px-2 py-1.5">
        <span className="text-[11px] text-muted-foreground">{t('query.snippetsHint')}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('query.newSnippet')}
          onClick={() => setAdding((v) => !v)}
        >
          <Plus />
        </Button>
      </div>
      {adding && (
        <form
          className="space-y-1.5 border-b p-2"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(form);
          }}
        >
          <Input
            className="h-7 text-xs"
            placeholder={t('query.snippetName')}
            aria-label={t('query.snippetName')}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <Input
            className="h-7 text-xs"
            placeholder={t('query.snippetPrefix')}
            aria-label={t('query.snippetPrefix')}
            value={form.prefix}
            onChange={(e) => setForm({ ...form, prefix: e.target.value })}
            required
          />
          <Textarea
            className="font-mono text-xs"
            rows={4}
            placeholder="SELECT ${1:*} FROM ${2:table}"
            aria-label={t('query.snippetBody')}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            required
          />
          <ErrorBox error={create.error} />
          <Button size="sm" type="submit" disabled={create.isPending}>
            {t('common.save')}
          </Button>
        </form>
      )}
      {snippets.data?.map((s) => (
        <div
          key={s.id}
          className="group flex items-start gap-1 border-b px-2 py-1.5 text-xs hover:bg-muted"
        >
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            onClick={() => onInsert(snippetText(s.body))}
            title={s.body}
          >
            <div className="flex items-center gap-1.5">
              <span className="font-medium">{s.name}</span>
              <code className="rounded bg-muted px-1 text-[10px] text-muted-foreground">
                {s.prefix}
              </code>
            </div>
            <div className="truncate text-[11px] text-muted-foreground">{s.description}</div>
          </button>
          {!s.builtIn && (
            <button
              type="button"
              aria-label={t('common.delete')}
              className="opacity-0 group-hover:opacity-100"
              onClick={() => remove.mutate(s.id)}
            >
              <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
