import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Pencil, Trash2 } from 'lucide-react';
import { formatMongo, type CellValue, type MongoDoc } from '@dbstudio/shared';
import { Grid, type GridSelection } from '@/components/grid/Grid';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/clipboard';
import { DocTree } from './DocTree';
import { columnsOf, DOC_MODES, type DocMode } from './text';

const cell = (v: unknown): CellValue => {
  if (v === undefined) return '';
  if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string')
    return v;
  const o = v as { $oid?: string; $date?: string };
  if (typeof o.$oid === 'string') return o.$oid;
  if (typeof o.$date === 'string') return o.$date;
  return formatMongo(v, 0);
};

/** Documents as a grid, as trees or as text. Editing buttons show when handlers are given. */
export function DocViews({
  docs,
  mode,
  first = 0,
  selection,
  onSelectionChange,
  onEdit,
  onDelete,
}: {
  docs: MongoDoc[];
  mode: DocMode;
  /** Number of the first document, for the headings. */
  first?: number;
  selection?: GridSelection | null;
  onSelectionChange?(s: GridSelection | null): void;
  onEdit?(doc: MongoDoc): void;
  onDelete?(docs: MongoDoc[]): void;
}) {
  const { t } = useTranslation();
  const columns = useMemo(() => columnsOf(docs), [docs]);
  if (!docs.length)
    return <p className="p-4 text-sm text-muted-foreground">{t('mongo.noDocuments')}</p>;
  if (mode === 'grid')
    return (
      <Grid
        aria-label={t('mongo.documents')}
        columns={columns.map((name) => ({ name, dataType: '' }))}
        pinned={columns[0] === '_id' ? 1 : 0}
        rowCount={docs.length}
        getRow={(i) => columns.map((c) => cell(docs[i]?.doc[c]))}
        selection={selection}
        onSelectionChange={onSelectionChange}
        onCellDoubleClick={(p) => docs[p.row] && onEdit?.(docs[p.row]!)}
      />
    );
  return (
    <ol className="space-y-2 p-3 text-xs" aria-label={t('mongo.documents')}>
      {docs.map((d, i) => (
        <li key={d.id ?? i} data-testid="mongo-doc" className="rounded-md border">
          <div className="flex items-center gap-1 border-b bg-panel px-2 py-0.5 text-muted-foreground">
            <span className="mr-auto tabular-nums">{first + i + 1}</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('common.copy')}
              onClick={() => void copyText(formatMongo(d.doc), t('mongo.copied'))}
            >
              <Copy />
            </Button>
            {onEdit && d.id && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('mongo.edit')}
                onClick={() => onEdit(d)}
              >
                <Pencil />
              </Button>
            )}
            {onDelete && d.id && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('mongo.delete')}
                onClick={() => onDelete([d])}
              >
                <Trash2 />
              </Button>
            )}
          </div>
          {mode === 'tree' ? (
            <div className="p-1">
              {Object.entries(d.doc).map(([k, v]) => (
                <DocTree key={k} name={k} value={v} />
              ))}
            </div>
          ) : (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all p-2 font-mono">
              {formatMongo(d.doc)}
            </pre>
          )}
        </li>
      ))}
    </ol>
  );
}

export function ModePicker({ mode, onChange }: { mode: DocMode; onChange(m: DocMode): void }) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t('mongo.viewMode')}
      className="flex rounded-md border p-0.5"
    >
      {DOC_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          className={`rounded px-2 py-0.5 text-xs ${mode === m ? 'bg-accent font-medium' : 'text-muted-foreground'}`}
          onClick={() => onChange(m)}
        >
          {t(`mongo.mode.${m}`)}
        </button>
      ))}
    </div>
  );
}
