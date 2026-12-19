import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, Pencil, Plus, RefreshCw, TextCursorInput, Trash2 } from 'lucide-react';
import type { RedisChange, RedisText } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Checkbox, Textarea } from '@/components/ui/form';
import { useCanWrite, useChange } from '@/features/nosql/useChange';
import { formatBytes, formatCount } from '@/lib/format';
import { useKeyValue } from './api';
import { EntryDialog, type EntryField } from './EntryDialog';
import { canEditRow, entryForm, removeRow, ROW_TYPES } from './entries';
import { formatTtl, isBinary, keyOf, prettyJson, show } from './text';

interface FormState {
  title: string;
  fields: EntryField[];
  change(v: Record<string, string>): RedisChange;
  onDone?(v: Record<string, string>): void;
}

/** One key: its type, expiry and value, with an editor for each type. */
export function KeyPanel({
  connectionId,
  database,
  keyName,
  onChanged,
  onSelect,
}: {
  connectionId: string;
  database: string;
  keyName: RedisText;
  /** The key list is out of date (key deleted, renamed, expiry changed). */
  onChanged(): void;
  onSelect(key: RedisText | undefined): void;
}) {
  const { t } = useTranslation();
  const canWrite = useCanWrite(connectionId);
  const value = useKeyValue(connectionId, database, keyName);
  const change = useChange(connectionId, 'redis');
  const [form, setForm] = useState<FormState>();
  const first = value.data?.pages[0];
  const type = first?.type ?? '';
  const refresh = () => void value.refetch();
  const start = (title: string, c: RedisChange, done: () => void = refresh) =>
    change.tryStart(title, { database, change: c }, done);

  const edit = (row?: RedisText[]) =>
    setForm({
      title: t(row ? 'redis.editEntry' : 'redis.addEntry'),
      ...entryForm(t, type, keyName, row),
    });
  const ttl = () =>
    setForm({
      title: t('redis.setTtl'),
      fields: [
        {
          name: 'seconds',
          label: t('redis.ttlSeconds'),
          value: first!.ttl >= 0 ? String(first!.ttl) : '',
          type: 'number',
          optional: true,
          hint: t('redis.ttlHint'),
        },
      ],
      change: (v) => ({
        kind: 'expire',
        key: keyName,
        seconds: v.seconds!.trim() ? Number(v.seconds) : null,
      }),
      onDone: onChanged,
    });
  const rename = () =>
    setForm({
      title: t('redis.rename'),
      fields: [{ name: 'to', label: t('redis.newName'), value: show(keyName) }],
      change: (v) => ({ kind: 'rename', key: keyName, to: v.to! }),
      onDone: (v) => {
        onSelect(v.to!);
        onChanged();
      },
    });
  const remove = () =>
    start(t('redis.deleteKey'), { kind: 'delete', keys: [keyName] }, () => {
      onSelect(undefined);
      onChanged();
    });

  const action = (label: string, Icon: typeof Plus, onClick: () => void) => (
    <Button size="sm" variant="ghost" onClick={onClick}>
      <Icon /> {label}
    </Button>
  );
  return (
    <section aria-label={t('redis.key')} className="flex h-full min-h-0 flex-col">
      <div className="space-y-1 border-b px-3 py-2">
        <div className="flex items-center gap-2">
          {type && (
            <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[11px]">{type}</span>
          )}
          <h3 className="min-w-0 truncate font-mono text-sm font-semibold" data-testid="redis-key">
            {show(keyName)}
          </h3>
        </div>
        {first && (
          <p className="text-xs text-muted-foreground" data-testid="redis-meta">
            {[
              t(`redis.length.${type === 'string' || type === 'json' ? 'bytes' : 'entries'}`, {
                count: first.length,
                formatted: formatCount(first.length),
              }),
              first.ttl >= 0
                ? t('redis.expiresIn', { time: formatTtl(first.ttl) })
                : t('redis.noExpiry'),
              first.memoryBytes != null && formatBytes(first.memoryBytes),
              first.encoding,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        <div className="-ml-2 flex flex-wrap">
          {canWrite && first && (
            <>
              {type !== 'string' &&
                type !== 'json' &&
                action(t('redis.addEntry'), Plus, () => edit())}
              {action(t('redis.setTtl'), Clock, ttl)}
              {!isBinary(keyName) && action(t('redis.rename'), TextCursorInput, rename)}
              {action(t('common.delete'), Trash2, remove)}
            </>
          )}
          {action(t('common.refresh'), RefreshCw, refresh)}
        </div>
      </div>
      <ErrorBox error={value.error} className="m-3" />
      <div className="min-h-0 flex-1 overflow-auto">
        {first && (type === 'string' || type === 'json') && (
          <TextValue
            key={value.dataUpdatedAt}
            value={first.value}
            truncated={first.truncated}
            readOnly={!canWrite}
            onSave={(v) =>
              start(
                t('redis.editValue'),
                type === 'json'
                  ? { kind: 'jsonSet', key: keyName, value: v }
                  : { kind: 'set', key: keyName, value: v },
              )
            }
          />
        )}
        {first && ROW_TYPES.includes(type) && (
          <table className="w-full table-fixed text-xs" aria-label={t('redis.entries')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                {(
                  {
                    hash: ['field', 'value'],
                    list: ['index', 'value'],
                    set: ['member'],
                    zset: ['member', 'score'],
                  } as Record<string, string[]>
                )[type]!.map((c) => (
                  <th
                    key={c}
                    className={`px-3 py-1.5 font-normal ${c === 'index' ? 'w-20' : c === 'score' ? 'w-40' : ''}`}
                  >
                    {t(`redis.${c}`)}
                  </th>
                ))}
                {canWrite && <th className="w-20" />}
              </tr>
            </thead>
            <tbody className="font-mono">
              {value
                .data!.pages.flatMap((p) => p.rows ?? [])
                .map((row) => (
                  <tr
                    key={keyOf(row[0]!)}
                    data-testid="redis-row"
                    className="border-t hover:bg-accent/50"
                  >
                    {row.map((c, i) => (
                      <td key={i} className="truncate px-3 py-1" title={show(c).slice(0, 2000)}>
                        {show(c).slice(0, 500)}
                      </td>
                    ))}
                    {canWrite && (
                      <td className="whitespace-nowrap px-1 text-right">
                        {canEditRow(type, row) && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t('redis.editNamed', { name: show(row[0]) })}
                            onClick={() => edit(row)}
                          >
                            <Pencil />
                          </Button>
                        )}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t('redis.removeNamed', { name: show(row[0]) })}
                          onClick={() =>
                            start(t('redis.removeEntry'), removeRow(type, keyName, row))
                          }
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        )}
        {first && type === 'stream' && (
          <ol className="space-y-2 p-3 text-xs">
            {value
              .data!.pages.flatMap((p) => p.entries ?? [])
              .map((e) => (
                <li key={e.id} data-testid="redis-row" className="rounded-md border">
                  <div className="flex items-center border-b bg-panel px-2 py-0.5 font-mono">
                    <span className="mr-auto">{e.id}</span>
                    {canWrite && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('redis.removeNamed', { name: e.id })}
                        onClick={() =>
                          start(t('redis.removeEntry'), {
                            kind: 'streamDelete',
                            key: keyName,
                            ids: [e.id],
                          })
                        }
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 p-2 font-mono">
                    {e.fields.map(([f, v], i) => (
                      <div key={i} className="contents">
                        <dt className="text-muted-foreground">{show(f)}</dt>
                        <dd className="break-all">{show(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
          </ol>
        )}
        {value.hasNextPage && (
          <Button
            variant="link"
            size="sm"
            disabled={value.isFetchingNextPage}
            onClick={() => void value.fetchNextPage()}
          >
            {t('redis.loadMore')}
          </Button>
        )}
      </div>
      {form && (
        <EntryDialog
          title={form.title}
          fields={form.fields}
          onClose={() => setForm(undefined)}
          onSubmit={(v) =>
            change.start(form.title, { database, change: form.change(v) }, () => {
              setForm(undefined);
              refresh();
              form.onDone?.(v);
            })
          }
        />
      )}
      {change.dialog}
    </section>
  );
}

function TextValue({
  value,
  truncated,
  readOnly,
  onSave,
}: {
  value: RedisText | undefined;
  truncated?: boolean;
  readOnly: boolean;
  onSave(v: string): void;
}) {
  const { t } = useTranslation();
  const original = show(value);
  const pretty = isBinary(value) || truncated ? undefined : prettyJson(original);
  const [format, setFormat] = useState(pretty !== undefined);
  const [text, setText] = useState(pretty ?? original);
  const locked = readOnly || truncated || isBinary(value);
  const start = format ? pretty : original;
  return (
    <div className="flex h-full flex-col gap-2 p-3">
      {(truncated || isBinary(value)) && (
        <p className="text-xs text-muted-foreground">
          {t(truncated ? 'redis.truncated' : 'redis.binary')}
        </p>
      )}
      <Textarea
        aria-label={t('redis.value')}
        className="min-h-40 flex-1 resize-none"
        spellCheck={false}
        readOnly={locked}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex items-center gap-3">
        {pretty !== undefined && (
          <Checkbox
            label={t('redis.formatJson')}
            checked={format}
            onChange={(e) => {
              setFormat(e.target.checked);
              setText(
                e.target.checked ? (prettyJson(text) ?? text) : text === pretty ? original : text,
              );
            }}
          />
        )}
        {!locked && (
          <Button
            size="sm"
            className="ml-auto"
            disabled={text === start}
            // Formatting is for reading: the value is stored as compactly as it was.
            onClick={() => {
              let out = text;
              if (format && !original.includes('\n')) {
                try {
                  out = JSON.stringify(JSON.parse(text));
                } catch {
                  // No longer JSON: store exactly what was typed.
                }
              }
              onSave(out);
            }}
          >
            {t('nosql.preview')}
          </Button>
        )}
      </div>
    </div>
  );
}
