import { useTranslation } from 'react-i18next';
import { ExternalLink, Plus } from 'lucide-react';
import type { Engine } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Field, formInput } from '../Shell';
import { isMysqlFamily, isSqlite, type TableDraft } from './model';

type Props = { draft: TableDraft; onChange(d: TableDraft): void; engine: Engine | undefined };

export function OptionsTab({ draft, onChange, engine }: Props) {
  const { t } = useTranslation();
  const opt = (k: string) => draft.options[k] ?? '';
  const set = (k: string, v: string) => {
    const options = { ...draft.options };
    if (v) options[k] = v;
    else delete options[k];
    onChange({ ...draft, options });
  };
  const text = (k: string, placeholder?: string) => (
    <input
      className={formInput}
      aria-label={t(`designer.options.${k}`)}
      value={opt(k)}
      placeholder={placeholder}
      onChange={(e) => set(k, e.target.value)}
    />
  );
  return (
    <div className="max-w-2xl space-y-2 p-4">
      {isMysqlFamily(engine) ? (
        <>
          <Field label={t('designer.options.engine')}>
            <select
              className={formInput}
              aria-label={t('designer.options.engine')}
              value={opt('engine')}
              onChange={(e) => set('engine', e.target.value)}
            >
              {[
                '',
                'InnoDB',
                'MyISAM',
                'MEMORY',
                'ARCHIVE',
                'CSV',
                ...(engine === 'mariadb' ? ['Aria'] : []),
              ].map((v) => (
                <option key={v} value={v}>
                  {v || t('designer.options.default')}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('designer.options.charset')}>{text('charset', 'utf8mb4')}</Field>
          <Field label={t('designer.options.collation')}>
            {text('collation', 'utf8mb4_unicode_ci')}
          </Field>
          <Field label={t('designer.options.rowFormat')}>
            <select
              className={formInput}
              aria-label={t('designer.options.rowFormat')}
              value={opt('rowFormat').toUpperCase()}
              onChange={(e) => set('rowFormat', e.target.value)}
            >
              {['', 'DYNAMIC', 'COMPACT', 'REDUNDANT', 'COMPRESSED', 'FIXED'].map((v) => (
                <option key={v} value={v}>
                  {v || t('designer.options.default')}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('designer.options.autoIncrement')}>{text('autoIncrement')}</Field>
        </>
      ) : isSqlite(engine) ? (
        <>
          {(['strict', 'withoutRowid'] as const).map((k) => (
            <Field key={k} label={t(`designer.options.${k}`)} hint={t(`designer.options.${k}Hint`)}>
              <input
                type="checkbox"
                aria-label={t(`designer.options.${k}`)}
                checked={opt(k) === 'true'}
                onChange={(e) => set(k, e.target.checked ? 'true' : '')}
              />
            </Field>
          ))}
        </>
      ) : (
        <>
          <Field label={t('designer.options.unlogged')}>
            <input
              type="checkbox"
              aria-label={t('designer.options.unlogged')}
              checked={opt('unlogged') === 'true'}
              onChange={(e) => set('unlogged', e.target.checked ? 'true' : '')}
            />
          </Field>
          <Field label={t('designer.options.tablespace')}>{text('tablespace')}</Field>
        </>
      )}
      {draft.options.partitionBy && (
        <Field label={t('designer.options.partitionBy')} hint={t('designer.options.partitionHint')}>
          <code className="text-xs">{draft.options.partitionBy}</code>
        </Field>
      )}
    </div>
  );
}

export function CommentTab({ draft, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="h-full p-4">
      <textarea
        aria-label={t('designer.tabs.comment')}
        className="h-48 w-full max-w-2xl rounded-md border bg-background p-2 text-sm outline-none focus:border-ring"
        value={draft.comment ?? ''}
        onChange={(e) => onChange({ ...draft, comment: e.target.value || undefined })}
      />
    </div>
  );
}

/** Table triggers are edited in the trigger designer; this tab lists them and links there. */
export function TriggersTab({
  draft,
  exists,
  onOpen,
  onNew,
}: {
  draft: TableDraft;
  exists: boolean;
  onOpen(name: string): void;
  onNew(): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 p-3">
      <Button size="sm" variant="ghost" disabled={!exists} onClick={onNew}>
        <Plus /> {t('designer.newTrigger')}
      </Button>
      {!exists && <p className="text-xs text-muted-foreground">{t('designer.saveTableFirst')}</p>}
      <table className="w-full max-w-2xl text-xs">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-1 font-medium">{t('designer.trigger.name')}</th>
            <th className="font-medium">{t('designer.trigger.timing')}</th>
            <th className="font-medium">{t('designer.trigger.events')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {draft.triggers.map((tr) => (
            <tr key={tr.name} className="border-b">
              <td className="py-1 font-mono">{tr.name}</td>
              <td>{tr.timing}</td>
              <td>{tr.events.join(', ')}</td>
              <td className="text-right">
                <Button size="sm" variant="ghost" onClick={() => onOpen(tr.name)}>
                  <ExternalLink /> {t('designer.design')}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!draft.triggers.length && (
        <p className="text-xs text-muted-foreground">{t('designer.noRows')}</p>
      )}
    </div>
  );
}
