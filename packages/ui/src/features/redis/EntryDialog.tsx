import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';

export interface EntryField {
  name: string;
  label: string;
  value?: string;
  multiline?: boolean;
  optional?: boolean;
  type?: 'number';
  options?: { value: string; label: string }[];
  hint?: string;
}

/** A small form for one entry of a key; the caller turns it into a change with a preview. */
export function EntryDialog({
  title,
  fields,
  onSubmit,
  onClose,
  onValues,
}: {
  title: string;
  fields: EntryField[] | ((values: Record<string, string>) => EntryField[]);
  onSubmit(values: Record<string, string>): Promise<void>;
  onClose(): void;
  onValues?(values: Record<string, string>): void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const list = typeof fields === 'function' ? fields(typed) : fields;
  const values = Object.fromEntries(list.map((f) => [f.name, typed[f.name] ?? f.value ?? '']));
  const [error, setError] = useState<unknown>();
  const set = (name: string, v: string) => {
    const next = { ...typed, [name]: v };
    setTyped(next);
    onValues?.(next);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    try {
      await onSubmit(values);
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-2xl">
        <form onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-col">
          <DialogBody className="space-y-3">
            {list.map((f, i) => {
              const props = {
                id: `entry-${f.name}`,
                value: values[f.name]!,
                autoFocus: i === 0,
                onChange: (
                  e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
                ) => set(f.name, e.target.value),
              };
              return (
                <Field key={f.name} label={f.label} htmlFor={props.id} hint={f.hint}>
                  {f.options ? (
                    <Select {...props}>
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  ) : f.multiline ? (
                    <Textarea {...props} rows={12} spellCheck={false} />
                  ) : (
                    <Input {...props} inputMode={f.type && 'numeric'} required={!f.optional} />
                  )}
                </Field>
              );
            })}
            <ErrorBox error={error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('nosql.preview')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
