import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bindParameters, findParameters, type Dialect, type ParamValue } from '@dbstudio/sql-tools';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/form';

/** Prompt for :name / ? / $1 placeholder values, then run the SQL with literals bound in. */
export function ParamsDialog({
  sql,
  dialect,
  onRun,
  onClose,
}: {
  sql: string;
  dialect: Dialect;
  onRun(bound: string): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const params = findParameters(sql, dialect);
  const [values, setValues] = useState<Record<string, ParamValue>>(() =>
    Object.fromEntries(params.map((p) => [p.name, { kind: 'text', value: '' }])),
  );
  const set = (name: string, v: ParamValue) => setValues((s) => ({ ...s, [name]: v }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('query.params.title')}
        description={t('query.params.description')}
        className="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRun(bindParameters(sql, values, dialect));
          }}
        >
          <DialogBody className="space-y-2">
            {params.map((p, i) => {
              const v = values[p.name]!;
              return (
                <div key={p.name} className="grid grid-cols-[8rem_1fr_7rem] items-center gap-2">
                  <label htmlFor={`param-${p.name}`} className="truncate font-mono text-xs">
                    {/^\d+$/.test(p.name) ? `? #${p.name}` : `:${p.name}`}
                  </label>
                  <Input
                    id={`param-${p.name}`}
                    autoFocus={i === 0}
                    disabled={v.kind === 'null'}
                    value={v.kind === 'null' ? '' : v.value}
                    onChange={(e) =>
                      set(p.name, {
                        kind: v.kind === 'raw' ? 'raw' : 'text',
                        value: e.target.value,
                      })
                    }
                  />
                  <Select
                    aria-label={t('query.params.kind')}
                    value={v.kind}
                    onChange={(e) => {
                      const kind = e.target.value as ParamValue['kind'];
                      set(
                        p.name,
                        kind === 'null'
                          ? { kind }
                          : { kind, value: v.kind === 'null' ? '' : v.value },
                      );
                    }}
                  >
                    <option value="text">{t('query.params.text')}</option>
                    <option value="raw">{t('query.params.raw')}</option>
                    <option value="null">NULL</option>
                  </Select>
                </div>
              );
            })}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('query.run')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
