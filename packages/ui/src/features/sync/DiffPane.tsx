import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SchemaDiffItem } from '@dbstudio/shared';
import { formatSQL, type Dialect } from '@dbstudio/sql-tools';
import { ErrorBox } from '@/components/ErrorBox';
import type { EndpointInit } from '@/features/jobs/store';
import { objectDdl } from './api';

const DiffViewer = lazy(() =>
  import('@/components/DiffViewer').then((m) => ({ default: m.DiffViewer })),
);

/**
 * One-line DDL (SQLite keeps statements as typed) is laid out by the formatter so the diff can
 * point at the changed clause; multi-line DDL from the engine is shown as the engine wrote it.
 */
const tidy = (ddl: string, dialect?: Dialect) =>
  ddl && !ddl.trim().includes('\n') ? formatSQL(ddl, dialect) : ddl;

/** Source and target DDL of one compared object, side by side. */
export function DiffPane({
  item,
  source,
  target,
  dialect,
}: {
  item: SchemaDiffItem;
  source: EndpointInit;
  target: EndpointInit;
  dialect?: Dialect;
}) {
  const { t } = useTranslation();
  const ddl = (side: 'source' | 'target') => ({
    queryKey: ['object-ddl', side, side === 'source' ? source : target, item.type, item.name],
    queryFn: () =>
      objectDdl({
        endpoint: (side === 'source' ? source : target) as Required<
          Pick<EndpointInit, 'connectionId'>
        > &
          EndpointInit,
        type: item.type,
        name: item.name,
      }),
    retry: false,
    staleTime: 60_000,
  });
  const src = useQuery({
    ...ddl('source'),
    enabled: item.status !== 'targetOnly' && item.sourceDdl === undefined,
  });
  const dst = useQuery({
    ...ddl('target'),
    enabled: item.status !== 'sourceOnly' && item.targetDdl === undefined,
  });
  const loading = src.isLoading || dst.isLoading;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ErrorBox error={src.error ?? dst.error} />
      {loading ? (
        <p className="p-3 text-xs text-muted-foreground">{t('common.loading')}</p>
      ) : (
        <Suspense fallback={null}>
          <DiffViewer
            original={tidy(item.sourceDdl ?? src.data ?? '', dialect)}
            modified={tidy(item.targetDdl ?? dst.data ?? '', dialect)}
            dialect={dialect}
            originalLabel={`${t('jobs.source')}: ${item.name}`}
            modifiedLabel={`${t('jobs.target')}: ${item.name}`}
          />
        </Suspense>
      )}
    </div>
  );
}
