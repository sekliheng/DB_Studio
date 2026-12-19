import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AI_PROVIDERS, DEFAULT_AI_MODEL, type AiProvider, type AiSettings } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAiSettings, useSaveAiSettings } from '@/features/ai/api';
import { toast } from '@/lib/toast';

/** Admin settings: which AI model the optional SQL assistant uses. */
export function AiSection() {
  const { t } = useTranslation();
  const ai = useAiSettings();
  return (
    <section className="space-y-3 border-t pt-4" aria-labelledby="ai-title">
      <div>
        <h2 id="ai-title" className="text-base font-semibold">
          {t('settings.ai.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('settings.ai.body')}</p>
      </div>
      <ErrorBox error={ai.error} />
      {ai.data !== undefined && <AiForm key={ai.data ? 'set' : 'unset'} initial={ai.data} />}
    </section>
  );
}

function AiForm({ initial }: { initial: AiSettings | null }) {
  const { t } = useTranslation();
  const [v, setV] = useState({
    provider: initial?.provider ?? ('anthropic' as AiProvider),
    model: initial?.model ?? DEFAULT_AI_MODEL.anthropic,
    baseUrl: initial?.baseUrl ?? '',
  });
  // Undefined keeps the saved key, which the server never sends back.
  const [apiKey, setApiKey] = useState<string>();
  const save = useSaveAiSettings();
  const sameTarget = initial?.provider === v.provider && initial.baseUrl === v.baseUrl;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          // A key saved for another address is not sent there.
          { ...v, apiKey: apiKey ?? (sameTarget ? undefined : '') },
          {
            onSuccess: () => {
              setApiKey(undefined);
              toast.success(t('settings.saved'));
            },
          },
        );
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('settings.ai.provider')} htmlFor="ai-provider">
          <Select
            id="ai-provider"
            value={v.provider}
            onChange={(e) => {
              const provider = e.target.value as AiProvider;
              setV({ provider, model: DEFAULT_AI_MODEL[provider], baseUrl: '' });
            }}
          >
            {AI_PROVIDERS.map((x) => (
              <option key={x} value={x}>
                {t(`settings.ai.providers.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('settings.ai.model')} htmlFor="ai-model">
          <Input
            id="ai-model"
            value={v.model}
            onChange={(e) => setV({ ...v, model: e.target.value })}
          />
        </Field>
        <Field label={t('settings.ai.baseUrl')} htmlFor="ai-url">
          <Input
            id="ai-url"
            placeholder={
              v.provider === 'anthropic'
                ? t('settings.ai.baseUrlDefault')
                : 'http://localhost:11434/v1'
            }
            value={v.baseUrl}
            onChange={(e) => setV({ ...v, baseUrl: e.target.value.trim() })}
          />
        </Field>
        <Field label={t('settings.ai.key')} htmlFor="ai-key">
          <Input
            id="ai-key"
            type="password"
            autoComplete="off"
            placeholder={initial?.hasKey && sameTarget ? t('settings.smtp.keep') : ''}
            value={apiKey ?? ''}
            onChange={(e) => setApiKey(e.target.value || undefined)}
          />
        </Field>
      </div>
      <ErrorBox error={save.error} />
      <div className="flex items-center gap-2">
        <Button
          type="submit"
          disabled={save.isPending || !v.model || (v.provider === 'openai' && !v.baseUrl)}
        >
          {t('common.save')}
        </Button>
        {initial && (
          <Button type="button" variant="ghost" onClick={() => save.mutate(null)}>
            {t('settings.ai.remove')}
          </Button>
        )}
      </div>
    </form>
  );
}
