import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NetworkPolicy } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { ErrorBox } from '@/components/ErrorBox';
import { toast } from '@/lib/toast';
import { api } from '@/lib/api';
import { AiSection } from './AiSettings';
import { SmtpSection } from './SmtpSettings';

const POLICY_KEY = ['admin', 'network-policy'];

const lines = (v: string) =>
  v
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Admin settings: network policy for hosts the server may connect to. */
export function SettingsTab() {
  const { t } = useTranslation();
  const policy = useQuery({
    queryKey: POLICY_KEY,
    queryFn: () => api<NetworkPolicy>('GET', '/admin/network-policy'),
  });
  return (
    <div className="max-w-3xl space-y-4 p-6">
      <div>
        <h1 className="text-base font-semibold">{t('settings.networkTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('settings.networkBody')}</p>
      </div>
      <ErrorBox error={policy.error} />
      {policy.data && <PolicyEditor initial={policy.data} />}
      <AiSection />
      <SmtpSection />
    </div>
  );
}

function PolicyEditor({ initial }: { initial: NetworkPolicy }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [allow, setAllow] = useState(initial.allow.join('\n'));
  const [block, setBlock] = useState(initial.block.join('\n'));
  const save = useMutation({
    mutationFn: (p: NetworkPolicy) => api<NetworkPolicy>('PUT', '/admin/network-policy', p),
    onSuccess: (p) => {
      qc.setQueryData(POLICY_KEY, p);
      toast.success(t('settings.saved'));
    },
  });

  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">{t('settings.block')}</span>
          <Textarea
            rows={10}
            value={block}
            onChange={(e) => setBlock(e.target.value)}
            aria-label={t('settings.block')}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">{t('settings.allow')}</span>
          <Textarea
            rows={10}
            value={allow}
            onChange={(e) => setAllow(e.target.value)}
            aria-label={t('settings.allow')}
            placeholder={t('settings.allowPlaceholder')}
          />
        </label>
      </div>
      <ErrorBox error={save.error} />
      <Button
        onClick={() => save.mutate({ allow: lines(allow), block: lines(block) })}
        disabled={save.isPending}
      >
        {t('common.save')}
      </Button>
    </>
  );
}
