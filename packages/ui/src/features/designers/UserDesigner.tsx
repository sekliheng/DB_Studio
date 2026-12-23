import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { PrivilegeCatalog, PrivilegeLevel, UserDef } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCapabilities, useConnection, usePrivilegeCatalog } from '@/features/connections/api';
import { designerSaved } from './actions';
import { useUserDetail } from './api';
import { describeTarget, fromRows, grantsKey, newRow, toRows, type GrantRow } from './privileges';
import { DesignerShell, Field, formInput } from './Shell';
import type { DesignAction, WorkspaceTabLike } from './types';
import { DatabaseUsers, ListInput } from './UserFields';
import { useDesign } from './useDesign';
import { useDraft } from './useDraft';

const CHECKS = [
  'login',
  'superuser',
  'createDb',
  'createRole',
  'inherit',
  'replication',
  'bypassRls',
  'locked',
  'passwordExpired',
] as const;
const TEXTS = ['validUntil', 'defaultDatabase', 'defaultTablespace', 'quota', 'profile'] as const;
const LIMITS = [
  'maxQueriesPerHour',
  'maxUpdatesPerHour',
  'maxConnectionsPerHour',
  'maxUserConnections',
] as const;
const PLACEHOLDER: Partial<Record<(typeof TEXTS)[number], string>> = {
  validUntil: '2027-12-31',
  quota: '100M',
};

