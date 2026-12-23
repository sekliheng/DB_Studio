import { useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  hasRole,
  type MongoChange,
  type NosqlChangeResult,
  type RedisChange,
} from '@dbstudio/shared';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { useMe } from '@/features/auth/hooks';
import { useConnection } from '@/features/connections/api';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';

type Body = { change: MongoChange } | { change: RedisChange; database: string };

export function useCanWrite(connectionId: string): boolean {
  const { data: me } = useMe();
  const conn = useConnection(connectionId);
  return Boolean(me && hasRole(me.role, 'developer') && conn && !conn.readOnly);
}

/**
 * Changes to documents and keys: the server builds the commands, the preview dialog shows them,
 * and they run once confirmed.
 */
export function useChange(connectionId: string, engine: 'mongo' | 'redis') {
  const { t } = useTranslation();
  const conn = useConnection(connectionId);
  const [open, setOpen] = useState<{
    title: string;
    body: Body;
    preview: NosqlChangeResult;
    onDone(r: NosqlChangeResult): void;
  }>();
  const post = (body: object) =>
    api<NosqlChangeResult>('POST', `/connections/${connectionId}/${engine}/change`, body);
  const run = useMutation({
    mutationFn: (body: Body) => post({ ...body, execute: true, confirm: true }),
  });

  /** Show the preview. Rejects when the change itself is invalid, so forms can show why. */
  const start = async (
    title: string,
    body: Body,
    onDone: (r: NosqlChangeResult) => void,
  ): Promise<void> => {
    run.reset();
    const preview = await post(body);
    setOpen({ title, body, preview, onDone });
  };
  /** Like `start`, with errors as a notification (for buttons without a form). */
  const tryStart = (...args: Parameters<typeof start>) =>
    void start(...args).catch((e: Error) => toast.error(e.message));

  const dialog: ReactNode = open && (
    <SqlPreviewDialog
      title={open.title}
      statements={open.preview.statements}
      plain={engine === 'redis'}
      warnings={conn?.isProduction ? [t('nosql.production')] : undefined}
      confirmLabel={t('nosql.execute')}
      destructive={open.preview.destructive}
      production={conn?.isProduction}
      pending={run.isPending}
      error={run.error}
      onClose={() => setOpen(undefined)}
      onConfirm={() =>
        run.mutate(open.body, {
          onSuccess: (r) => {
            setOpen(undefined);
            open.onDone(r);
          },
        })
      }
    />
  );
  return { start, tryStart, dialog };
}
