import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/form';
import type { SecretState } from './form';

/** Password / key input that never shows stored values: "Saved" placeholder, type to replace, Clear. */
export function SecretInput({
  id,
  state,
  onChange,
  multiline,
  allowFile,
  disabled,
}: {
  id: string;
  state: SecretState;
  onChange(next: SecretState): void;
  multiline?: boolean;
  allowFile?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const placeholder = state.saved && !state.cleared ? t('connection.secretSaved') : '';
  const set = (value: string) => onChange({ ...state, value, cleared: false });
  return (
    <div className="space-y-1">
      {multiline ? (
        <Textarea
          id={id}
          value={state.value}
          placeholder={placeholder || '-----BEGIN …'}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
          rows={4}
        />
      ) : (
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          value={state.value}
          placeholder={placeholder}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
        />
      )}
      <div className="flex gap-3 text-[11px]">
        {allowFile && (
          <>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-primary hover:underline"
              onClick={() => fileRef.current?.click()}
              disabled={disabled}
            >
              <FileUp className="size-3" /> {t('connection.loadFile')}
            </button>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) set(await f.text());
                e.target.value = '';
              }}
            />
          </>
        )}
        {(state.saved || state.value) && !state.cleared && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground hover:underline"
            onClick={() => onChange({ value: '', saved: state.saved, cleared: true })}
            disabled={disabled}
          >
            {t('connection.clearSecret')}
          </button>
        )}
        {state.cleared && (
          <span className="text-muted-foreground">{t('connection.secretWillBeCleared')}</span>
        )}
      </div>
    </div>
  );
}