/** Users / roles: account properties plus a grant matrix, both saved through SQL Preview. */
export function UserDesigner({ tab }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const s = tab.state;
  const conn = useConnection(s.connectionId);
  const caps = useCapabilities(conn?.engine);
  const has = (f: keyof UserDef) => Boolean(caps?.userFields.includes(f));
  // MySQL accounts are name@host.
  const withHost = has('host');
  const isRole = s.objectType === 'role';
  const catalogFallback = usePrivilegeCatalog(conn?.engine);
  const key = s.name ? { name: s.name, host: s.host, database: s.database } : undefined;
  const detail = useUserDetail(s.connectionId, key);
  const catalog: PrivilegeCatalog = detail.data?.catalog ?? catalogFallback ?? {};

  const initialUser = useMemo<UserDef | undefined>(
    () =>
      key
        ? detail.data?.user
        : caps &&
          (withHost ? { name: '', host: '%' } : { name: '', login: !isRole, inherit: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detail.data, caps, s.name],
  );
  const initialRows = useMemo(
    () => (s.name ? detail.data && toRows(detail.data.grants) : []),
    [detail.data, s.name],
  );
  const user = useDraft<UserDef>(`${tab.id}:user`, initialUser);
  const grants = useDraft<GrantRow[]>(`${tab.id}:grants`, initialRows);
  const [active, setActive] = useState('general');
  const [queued, setQueued] = useState<DesignAction | null>(null);

  const u = user.draft;
  const before = detail.data?.grants ?? [];
  const after = grants.draft ? fromRows(grants.draft) : [];
  const userDirty = user.dirty && Boolean(u);
  const grantsDirty = Boolean(key) && grantsKey(after) !== grantsKey(before);
  const problems = u && !u.name.trim() ? ['nameRequired'] : [];

  const userAction: DesignAction | null =
    u && userDirty
      ? { kind: 'saveUser', user: u, before: key ? detail.data?.user : undefined }
      : null;
  const grantAction: DesignAction | null = grantsDirty
    ? {
        kind: 'privileges',
        // The server's account (MySQL navigator names are "user@host").
        // It runs after the account is saved, so it uses the new name and database users.
        user: {
          name: u?.name ?? s.name!,
          host: u?.host ?? s.host,
          databaseUsers: u?.databaseUsers,
        },
        before,
        after,
      }
    : null;

  const design = useDesign(s.connectionId, s.database, {
    onDone: async (_r, action) => {
      if (action.kind === 'saveUser') {
        const saved = action.user;
        const current = detail.data?.user;
        if (!current || saved.name !== current.name || saved.host !== current.host)
          designerSaved(
            tab.id,
            { name: saved.name, host: saved.host, objectType: s.objectType ?? 'user' },
            withHost ? `${saved.name}@${saved.host ?? '%'}` : saved.name,
          );
        user.reset();
        if (queued) {
          setQueued(null);
          void design.preview(queued);
          return;
        }
      } else grants.reset();
      await detail.refetch();
    },
  });

  const save = () => {
    if (userAction) {
      setQueued(grantAction);
      void design.preview({
        ...userAction,
        user: { ...userAction.user, password: userAction.user.password || undefined },
      });
    } else if (grantAction) void design.preview(grantAction);
  };

  const limits = LIMITS.filter(has);
  const set = (p: Partial<UserDef>) => u && user.setDraft({ ...u, ...p });
  const check = (k: keyof UserDef, label: string) => (
    <Field key={k} label={label}>
      <input
        type="checkbox"
        aria-label={label}
        checked={Boolean(u?.[k])}
        onChange={(e) => set({ [k]: e.target.checked })}
      />
    </Field>
  );
  const num = (k: keyof UserDef, label: string) => (
    <Field key={k} label={label}>
      <input
        type="number"
        aria-label={label}
        className={formInput}
        value={(u?.[k] as number | undefined) ?? ''}
        onChange={(e) => set({ [k]: e.target.value === '' ? undefined : Number(e.target.value) })}
      />
    </Field>
  );

  return (
    <DesignerShell
      title={
        s.name
          ? t('designer.userTitle', { name: withHost ? `${s.name}@${s.host ?? '%'}` : s.name })
          : t('designer.newTitle', { type: t(`designer.kinds.${s.objectType ?? 'user'}`) })
      }
      subtitle={conn?.name}
      dirty={userDirty || grantsDirty}
      canSave={Boolean(userAction || grantAction) && !problems.length}
      onSave={save}
      loading={!u}
      error={key ? detail.error : undefined}
    >
      {u && (
        <Tabs value={active} onValueChange={setActive} className="flex min-h-0 flex-1 flex-col">
          <TabsList>
            <TabsTrigger value="general">{t('designer.tabs.general')}</TabsTrigger>
            {limits.length > 0 && (
              <TabsTrigger value="limits">{t('designer.tabs.limits')}</TabsTrigger>
            )}
            {has('memberOf') && (
              <TabsTrigger value="membership">{t('designer.tabs.membership')}</TabsTrigger>
            )}
            <TabsTrigger value="privileges" disabled={!key}>
              {t('designer.tabs.privileges')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="general" className="overflow-auto">
            <div className="max-w-2xl space-y-2 p-4">
              <Field label={t('designer.user.name')}>
                <input
                  aria-label={t('designer.user.name')}
                  className={`${formInput} font-mono`}
                  value={u.name}
                  autoFocus={!key}
                  onChange={(e) => set({ name: e.target.value })}
                />
              </Field>
              {withHost && (
                <Field label={t('designer.user.host')}>
                  <input
                    aria-label={t('designer.user.host')}
                    className={`${formInput} font-mono`}
                    value={u.host ?? ''}
                    onChange={(e) => set({ host: e.target.value })}
                  />
                </Field>
              )}
              <Field
                label={t('designer.user.password')}
                hint={key ? t('designer.user.passwordHint') : undefined}
              >
                <input
                  aria-label={t('designer.user.password')}
                  type="password"
                  autoComplete="new-password"
                  className={formInput}
                  value={u.password ?? ''}
                  onChange={(e) => set({ password: e.target.value || undefined })}
                />
              </Field>
              {(isRole && has('quota') ? [] : CHECKS.filter(has)).map((k) =>
                check(k, t(`designer.user.${k}`)),
              )}
              {has('connectionLimit') && num('connectionLimit', t('designer.user.connectionLimit'))}
              {(isRole && has('quota') ? [] : TEXTS.filter(has)).map((k) => (
                <Field key={k} label={t(`designer.user.${k}`)}>
                  <input
                    aria-label={t(`designer.user.${k}`)}
                    className={formInput}
                    value={u[k] ?? ''}
                    placeholder={PLACEHOLDER[k]}
                    onChange={(e) => set({ [k]: e.target.value || undefined })}
                  />
                </Field>
              ))}
            </div>
          </TabsContent>
          {limits.length > 0 && (
            <TabsContent value="limits" className="overflow-auto">
              <div className="max-w-2xl space-y-2 p-4">
                {limits.map((k) => num(k, t(`designer.user.${k}`)))}
              </div>
            </TabsContent>
          )}
          {has('memberOf') && (
            <TabsContent value="membership" className="overflow-auto">
              <div className="max-w-2xl space-y-2 p-4">
                <Field label={t('designer.user.memberOf')} hint={t('designer.user.memberOfHint')}>
                  <ListInput
                    label={t('designer.user.memberOf')}
                    value={u.memberOf ?? []}
                    onChange={(memberOf) => set({ memberOf })}
                  />
                </Field>
                {has('databaseUsers') && (
                  <DatabaseUsers
                    value={u.databaseUsers ?? []}
                    onChange={(databaseUsers) => set({ databaseUsers })}
                  />
                )}
              </div>
            </TabsContent>
          )}
          <TabsContent value="privileges" className="flex flex-col">
            {grants.draft && (
              <PrivilegeMatrix
                rows={grants.draft}
                onChange={grants.setDraft}
                catalog={catalog}
                scope={{
                  database: Boolean(caps?.databases && !caps.databaseScopedSessions),
                  schema: Boolean(caps?.schemas),
                  signature: conn?.engine === 'postgres',
                }}
                defaults={{ database: s.database, schema: s.schema }}
              />
            )}
          </TabsContent>
        </Tabs>
      )}
      {design.dialog}
    </DesignerShell>
  );
}

function PrivilegeMatrix({
  rows,
  onChange,
  catalog,
  scope,
  defaults,
}: {
  rows: GrantRow[];
  onChange(r: GrantRow[]): void;
  catalog: PrivilegeCatalog;
  /** Which parts name an object here; routines have argument types only in PostgreSQL. */
  scope: { database: boolean; schema: boolean; signature: boolean };
  defaults: { database?: string; schema?: string };
}) {
  const { t } = useTranslation();
  const levels = Object.keys(catalog) as PrivilegeLevel[];
  const [level, setLevel] = useState<PrivilegeLevel>(
    levels.includes('table') ? 'table' : (levels[0] ?? 'table'),
  );
  const [target, setTarget] = useState({
    database: defaults.database ?? '',
    schema: defaults.schema ?? '',
    object: '',
    column: '',
    signature: '',
  });
  const needs = {
    database: level === 'database' || (scope.database && level !== 'server'),
    schema: scope.schema && !['database', 'server'].includes(level),
    object: ['table', 'column', 'routine', 'sequence'].includes(level),
    column: level === 'column',
    signature: level === 'routine' && scope.signature,
  };
  const add = () => {
    const pick = (k: keyof typeof target) =>
      needs[k as keyof typeof needs] && target[k] ? target[k] : undefined;
    const row = newRow(level, {
      database: pick('database'),
      schema: pick('schema'),
      object: pick('object'),
      column: pick('column'),
      signature: needs.signature ? target.signature : undefined,
      routineKind: level === 'routine' ? 'function' : undefined,
    });
    if (!rows.some((r) => r.key === row.key)) onChange([...rows, row]);
  };
  const toggle = (row: GrantRow, priv: string, on: boolean) =>
    onChange(
      rows.map((r) =>
        r.key === row.key
          ? {
              ...r,
              privileges: on ? [...r.privileges, priv] : r.privileges.filter((p) => p !== priv),
            }
          : r,
      ),
    );

  const small = 'h-7 rounded-md border bg-background px-2 text-xs';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-end gap-2 border-b p-2 text-xs">
        <label className="flex flex-col gap-0.5">
          {t('designer.priv.level')}
          <select
            aria-label={t('designer.priv.level')}
            className={small}
            value={level}
            onChange={(e) => setLevel(e.target.value as PrivilegeLevel)}
          >
            {levels.map((l) => (
              <option key={l} value={l}>
                {t(`designer.priv.levels.${l}`)}
              </option>
            ))}
          </select>
        </label>
        {needs.database && (
          <label className="flex flex-col gap-0.5">
            {t('designer.priv.database')}
            <input
              aria-label={t('designer.priv.database')}
              className={small}
              value={target.database}
              onChange={(e) => setTarget({ ...target, database: e.target.value })}
            />
          </label>
        )}
        {needs.schema && (
          <label className="flex flex-col gap-0.5">
            {t('designer.priv.schema')}
            <input
              aria-label={t('designer.priv.schema')}
              className={small}
              value={target.schema}
              onChange={(e) => setTarget({ ...target, schema: e.target.value })}
            />
          </label>
        )}
        {needs.object && (
          <label className="flex flex-col gap-0.5">
            {t('designer.priv.object')}
            <input
              aria-label={t('designer.priv.object')}
              className={small}
              value={target.object}
              onChange={(e) => setTarget({ ...target, object: e.target.value })}
            />
          </label>
        )}
        {needs.column && (
          <label className="flex flex-col gap-0.5">
            {t('designer.priv.column')}
            <input
              aria-label={t('designer.priv.column')}
              className={small}
              value={target.column}
              onChange={(e) => setTarget({ ...target, column: e.target.value })}
            />
          </label>
        )}
        {needs.signature && (
          <label className="flex flex-col gap-0.5">
            {t('designer.priv.signature')}
            <input
              aria-label={t('designer.priv.signature')}
              className={small}
              value={target.signature}
              placeholder="integer, text"
              onChange={(e) => setTarget({ ...target, signature: e.target.value })}
            />
          </label>
        )}
        <Button size="sm" variant="secondary" onClick={add}>
          <Plus /> {t('designer.priv.add')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-xs" aria-label={t('designer.tabs.privileges')}>
          <thead className="sticky top-0 bg-panel">
            <tr className="border-b text-left text-muted-foreground">
              <th className="px-2 py-1 font-medium">{t('designer.priv.target')}</th>
              <th className="px-2 font-medium">{t('designer.priv.privileges')}</th>
              <th className="px-2 font-medium">{t('designer.priv.grantOption')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b align-top" data-testid="grant-row">
                <td className="px-2 py-1.5">
                  <div className="font-mono">{describeTarget(r)}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {t(`designer.priv.levels.${r.level}`)}
                  </div>
                </td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {(catalog[r.level] ?? r.privileges).map((p) => (
                      <label key={p} className="flex items-center gap-1 whitespace-nowrap">
                        <input
                          type="checkbox"
                          aria-label={`${describeTarget(r)} ${p}`}
                          checked={r.privileges.includes(p)}
                          onChange={(e) => toggle(r, p, e.target.checked)}
                        />
                        {p}
                      </label>
                    ))}
                  </div>
                </td>
                <td className="px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label={`${describeTarget(r)} ${t('designer.priv.grantOption')}`}
                    checked={r.grantOption}
                    onChange={(e) =>
                      onChange(
                        rows.map((x) =>
                          x.key === r.key ? { ...x, grantOption: e.target.checked } : x,
                        ),
                      )
                    }
                  />
                </td>
                <td className="px-1 py-1 text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('designer.removeRow')}
                    onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                  >
                    <Trash2 />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-4 text-center text-xs text-muted-foreground">{t('designer.priv.none')}</p>
        )}
      </div>
    </div>
  );
}
