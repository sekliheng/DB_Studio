import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import type { CellValue, DataSyncResult, StoredFile } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { downloadFile } from '@/features/jobs/api';
import { cn } from '@/lib/utils';

const show = (v: CellValue) =>
  v === null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const keyText = (k: Record<string, CellValue>) =>
  Object.entries(k)
    .map(([c, v]) => `${c}=${show(v)}`)
    .join(', ');

/** Per-table counts of a data comparison, and the differing rows of the chosen table. */
export function DataSyncResults({ result, file }: { result: DataSyncResult; file?: StoredFile }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(result.tables.find((x) => !x.skipped)?.name);
  const table = result.tables.find((x) => x.name === current);
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_1fr] gap-2">
      <div className="max-h-56 overflow-auto rounded-md border">
        <table className="w-full text-xs" aria-label={t('sync.dataResults')}>
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              <th className="px-2 py-1 font-normal">{t('jobs.table')}</th>
              <th className="px-2 py-1 text-right font-normal">{t('sync.ops.insert')}</th>
              <th className="px-2 py-1 text-right font-normal">{t('sync.ops.update')}</th>
              <th className="px-2 py-1 text-right font-normal">{t('sync.ops.delete')}</th>
              <th className="px-2 py-1 text-right font-normal">{t('sync.identical')}</th>
            </tr>
          </thead>
          <tbody>
            {result.tables.map((r) => (
              <tr
                key={r.name}
                data-testid="data-sync-row"
                className={cn(
                  'cursor-default border-t hover:bg-accent',
                  current === r.name && 'bg-accent',
                )}
                onClick={() => setCurrent(r.name)}
              >
                <td className="px-2 py-1 font-mono">{r.name}</td>
                {r.skipped ? (
                  <td colSpan={4} className="px-2 py-1 text-amber-700 dark:text-amber-400">
                    {r.skipped}
                  </td>
                ) : (
                  <>
                    <td className="px-2 py-1 text-right tabular-nums">{r.inserts}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.updates}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.deletes}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.identical}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex min-h-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold">
            {table ? t('sync.rowDiffs', { table: table.name }) : t('sync.pickTable')}
          </h4>
          {file && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => downloadFile(file)}
            >
              <Download /> {t('sync.downloadScript')}
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          {table && !table.samples.length && (
            <p className="p-2 text-xs text-muted-foreground">{t('sync.noRowDiffs')}</p>
          )}
          <ul className="divide-y text-xs" aria-label={t('sync.rowDiffList')}>
            {table?.samples.map((s, i) => (
              <li key={i} className="px-2 py-1 font-mono" data-testid="row-diff">
                <span
                  className={cn(
                    'mr-2 rounded px-1 font-sans text-[10px] font-semibold uppercase',
                    s.op === 'insert' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
                    s.op === 'update' && 'bg-primary/15 text-primary',
                    s.op === 'delete' && 'bg-destructive/15 text-destructive',
                  )}
                >
                  {t(`sync.ops.${s.op}`)}
                </span>
                {keyText(s.key)}
                {s.changes &&
                  Object.entries(s.changes).map(([c, [a, b]]) => (
                    <div key={c} className="pl-6 text-muted-foreground">
                      {c}: <span className="text-destructive line-through">{show(b)}</span> →{' '}
                      <span className="text-emerald-700 dark:text-emerald-400">{show(a)}</span>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
          {table && table.samples.length < table.inserts + table.updates + table.deletes && (
            <p className="p-2 text-[11px] text-muted-foreground">
              {t('sync.samplesCapped', { n: table.samples.length })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
