import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScanSearch } from 'lucide-react';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import type { MongoTabState } from './actions';
import { analyze } from './api';

/** Which fields the documents have, how often, and with which types (from a random sample). */
export function SchemaPanel({ state }: { state: MongoTabState }) {
  const { t } = useTranslation();
  const { connectionId, database, collection } = state;
  const [sample, setSample] = useState(1000);
  const run = useMutation({
    mutationFn: () => analyze(connectionId, { database, collection }, sample),
  });
  const r = run.data;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('mongo.sample')}
          <Select
            className="h-7 w-24 text-xs"
            value={sample}
            onChange={(e) => setSample(Number(e.target.value))}
          >
            {[100, 1000, 5000, 10000].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </Select>
        </label>
        <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          <ScanSearch /> {t('mongo.analyze')}
        </Button>
        {r && (
          <span className="text-xs text-muted-foreground">
            {t('mongo.analyzed', { count: r.sampled, fields: r.fields.length })}
          </span>
        )}
      </div>
      <ErrorBox error={run.error} className="m-3" />
      <div className="min-h-0 flex-1 overflow-auto">
        {!r ? (
          <p className="p-4 text-sm text-muted-foreground">
            {run.isPending ? t('common.loading') : t('mongo.schemaHint')}
          </p>
        ) : (
          <table className="w-full text-xs" aria-label={t('mongo.schema')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-normal">{t('mongo.field')}</th>
                <th className="w-48 px-3 py-1.5 font-normal">{t('mongo.presence')}</th>
                <th className="px-3 py-1.5 font-normal">{t('mongo.types')}</th>
                <th className="px-3 py-1.5 font-normal">{t('mongo.examples')}</th>
              </tr>
            </thead>
            <tbody>
              {r.fields.map((f) => {
                const share = f.count / r.sampled;
                const total = f.types.reduce((n, x) => n + x.count, 0);
                return (
                  <tr key={f.path} data-testid="schema-field" className="border-t">
                    <td className="px-3 py-1 font-mono">{f.path}</td>
                    <td className="px-3 py-1">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
                          <div className="h-full bg-primary" style={{ width: `${share * 100}%` }} />
                        </div>
                        <span className="w-10 text-right tabular-nums">
                          {Math.round(share * 100)}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-1">
                      {f.types
                        .map((x) =>
                          f.types.length === 1
                            ? x.type
                            : `${x.type} ${Math.round((x.count / total) * 100)}%`,
                        )
                        .join(', ')}
                    </td>
                    <td className="max-w-xs truncate px-3 py-1 text-muted-foreground">
                      {f.examples.join(', ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
