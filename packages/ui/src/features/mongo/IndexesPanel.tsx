import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatMongo } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useCanWrite, useChange } from '@/features/nosql/useChange';
import { formatBytes } from '@/lib/format';
import type { MongoTabState } from './actions';
import { useIndexes } from './api';
import { parsePart } from './text';

export function IndexesPanel({ state }: { state: MongoTabState }) {
  const { t } = useTranslation();
  const { connectionId, database, collection } = state;
  const ref = { database, collection };
  const canWrite = useCanWrite(connectionId);
  const indexes = useIndexes(connectionId, ref);
  const change = useChange(connectionId, 'mongo');
  const [creating, setCreating] = useState(false);
  const refresh = () => void indexes.refetch();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b px-3 py-1">
        {canWrite && (
          <Button size="sm" variant="ghost" onClick={() => setCreating(true)}>
            <Plus /> {t('mongo.newIndex')}
          </Button>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={refresh}>
          <RefreshCw /> {t('common.refresh')}
        </Button>
      </div>
      <ErrorBox error={indexes.error} className="m-3" />
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-xs" aria-label={t('mongo.indexes')}>
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              {(['name', 'keys', 'properties', 'size', 'uses'] as const).map((c) => (
                <th key={c} className="px-3 py-1.5 font-normal">
                  {t(`mongo.index.${c}`)}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {indexes.data?.map((i) => (
              <tr key={i.name} data-testid="index-row" className="border-t hover:bg-accent/50">
                <td className="px-3 py-1">{i.name}</td>
                <td className="px-3 py-1 font-mono">{formatMongo(i.keys, 0)}</td>
                <td className="px-3 py-1">
                  {[
                    i.unique && t('mongo.index.unique'),
                    i.sparse && t('mongo.index.sparse'),
                    i.expireAfterSeconds != null &&
                      t('mongo.index.ttl', { seconds: i.expireAfterSeconds }),
                    i.partialFilterExpression &&
                      t('mongo.index.partial', {
                        filter: formatMongo(i.partialFilterExpression, 0),
                      }),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </td>
                <td className="px-3 py-1 tabular-nums">{formatBytes(i.sizeBytes)}</td>
                <td className="px-3 py-1 tabular-nums">{i.accesses?.toLocaleString()}</td>
                <td className="px-3 py-1 text-right">
                  {canWrite && i.name !== '_id_' && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('mongo.dropIndex', { name: i.name })}
                      onClick={() =>
                        change.tryStart(
                          t('mongo.dropIndex', { name: i.name }),
                          { change: { ...ref, kind: 'dropIndex', name: i.name } },
                          refresh,
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && (
        <IndexDialog
          onClose={() => setCreating(false)}
          onSubmit={(keys, options) =>
            change.start(
              t('mongo.newIndex'),
              { change: { ...ref, kind: 'createIndex', keys, options } },
              () => {
                setCreating(false);
                refresh();
              },
            )
          }
        />
      )}
      {change.dialog}
    </div>
  );
}

const DIRECTIONS = ['1', '-1', 'text', '2dsphere', 'hashed'];

interface IndexOptions {
  name?: string;
  unique?: boolean;
  sparse?: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Record<string, unknown>;
}

function IndexDialog({
  onSubmit,
  onClose,
}: {
  onSubmit(keys: Record<string, unknown>, options: IndexOptions): Promise<void>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [fields, setFields] = useState([{ name: '', dir: '1' }]);
  const [name, setName] = useState('');
  const [unique, setUnique] = useState(false);
  const [sparse, setSparse] = useState(false);
  const [ttl, setTtl] = useState('');
  const [partial, setPartial] = useState('');
  const [error, setError] = useState<unknown>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    try {
      const keys = Object.fromEntries(
        fields
          .filter((f) => f.name.trim())
          .map((f) => [f.name.trim(), /^-?1$/.test(f.dir) ? Number(f.dir) : f.dir]),
      );
      await onSubmit(keys, {
        name: name.trim() || undefined,
        unique: unique || undefined,
        sparse: sparse || undefined,
        expireAfterSeconds: ttl ? Number(ttl) : undefined,
        partialFilterExpression: parsePart(partial),
      });
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('mongo.newIndex')}>
        <form onSubmit={(e) => void submit(e)}>
          <DialogBody className="space-y-3">
            <Field label={t('mongo.index.keys')}>
              <div className="space-y-1.5">
                {fields.map((f, i) => (
                  <div key={i} className="flex gap-2">
                    <Input
                      aria-label={t('mongo.index.field', { number: i + 1 })}
                      value={f.name}
                      onChange={(e) =>
                        setFields(
                          fields.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)),
                        )
                      }
                    />
                    <Select
                      aria-label={t('mongo.index.direction', { number: i + 1 })}
                      className="w-32"
                      value={f.dir}
                      onChange={(e) =>
                        setFields(
                          fields.map((x, n) => (n === i ? { ...x, dir: e.target.value } : x)),
                        )
                      }
                    >
                      {DIRECTIONS.map((d) => (
                        <option key={d} value={d}>
                          {t(`mongo.index.dir.${d}`)}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setFields([...fields, { name: '', dir: '1' }])}
                >
                  <Plus /> {t('mongo.index.addField')}
                </Button>
              </div>
            </Field>
            <Field label={t('mongo.index.name')} htmlFor="mi-name">
              <Input id="mi-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('mongo.index.properties')}>
              <div className="flex gap-4 pt-1.5">
                <Checkbox
                  label={t('mongo.index.unique')}
                  checked={unique}
                  onChange={(e) => setUnique(e.target.checked)}
                />
                <Checkbox
                  label={t('mongo.index.sparse')}
                  checked={sparse}
                  onChange={(e) => setSparse(e.target.checked)}
                />
              </div>
            </Field>
            <Field
              label={t('mongo.index.ttlLabel')}
              htmlFor="mi-ttl"
              hint={t('mongo.index.ttlHint')}
            >
              <Input
                id="mi-ttl"
                type="number"
                min={0}
                className="w-32"
                value={ttl}
                onChange={(e) => setTtl(e.target.value)}
              />
            </Field>
            <Field label={t('mongo.index.partialLabel')} htmlFor="mi-partial">
              <Input
                id="mi-partial"
                className="font-mono text-xs"
                placeholder="{ status: 'active' }"
                value={partial}
                onChange={(e) => setPartial(e.target.value)}
              />
            </Field>
            <ErrorBox error={error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!fields.some((f) => f.name.trim())}>
              {t('nosql.preview')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
