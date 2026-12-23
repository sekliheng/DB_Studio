import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Link2, Loader2 } from 'lucide-react';
import {
  ENGINES,
  ENGINE_LABELS,
  parseConnectionUri,
  type Engine,
  type PublicConnection,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Checkbox, Field, Select, Textarea } from '@/components/ui/form';
import { desktopBridge } from '@/lib/desktop';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EngineBadge } from '@/components/EngineBadge';
import { ErrorBox } from '@/components/ErrorBox';
import { cn } from '@/lib/utils';
import { useConnections, useDrivers, useSaveConnection, useTestConnection } from './api';
import { applyUri, emptyForm, formFromConnection, formToInput, type ConnectionForm } from './form';
import { SecretInput } from './SecretInput';
import { showProductionStripes } from '@/lib/production';

const COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#64748b',
];

export function ConnectionDialog({ id, onClose }: { id?: string; onClose(): void }) {
  const list = useConnections();
  const existing = id ? list.data?.connections.find((c) => c.id === id) : undefined;
  // Wait for the connection list before editing, so the form starts from saved values.
  if (id && !existing) return null;
  return <ConnectionDialogBody existing={existing} onClose={onClose} />;
}

function ConnectionDialogBody({
  existing,
  onClose,
}: {
  existing: PublicConnection | undefined;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<ConnectionForm | null>(
    existing ? formFromConnection(existing) : null,
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={existing ? t('connection.editTitle') : t('connection.newTitle')}
        description={form ? ENGINE_LABELS[form.engine] : t('connection.chooseEngine')}
        className="max-w-2xl"
      >
        {form ? (
          <ConnectionEditor
            id={existing?.id}
            owner={!existing || existing.access === 'owner'}
            form={form}
            setForm={setForm}
            onClose={onClose}
          />
        ) : (
          <EnginePicker onPick={(engine) => setForm(emptyForm(engine))} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EnginePicker({ onPick }: { onPick(e: Engine): void }) {
  const { t } = useTranslation();
  const drivers = useDrivers();
  const available = new Set(drivers.data?.drivers.map((d) => d.engine));
  return (
    <DialogBody>
      <div className="grid grid-cols-4 gap-2">
        {ENGINES.map((e) => {
          const ok = available.has(e);
          return (
            <button
              key={e}
              type="button"
              disabled={!ok}
              onClick={() => onPick(e)}
              className="flex flex-col items-center gap-2 rounded-md border p-3 text-xs hover:border-primary hover:bg-accent disabled:opacity-40 disabled:hover:border-border disabled:hover:bg-transparent"
            >
              <EngineBadge engine={e} size="lg" />
              <span className="font-medium">{ENGINE_LABELS[e]}</span>
              {!ok && (
                <span className="text-[10px] text-muted-foreground">
                  {t('connection.engineLater')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </DialogBody>
  );
}

function ConnectionEditor({
  id,
  owner,
  form: f,
  setForm,
  onClose,
}: {
  id?: string;
  /** The owner's groups and the audit switch are not offered to others. */
  owner: boolean;
  form: ConnectionForm;
  setForm(f: ConnectionForm): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const groups = useConnections().data?.groups ?? [];
  const save = useSaveConnection();
  const test = useTestConnection();
  const [uri, setUri] = useState('');
  const [uriError, setUriError] = useState<string | null>(null);
  const set = <K extends keyof ConnectionForm>(k: K, v: ConnectionForm[K]) =>
    setForm({ ...f, [k]: v });
  const text = (k: keyof ConnectionForm) => ({
    id: `conn-${k}`,
    value: f[k] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(k, e.target.value as never),
  });
  const isFile = f.engine === 'sqlite';
  const isSql = f.engine !== 'mongodb' && f.engine !== 'redis';
  const desktop = desktopBridge();
  const pickFile = async (mode: 'open' | 'create') => {
    const path = await desktop?.pickSqliteFile(mode);
    if (path)
      setForm({
        ...f,
        filePath: path,
        createIfMissing: mode === 'create' ? true : f.createIfMissing,
        name: f.name || (path.split(/[\\/]/).pop() ?? ''),
      });
  };

  const parseUri = () => {
    try {
      setForm(applyUri(f, parseConnectionUri(uri)));
      setUri('');
      setUriError(null);
    } catch (e) {
      setUriError((e as Error).message);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate({ id, input: formToInput(f) }, { onSuccess: onClose });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <Tabs defaultValue="general" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="px-4 pt-1">
          <TabsTrigger value="general">{t('connection.tabs.general')}</TabsTrigger>
          <TabsTrigger value="advanced">{t('connection.tabs.advanced')}</TabsTrigger>
          {!isFile && <TabsTrigger value="ssl">{t('connection.tabs.ssl')}</TabsTrigger>}
          {!isFile && <TabsTrigger value="ssh">{t('connection.tabs.ssh')}</TabsTrigger>}
        </TabsList>
        <DialogBody className="h-[26rem]">
          <TabsContent value="general" className="space-y-3">
            <Field
              label={t('connection.uri')}
              htmlFor="conn-uri"
              hint={uriError ?? t('connection.uriHint')}
            >
              <div className="flex gap-2">
                <Input
                  id="conn-uri"
                  value={uri}
                  placeholder="postgres://user@host:5432/db"
                  onChange={(e) => setUri(e.target.value)}
                />
                <Button type="button" variant="outline" onClick={parseUri} disabled={!uri.trim()}>
                  <Link2 /> {t('connection.parse')}
                </Button>
              </div>
            </Field>
            <Field label={t('connection.name')} htmlFor="conn-name">
              <Input {...text('name')} required placeholder={f.host || ENGINE_LABELS[f.engine]} />
            </Field>
            <Field label={t('connection.color')}>
              <div className="flex items-center gap-1.5 pt-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => set('color', f.color === c ? null : c)}
                    className={cn(
                      'size-5 rounded-full border-2',
                      f.color === c ? 'border-foreground' : 'border-transparent',
                    )}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </Field>
            {owner && (
              <Field label={t('connection.group')} htmlFor="conn-group">
                <Select
                  id="conn-group"
                  value={f.groupId ?? ''}
                  onChange={(e) => set('groupId', e.target.value || null)}
                >
                  <option value="">{t('connection.noGroup')}</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {isFile ? (
              <Field
                label={t('connection.filePath')}
                htmlFor="conn-filePath"
                hint={t('connection.filePathHint')}
              >
                <div className="flex gap-2">
                  <Input {...text('filePath')} placeholder={t('connection.filePathPlaceholder')} />
                  {desktop && (
                    <>
                      <Button type="button" variant="outline" onClick={() => void pickFile('open')}>
                        {t('connection.browseFile')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void pickFile('create')}
                      >
                        {t('connection.newFile')}
                      </Button>
                    </>
                  )}
                </div>
                <Checkbox
                  className="mt-1"
                  label={t('connection.createIfMissing')}
                  checked={f.createIfMissing}
                  onChange={(e) => set('createIfMissing', e.target.checked)}
                />
              </Field>
            ) : (
              <>
                <div className="grid grid-cols-[1fr_7rem] gap-3">
                  <Field label={t('connection.host')} htmlFor="conn-host">
                    <Input {...text('host')} required />
                  </Field>
                  <Input
                    aria-label={t('connection.port')}
                    {...text('port')}
                    inputMode="numeric"
                    placeholder={t('connection.port')}
                  />
                </div>
                <Field label={t('connection.username')} htmlFor="conn-username">
                  <Input {...text('username')} autoComplete="off" />
                </Field>
                <Field label={t('connection.password')} htmlFor="conn-password">
                  <SecretInput
                    id="conn-password"
                    state={f.password}
                    onChange={(v) => set('password', v)}
                  />
                  <Checkbox
                    className="mt-1"
                    label={t('connection.savePassword')}
                    checked={f.savePassword}
                    onChange={(e) => set('savePassword', e.target.checked)}
                  />
                </Field>
                <Field
                  label={t(
                    f.engine === 'oracle' ? 'connection.serviceName' : 'connection.database',
                  )}
                  htmlFor="conn-database"
                  hint={t(
                    f.engine === 'oracle'
                      ? 'connection.serviceNameHint'
                      : f.engine === 'redis'
                        ? 'connection.redisDatabaseHint'
                        : 'connection.databaseHint',
                  )}
                >
                  <Input {...text('database')} />
                </Field>
                {f.engine === 'mongodb' && (
                  <Field
                    label={t('connection.authSource')}
                    htmlFor="conn-authSource"
                    hint={t('connection.authSourceHint')}
                  >
                    <Input
                      id="conn-authSource"
                      placeholder="admin"
                      value={String(f.engineOptions.authSource ?? '')}
                      onChange={(e) => {
                        const { authSource: _, ...rest } = f.engineOptions;
                        set(
                          'engineOptions',
                          e.target.value ? { ...rest, authSource: e.target.value } : rest,
                        );
                      }}
                    />
                  </Field>
                )}
              </>
            )}
            <Field label={t('connection.safety')}>
              <div className="flex flex-col gap-1.5 pt-1.5">
                <Checkbox
                  label={t(
                    showProductionStripes
                      ? 'connection.productionStriped'
                      : 'connection.production',
                  )}
                  checked={f.isProduction}
                  onChange={(e) => set('isProduction', e.target.checked)}
                />
                <Checkbox
                  label={t('connection.readOnly')}
                  checked={f.readOnly}
                  onChange={(e) => set('readOnly', e.target.checked)}
                />
                {owner && (
                  <Checkbox
                    label={t('connection.audit')}
                    checked={f.auditEnabled}
                    onChange={(e) => set('auditEnabled', e.target.checked)}
                  />
                )}
              </div>
            </Field>
          </TabsContent>

          <TabsContent value="advanced" className="space-y-3">
            <Field label={t('connection.connectTimeout')} htmlFor="conn-connectTimeoutSec">
              <Input {...text('connectTimeoutSec')} inputMode="numeric" className="w-28" />
            </Field>
            <Field
              label={t('connection.queryTimeout')}
              htmlFor="conn-queryTimeoutSec"
              hint={t('connection.queryTimeoutHint')}
            >
              <Input {...text('queryTimeoutSec')} inputMode="numeric" className="w-28" />
            </Field>
            <Field label={t('connection.keepAlive')} htmlFor="conn-keepAliveSec">
              <Input {...text('keepAliveSec')} inputMode="numeric" className="w-28" />
            </Field>
            {isSql && (
              <>
                <Field label={t('connection.encoding')} htmlFor="conn-encoding">
                  <Input
                    {...text('encoding')}
                    placeholder={f.engine === 'postgres' ? 'UTF8' : 'utf8mb4'}
                    className="w-40"
                  />
                </Field>
                <Field
                  label={t('connection.initSql')}
                  htmlFor="conn-initSql"
                  hint={t('connection.initSqlHint')}
                >
                  <Textarea {...text('initSql')} rows={5} placeholder="SET time_zone = '+00:00';" />
                </Field>
              </>
            )}
          </TabsContent>

          <TabsContent value="ssl" className="space-y-3">
            <Field label={t('connection.sslMode')} htmlFor="conn-sslMode">
              <Select
                id="conn-sslMode"
                value={f.sslMode}
                onChange={(e) => set('sslMode', e.target.value as ConnectionForm['sslMode'])}
              >
                {(['disable', 'prefer', 'require', 'verify-ca', 'verify-full'] as const).map(
                  (m) => (
                    <option key={m} value={m}>
                      {t(`connection.ssl.${m}`)}
                    </option>
                  ),
                )}
              </Select>
            </Field>
            <Field label={t('connection.sslCa')} htmlFor="conn-sslCa">
              <SecretInput
                id="conn-sslCa"
                multiline
                allowFile
                state={f.sslCa}
                onChange={(v) => set('sslCa', v)}
                disabled={f.sslMode === 'disable'}
              />
            </Field>
            <Field label={t('connection.sslCert')} htmlFor="conn-sslCert">
              <SecretInput
                id="conn-sslCert"
                multiline
                allowFile
                state={f.sslCert}
                onChange={(v) => set('sslCert', v)}
                disabled={f.sslMode === 'disable'}
              />
            </Field>
            <Field label={t('connection.sslKey')} htmlFor="conn-sslKey">
              <SecretInput
                id="conn-sslKey"
                multiline
                allowFile
                state={f.sslKey}
                onChange={(v) => set('sslKey', v)}
                disabled={f.sslMode === 'disable'}
              />
            </Field>
            <Field label={t('connection.passphrase')} htmlFor="conn-sslPassphrase">
              <SecretInput
                id="conn-sslPassphrase"
                state={f.sslPassphrase}
                onChange={(v) => set('sslPassphrase', v)}
                disabled={f.sslMode === 'disable'}
              />
            </Field>
          </TabsContent>

          <TabsContent value="ssh" className="space-y-3">
            <Checkbox
              label={t('connection.sshEnable')}
              checked={f.sshEnabled}
              onChange={(e) => set('sshEnabled', e.target.checked)}
            />
            <fieldset disabled={!f.sshEnabled} className="space-y-3 disabled:opacity-50">
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <Field label={t('connection.sshHost')} htmlFor="conn-sshHost">
                  <Input {...text('sshHost')} required={f.sshEnabled} />
                </Field>
                <Input
                  aria-label={t('connection.sshPort')}
                  {...text('sshPort')}
                  inputMode="numeric"
                />
              </div>
              <Field label={t('connection.username')} htmlFor="conn-sshUser">
                <Input {...text('sshUser')} required={f.sshEnabled} />
              </Field>
              <Field label={t('connection.sshAuth')}>
                <div className="flex gap-4 pt-1.5 text-sm">
                  {(['password', 'key'] as const).map((a) => (
                    <label key={a} className="inline-flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="sshAuth"
                        checked={f.sshAuth === a}
                        onChange={() => set('sshAuth', a)}
                      />
                      {t(`connection.sshAuthType.${a}`)}
                    </label>
                  ))}
                </div>
              </Field>
              {f.sshAuth === 'password' ? (
                <Field label={t('connection.password')} htmlFor="conn-sshPassword">
                  <SecretInput
                    id="conn-sshPassword"
                    state={f.sshPassword}
                    onChange={(v) => set('sshPassword', v)}
                  />
                </Field>
              ) : (
                <>
                  <Field label={t('connection.privateKey')} htmlFor="conn-sshKey">
                    <SecretInput
                      id="conn-sshKey"
                      multiline
                      allowFile
                      state={f.sshKey}
                      onChange={(v) => set('sshKey', v)}
                    />
                  </Field>
                  <Field label={t('connection.passphrase')} htmlFor="conn-sshPassphrase">
                    <SecretInput
                      id="conn-sshPassphrase"
                      state={f.sshPassphrase}
                      onChange={(v) => set('sshPassphrase', v)}
                    />
                  </Field>
                </>
              )}
            </fieldset>
          </TabsContent>
        </DialogBody>
      </Tabs>

      <div className="space-y-2 px-5 pb-2">
        <ErrorBox error={test.error ?? save.error} />
        {test.isSuccess && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400"
          >
            <CheckCircle2 className="size-4" />
            {t('connection.testOk', { version: test.data.serverVersion, ms: test.data.durationMs })}
          </div>
        )}
      </div>
      <DialogFooter className="justify-between">
        <Button
          type="button"
          variant="outline"
          disabled={test.isPending}
          onClick={() => {
            save.reset();
            test.mutate({ ...formToInput(f), id });
          }}
        >
          {test.isPending && <Loader2 className="animate-spin" />}
          {t('connection.test')}
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
