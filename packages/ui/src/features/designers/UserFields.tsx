import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { UserDef } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { formInput } from './Shell';

const parse = (text: string) =>
  text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** Comma-separated names. Keeps the text as typed, so a trailing comma is not lost. */
export function ListInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange(v: string[]): void;
}) {
  const [text, setText] = useState<string>();
  const same = text !== undefined && parse(text).join('\0') === value.join('\0');
  return (
    <input
      className={`${formInput} font-mono`}
      aria-label={label}
      value={same ? text : value.join(', ')}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}

type Mapping = NonNullable<UserDef['databaseUsers']>;

/** SQL Server: the databases a login can open, and its roles in each. */
export function DatabaseUsers({ value, onChange }: { value: Mapping; onChange(v: Mapping): void }) {
  const { t } = useTranslation();
  const [database, setDatabase] = useState('');
  const name = database.trim();
  const add = () => {
    onChange([...value, { database: name, roles: [] }]);
    setDatabase('');
  };
  return (
    <section className="space-y-2 pt-2 text-sm">
      <h3 className="font-medium">{t('designer.user.databaseUsers')}</h3>
      <p className="text-xs text-muted-foreground">{t('designer.user.databaseUsersHint')}</p>
      {value.map((m) => (
        <div
          key={m.database}
          className="grid grid-cols-[10rem_1fr_auto] items-center gap-2"
          data-testid="database-user"
        >
          <span className="truncate font-mono text-xs">{m.database}</span>
          <ListInput
            label={t('designer.user.rolesIn', { database: m.database })}
            value={m.roles}
            onChange={(roles) =>
              onChange(value.map((x) => (x.database === m.database ? { ...x, roles } : x)))
            }
          />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('designer.user.removeDatabase', { database: m.database })}
            onClick={() => onChange(value.filter((x) => x.database !== m.database))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <div className="flex gap-2">
        <input
          className={formInput}
          aria-label={t('designer.user.addDatabase')}
          placeholder={t('designer.priv.database')}
          value={database}
          onChange={(e) => setDatabase(e.target.value)}
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={!name || value.some((m) => m.database === name)}
          onClick={add}
        >
          <Plus /> {t('designer.user.addDatabase')}
        </Button>
      </div>
    </section>
  );
}
