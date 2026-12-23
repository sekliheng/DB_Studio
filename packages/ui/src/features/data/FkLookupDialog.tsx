import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import type { CellValue, FilterNode, ForeignKeyDef, TableTarget } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Grid, type GridSelection } from '@/components/grid/Grid';
import { ErrorBox } from '@/components/ErrorBox';
import { useTableStructure } from '@/features/connections/api';
import { useDataPage } from './api';

interface Props {
  connectionId: string;
  /** Location of the table that owns the foreign key. */
  table: TableTarget;
  fk: ForeignKeyDef;
  onPick(value: CellValue): void;
  onClose(): void;
}

const LOOKUP_ROWS = 200;

/** Pick a value from the referenced table, with a search across its columns. */
export function FkLookupDialog(p: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const [sel, setSel] = useState<GridSelection | null>(null);
  const target: TableTarget = {
    database: p.table.database,
    schema: p.fk.refSchema ?? p.table.schema,
    name: p.fk.refTable,
  };
  const structure = useTableStructure(p.connectionId, target);
  const filter: FilterNode | undefined =
    term && structure.data
      ? {
          kind: 'group',
          op: 'or',
          children: structure.data.columns.map((c) => ({
            kind: 'cond' as const,
            column: c.name,
            op: 'contains' as const,
            value: term,
          })),
        }
      : undefined;
  const page = useDataPage(
    p.connectionId,
    { table: target, filter, limit: LOOKUP_ROWS, tiebreak: p.fk.refColumns },
    Boolean(structure.data),
  );
  const rows = page.data?.rows ?? [];
  const columns = page.data?.columns ?? [];
  const refIndex = columns.findIndex((c) => c.name === p.fk.refColumns[0]);
  const pick = (row: number) => {
    const v = rows[row]?.[refIndex];
    if (v !== undefined) p.onPick(v);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent
        title={t('data.lookupTitle', { table: p.fk.refTable })}
        description={t('data.lookupHint', { column: p.fk.refColumns[0] })}
        className="max-w-4xl"
      >
        <DialogBody className="space-y-2">
          <div className="relative">
            <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
            <Input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('data.lookupSearch')}
              className="pl-8"
            />
          </div>
          <ErrorBox error={structure.error ?? page.error} />
          <div className="h-[50vh] rounded-md border">
            <Grid
              aria-label={p.fk.refTable}
              columns={columns}
              rowCount={rows.length}
              getRow={(i) => rows[i]}
              selection={sel}
              onSelectionChange={setSel}
              onCellDoubleClick={(pos) => pick(pos.row)}
              onKeyDown={(e, s) => {
                if (e.key === 'Enter' && s) {
                  pick(s.focus.row);
                  return true;
                }
              }}
            />
          </div>
          {rows.length >= LOOKUP_ROWS && (
            <p className="text-xs text-muted-foreground">
              {t('data.lookupLimited', { count: LOOKUP_ROWS })}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={p.onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!sel || refIndex < 0} onClick={() => sel && pick(sel.focus.row)}>
            {t('data.lookupPick')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
