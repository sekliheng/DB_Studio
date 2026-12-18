import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dialect } from '@dbstudio/sql-tools';
import type {
  EventDef,
  ObjectDefinition,
  ObjectRef,
  RoutineDef,
  RoutineParam,
  SequenceDef,
  TriggerDesign,
  ViewDef,
} from '@dbstudio/shared';
import { SqlEditor } from '@/components/SqlEditor';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useConnection } from '@/features/connections/api';
import { designerSaved } from './actions';
import { useDefinition } from './api';
import { CellSelect, CellText, RowsEditor, type RowColumn } from './RowsEditor';
import { DesignerShell, Field, formInput } from './Shell';
import { SqlPreviewPane } from './SqlPreviewPane';
import type { DesignAction, WorkspaceTabLike } from './types';
import { useDesign } from './useDesign';
import { useDraft } from './useDraft';

/* ------------------------------------------------------------------------------------------
 * View, routine, trigger, event and sequence designers share one frame: a definition loaded
 * from the server (or a blank one), a General tab, a body editor and a SQL Preview tab.
 * ---------------------------------------------------------------------------------------- */

type Kind = 'view' | 'routine' | 'trigger' | 'event' | 'sequence';

function useDesignerBase<T>(
  tab: WorkspaceTabLike['tab'],
  kind: Kind,
  blank: (mysql: boolean) => T,
  pick: (d: ObjectDefinition) => T,
) {
  const s = tab.state;
  const conn = useConnection(s.connectionId);
  const mysql = conn?.engine === 'mysql' || conn?.engine === 'mariadb';
  const ref: ObjectRef | undefined =
    s.name && s.objectType
      ? {
          type: s.objectType,
          name: s.name,
          database: s.database,
          schema: s.schema,
          parent: s.parent,
          signature: s.signature,
        }
      : undefined;
  const def = useDefinition(s.connectionId, ref);
  const initial = useMemo(
    () => (ref ? def.data && pick(def.data) : conn && blank(mysql)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [def.data, conn?.engine, s.name],
  );
  const draftState = useDraft<T>(tab.id, initial);
  return {
    s,
    conn,
    mysql,
    ref,
    def,
    dialect: (conn?.engine ?? 'postgres') as Dialect,
    kind,
    tabId: tab.id,
    ...draftState,
  };
}

function Frame({
  base,
  action,
  problems,
  savedName,
  general,
  body,
  bodyLabel,
}: {
  base: ReturnType<typeof useDesignerBase<unknown>>;
  action: DesignAction | null;
  problems: string[];
  /** Name (and signature) after saving, so the tab points at the saved object. */
  savedName: () => { name: string; signature?: string; objectType?: ObjectRef['type'] };
  general: ReactNode;
  body?: { value: string; onChange(v: string): void };
  bodyLabel?: string;
}) {
  const { t } = useTranslation();
  const { s, conn, ref, def } = base;
  const [active, setActive] = useState(body ? 'body' : 'general');
  const design = useDesign(s.connectionId, s.database, {
    onDone: async () => {
      const saved = savedName();
      if (
        saved.name !== s.name ||
        saved.signature !== s.signature ||
        saved.objectType !== s.objectType
      )
        designerSaved(
          base.tabId,
          { ...saved, objectType: saved.objectType ?? s.objectType },
          [s.schema, saved.name].filter(Boolean).join('.'),
        );
      else await def.refetch();
      base.reset();
    },
  });
  const kindLabel = t(`designer.kinds.${s.objectType ?? base.kind}`);
  return (
    <DesignerShell
      title={s.name ? `${kindLabel}: ${s.name}` : t('designer.newTitle', { type: kindLabel })}
      subtitle={[conn?.name, s.database, s.schema, s.parent].filter(Boolean).join(' · ')}
      dirty={base.dirty}
      canSave={Boolean(action) && !problems.length}
      onSave={() => action && void design.preview(action)}
      loading={!base.draft}
      error={ref ? def.error : undefined}
    >
      {base.draft != null && (
        <Tabs value={active} onValueChange={setActive} className="flex min-h-0 flex-1 flex-col">
          <TabsList>
            {body && (
              <TabsTrigger value="body">{bodyLabel ?? t('designer.tabs.definition')}</TabsTrigger>
            )}
            <TabsTrigger value="general">{t('designer.tabs.general')}</TabsTrigger>
            <TabsTrigger value="sql">{t('designer.tabs.sql')}</TabsTrigger>
          </TabsList>
          {body && (
            <TabsContent value="body" className="flex flex-col">
              <div className="min-h-0 flex-1">
                <SqlEditor
                  value={body.value}
                  onChange={body.onChange}
                  dialect={base.dialect}
                  path={`designer-${base.tabId}.sql`}
                  aria-label={bodyLabel ?? t('designer.tabs.definition')}
                />
              </div>
            </TabsContent>
          )}
          <TabsContent value="general" className="overflow-auto">
            <div className="max-w-2xl space-y-2 p-4">{general}</div>
          </TabsContent>
          <TabsContent value="sql">
            {active === 'sql' && (
              <SqlPreviewPane
                connectionId={s.connectionId}
                database={s.database}
                action={action}
                problems={problems}
              />
            )}
          </TabsContent>
        </Tabs>
      )}
      {design.dialog}
    </DesignerShell>
  );
}

const req = (v: string | undefined, key: string) => (v?.trim() ? [] : [key]);
const replaceRef = (b: { ref?: ObjectRef }) => b.ref;
const textInput = (
  label: string,
  value: string | undefined,
  onChange: (v: string) => void,
  opts: { mono?: boolean; placeholder?: string; disabled?: boolean } = {},
) => (
  <input
    aria-label={label}
    className={`${formInput} ${opts.mono ? 'font-mono' : ''}`}
    value={value ?? ''}
    placeholder={opts.placeholder}
    disabled={opts.disabled}
    onChange={(e) => onChange(e.target.value)}
  />
);

/* ---------------- view ---------------- */

export function ViewDesigner({ tab: wt }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const b = useDesignerBase<ViewDef>(
    wt,
    'view',
    () => ({
      database: wt.state.database,
      schema: wt.state.schema,
      name: '',
      definition: '',
      materialized: wt.state.objectType === 'materializedView',
    }),
    (d) => (d as { view: ViewDef }).view,
  );
  const v = b.draft;
  const set = (p: Partial<ViewDef>) => v && b.setDraft({ ...v, ...p });
  const problems = v
    ? [...req(v.name, 'nameRequired'), ...req(v.definition, 'definitionRequired')]
    : [];
  const action: DesignAction | null =
    v && b.dirty ? { kind: 'saveView', view: v, replace: replaceRef(b) } : null;
  return (
    <Frame
      base={b as never}
      action={action}
      problems={problems}
      savedName={() => ({
        name: v!.name,
        objectType: v!.materialized ? 'materializedView' : 'view',
      })}
      body={v && { value: v.definition, onChange: (definition) => set({ definition }) }}
      general={
        v && (
          <>
            <Field label={t('designer.view.name')}>
              {textInput(t('designer.view.name'), v.name, (name) => set({ name }), { mono: true })}
            </Field>
            {!b.mysql && (
              <Field label={t('designer.view.materialized')}>
                <input
                  type="checkbox"
                  aria-label={t('designer.view.materialized')}
                  disabled={Boolean(b.ref)}
                  checked={Boolean(v.materialized)}
                  onChange={(e) => set({ materialized: e.target.checked })}
                />
              </Field>
            )}
            {b.mysql && (
              <Field label={t('designer.view.algorithm')}>
                <select
                  className={formInput}
                  value={v.algorithm ?? 'UNDEFINED'}
                  onChange={(e) => set({ algorithm: e.target.value as ViewDef['algorithm'] })}
                >
                  {['UNDEFINED', 'MERGE', 'TEMPTABLE'].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={t('designer.view.security')}>
              <select
                className={formInput}
                value={v.security ?? ''}
                onChange={(e) =>
                  set({ security: (e.target.value || undefined) as ViewDef['security'] })
                }
              >
                <option value="">{t('designer.options.default')}</option>
                <option>DEFINER</option>
                <option>INVOKER</option>
              </select>
            </Field>
            {!v.materialized && (
              <Field label={t('designer.view.checkOption')}>
                <select
                  className={formInput}
                  value={v.checkOption ?? 'NONE'}
                  onChange={(e) => set({ checkOption: e.target.value as ViewDef['checkOption'] })}
                >
                  {['NONE', 'LOCAL', 'CASCADED'].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </Field>
            )}
            {!b.mysql && (
              <Field label={t('designer.field.comment')}>
                {textInput(t('designer.field.comment'), v.comment, (comment) =>
                  set({ comment: comment || undefined }),
                )}
              </Field>
            )}
          </>
        )
      }
    />
  );
}

/* ---------------- function / procedure ---------------- */

export function RoutineDesigner({ tab: wt }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(-1);
  const kind = wt.state.objectType === 'procedure' ? 'procedure' : 'function';
  const b = useDesignerBase<RoutineDef>(
    wt,
    'routine',
    (mysql) => ({
      database: wt.state.database,
      schema: wt.state.schema,
      kind,
      name: '',
      params: [],
      returns: kind === 'function' ? (mysql ? 'int' : 'integer') : undefined,
      language: mysql ? undefined : kind === 'function' ? 'sql' : 'plpgsql',
      body: mysql
        ? kind === 'function'
          ? 'BEGIN\n  RETURN 0;\nEND'
          : 'BEGIN\n  \nEND'
        : kind === 'function'
          ? 'SELECT 0'
          : 'BEGIN\n  \nEND;',
    }),
    (d) => (d as { routine: RoutineDef }).routine,
  );
  const r = b.draft;
  const set = (p: Partial<RoutineDef>) => r && b.setDraft({ ...r, ...p });
  const problems = r
    ? [
        ...req(r.name, 'nameRequired'),
        ...(r.kind === 'function' ? req(r.returns, 'returnsRequired') : []),
        ...(r.params.some((p) => !p.dataType.trim()) ? ['typeRequired'] : []),
      ]
    : [];
  const action: DesignAction | null =
    r && b.dirty ? { kind: 'saveRoutine', routine: r, replace: replaceRef(b) } : null;
  const modes: RoutineParam['mode'][] =
    r?.kind === 'function'
      ? b.mysql
        ? ['IN']
        : ['IN', 'OUT', 'INOUT', 'VARIADIC']
      : ['IN', 'OUT', 'INOUT'];
  const paramCols: RowColumn<RoutineParam>[] = [
    {
      key: 'mode',
      header: t('designer.routine.mode'),
      width: '7rem',
      render: (p, u) => (
        <CellSelect
          label={t('designer.routine.mode')}
          value={p.mode ?? 'IN'}
          options={modes as string[]}
          onChange={(v) => u({ mode: v as RoutineParam['mode'] })}
        />
      ),
    },
    {
      key: 'name',
      header: t('designer.field.name'),
      render: (p, u) => (
        <CellText
          label={t('designer.routine.paramName')}
          value={p.name}
          mono
          onChange={(v) => u({ name: v })}
        />
      ),
    },
    {
      key: 'type',
      header: t('designer.field.type'),
      render: (p, u) => (
        <CellText
          label={t('designer.routine.paramType')}
          value={p.dataType}
          mono
          onChange={(v) => u({ dataType: v })}
        />
      ),
    },
    ...(b.mysql
      ? []
      : [
          {
            key: 'default',
            header: t('designer.field.default'),
            render: (p: RoutineParam, u: (x: Partial<RoutineParam>) => void) => (
              <CellText
                label={t('designer.field.default')}
                value={p.defaultValue}
                mono
                onChange={(v) => u({ defaultValue: v || undefined })}
              />
            ),
          },
        ]),
  ];
  const pgSignature = (x: RoutineDef) =>
    x.params
      .filter((p) => p.mode !== 'OUT')
      .map((p) =>
        [p.mode && p.mode !== 'IN' ? p.mode : '', p.name, p.dataType].filter(Boolean).join(' '),
      )
      .join(', ');
  return (
    <Frame
      base={b as never}
      action={action}
      problems={problems}
      savedName={() => ({ name: r!.name, signature: b.mysql ? undefined : pgSignature(r!) })}
      body={r && { value: r.body, onChange: (body) => set({ body }) }}
      bodyLabel={t('designer.routine.body')}
      general={
        r && (
          <>
            <Field label={t('designer.field.name')}>
              {textInput(t('designer.routine.name'), r.name, (name) => set({ name }), {
                mono: true,
              })}
            </Field>
            <div className="flex h-48 flex-col rounded-md border">
              <RowsEditor
                label={t('designer.routine.params')}
                rows={r.params}
                columns={paramCols}
                selected={sel}
                onSelect={setSel}
                onChange={(params) => set({ params })}
                newRow={(): RoutineParam => ({
                  mode: 'IN',
                  name: `p${r.params.length + 1}`,
                  dataType: b.mysql ? 'int' : 'integer',
                })}
              />
            </div>
            {r.kind === 'function' && (
              <Field label={t('designer.routine.returns')}>
                {textInput(
                  t('designer.routine.returns'),
                  r.returns,
                  (returns) => set({ returns }),
                  { mono: true },
                )}
              </Field>
            )}
            {!b.mysql && (
              <>
                <Field label={t('designer.routine.language')}>
                  {textInput(
                    t('designer.routine.language'),
                    r.language,
                    (language) => set({ language }),
                    { mono: true },
                  )}
                </Field>
                {r.kind === 'function' && (
                  <Field label={t('designer.routine.volatility')}>
                    <select
                      className={formInput}
                      value={r.volatility ?? 'VOLATILE'}
                      onChange={(e) =>
                        set({ volatility: e.target.value as RoutineDef['volatility'] })
                      }
                    >
                      {['VOLATILE', 'STABLE', 'IMMUTABLE'].map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
            {b.mysql && (
              <>
                {r.kind === 'function' && (
                  <Field label={t('designer.routine.deterministic')}>
                    <input
                      type="checkbox"
                      aria-label={t('designer.routine.deterministic')}
                      checked={Boolean(r.deterministic)}
                      onChange={(e) => set({ deterministic: e.target.checked })}
                    />
                  </Field>
                )}
                <Field label={t('designer.routine.dataAccess')}>
                  <select
                    className={formInput}
                    value={r.dataAccess ?? 'CONTAINS SQL'}
                    onChange={(e) =>
                      set({ dataAccess: e.target.value as RoutineDef['dataAccess'] })
                    }
                  >
                    {['CONTAINS SQL', 'NO SQL', 'READS SQL DATA', 'MODIFIES SQL DATA'].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            <Field label={t('designer.view.security')}>
              <select
                className={formInput}
                value={r.security ?? (b.mysql ? 'DEFINER' : 'INVOKER')}
                onChange={(e) => set({ security: e.target.value as RoutineDef['security'] })}
              >
                <option>DEFINER</option>
                <option>INVOKER</option>
              </select>
            </Field>
            <Field label={t('designer.field.comment')}>
              {textInput(t('designer.field.comment'), r.comment, (comment) =>
                set({ comment: comment || undefined }),
              )}
            </Field>
          </>
        )
      }
    />
  );
}

/* ---------------- trigger ---------------- */

const EVENTS = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] as const;

export function TriggerDesigner({ tab: wt }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const b = useDesignerBase<TriggerDesign>(
    wt,
    'trigger',
    (mysql) => ({
      database: wt.state.database,
      schema: wt.state.schema,
      name: '',
      table: wt.state.parent ?? '',
      timing: 'BEFORE',
      events: ['INSERT'],
      forEach: 'ROW',
      language: mysql ? undefined : 'plpgsql',
      body: mysql ? 'BEGIN\n  \nEND' : 'BEGIN\n  RETURN NEW;\nEND;',
    }),
    (d) => (d as { trigger: TriggerDesign }).trigger,
  );
  const tr = b.draft;
  const set = (p: Partial<TriggerDesign>) => tr && b.setDraft({ ...tr, ...p });
  const problems = tr
    ? [
        ...req(tr.name, 'nameRequired'),
        ...req(tr.table, 'tableRequired'),
        ...(tr.events.length ? [] : ['eventsRequired']),
      ]
    : [];
  const action: DesignAction | null =
    tr && b.dirty ? { kind: 'saveTrigger', trigger: tr, replace: replaceRef(b) } : null;
  const events = b.mysql ? EVENTS.slice(0, 3) : EVENTS;
  return (
    <Frame
      base={b as never}
      action={action}
      problems={problems}
      savedName={() => ({ name: tr!.name })}
      body={tr && { value: tr.body, onChange: (body) => set({ body }) }}
      bodyLabel={t('designer.trigger.body')}
      general={
        tr && (
          <>
            <Field label={t('designer.trigger.name')}>
              {textInput(t('designer.trigger.name'), tr.name, (name) => set({ name }), {
                mono: true,
              })}
            </Field>
            <Field label={t('designer.trigger.table')}>
              {textInput(t('designer.trigger.table'), tr.table, (table) => set({ table }), {
                mono: true,
                disabled: Boolean(b.ref),
              })}
            </Field>
            <Field label={t('designer.trigger.timing')}>
              <select
                aria-label={t('designer.trigger.timing')}
                className={formInput}
                value={tr.timing}
                onChange={(e) => set({ timing: e.target.value as TriggerDesign['timing'] })}
              >
                {(b.mysql ? ['BEFORE', 'AFTER'] : ['BEFORE', 'AFTER', 'INSTEAD OF']).map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </Field>
            <Field label={t('designer.trigger.events')}>
              <span className="flex gap-3">
                {events.map((ev) => (
                  <label key={ev} className="flex items-center gap-1">
                    <input
                      type={b.mysql ? 'radio' : 'checkbox'}
                      name={`${wt.id}-events`}
                      checked={tr.events.includes(ev)}
                      onChange={(e) =>
                        set({
                          events: b.mysql
                            ? [ev]
                            : e.target.checked
                              ? [...tr.events, ev]
                              : tr.events.filter((x) => x !== ev),
                        })
                      }
                    />
                    {ev}
                  </label>
                ))}
              </span>
            </Field>
            {!b.mysql && (
              <>
                <Field label={t('designer.trigger.forEach')}>
                  <select
                    className={formInput}
                    value={tr.forEach}
                    onChange={(e) => set({ forEach: e.target.value as TriggerDesign['forEach'] })}
                  >
                    <option>ROW</option>
                    <option>STATEMENT</option>
                  </select>
                </Field>
                <Field label={t('designer.trigger.updateOf')}>
                  {textInput(
                    t('designer.trigger.updateOf'),
                    (tr.updateColumns ?? []).join(', '),
                    (v) =>
                      set({ updateColumns: v ? v.split(',').map((x) => x.trim()) : undefined }),
                    { mono: true, disabled: !tr.events.includes('UPDATE') },
                  )}
                </Field>
                <Field label={t('designer.trigger.when')}>
                  {textInput(
                    t('designer.trigger.when'),
                    tr.when,
                    (when) => set({ when: when || undefined }),
                    { mono: true, placeholder: 'NEW.qty > 0' },
                  )}
                </Field>
                <Field
                  label={t('designer.trigger.function')}
                  hint={t('designer.trigger.functionHint')}
                >
                  {textInput(
                    t('designer.trigger.function'),
                    tr.functionName,
                    (functionName) => set({ functionName: functionName || undefined }),
                    {
                      mono: true,
                      placeholder: `${tr.table || 'table'}_${tr.name || 'trigger'}_fn`,
                    },
                  )}
                </Field>
              </>
            )}
          </>
        )
      }
    />
  );
}

/* ---------------- event (MySQL) ---------------- */

export function EventDesigner({ tab: wt }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const b = useDesignerBase<EventDef>(
    wt,
    'event',
    () => ({
      database: wt.state.database,
      name: '',
      schedule: { kind: 'every', every: 1, unit: 'DAY' },
      preserve: true,
      enabled: true,
      body: 'BEGIN\n  \nEND',
    }),
    (d) => (d as { event: EventDef }).event,
  );
  const ev = b.draft;
  const set = (p: Partial<EventDef>) => ev && b.setDraft({ ...ev, ...p });
  const problems = ev
    ? [
        ...req(ev.name, 'nameRequired'),
        ...(ev.schedule.kind === 'at' ? req(ev.schedule.at, 'scheduleRequired') : []),
      ]
    : [];
  const action: DesignAction | null =
    ev && b.dirty ? { kind: 'saveEvent', event: ev, replace: replaceRef(b) } : null;
  const sch = ev?.schedule;
  return (
    <Frame
      base={b as never}
      action={action}
      problems={problems}
      savedName={() => ({ name: ev!.name })}
      body={ev && { value: ev.body, onChange: (body) => set({ body }) }}
      general={
        ev &&
        sch && (
          <>
            <Field label={t('designer.field.name')}>
              {textInput(t('designer.event.name'), ev.name, (name) => set({ name }), {
                mono: true,
              })}
            </Field>
            <Field label={t('designer.event.schedule')}>
              <select
                className={formInput}
                aria-label={t('designer.event.schedule')}
                value={sch.kind}
                onChange={(e) =>
                  set({
                    schedule:
                      e.target.value === 'at'
                        ? { kind: 'at', at: '' }
                        : { kind: 'every', every: 1, unit: 'DAY' },
                  })
                }
              >
                <option value="every">{t('designer.event.every')}</option>
                <option value="at">{t('designer.event.at')}</option>
              </select>
            </Field>
            {sch.kind === 'at' ? (
              <Field label={t('designer.event.at')}>
                {textInput(
                  t('designer.event.at'),
                  sch.at,
                  (at) => set({ schedule: { kind: 'at', at } }),
                  { placeholder: 'CURRENT_TIMESTAMP + INTERVAL 1 HOUR' },
                )}
              </Field>
            ) : (
              <>
                <Field label={t('designer.event.every')}>
                  <span className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      className={`${formInput} w-24`}
                      value={sch.every}
                      onChange={(e) =>
                        set({ schedule: { ...sch, every: Math.max(1, Number(e.target.value)) } })
                      }
                    />
                    <select
                      className={formInput}
                      value={sch.unit}
                      onChange={(e) =>
                        set({ schedule: { ...sch, unit: e.target.value as typeof sch.unit } })
                      }
                    >
                      {['SECOND', 'MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR'].map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </span>
                </Field>
                <Field label={t('designer.event.starts')}>
                  {textInput(
                    t('designer.event.starts'),
                    sch.starts,
                    (starts) => set({ schedule: { ...sch, starts: starts || undefined } }),
                    { placeholder: '2027-01-01 00:00:00' },
                  )}
                </Field>
                <Field label={t('designer.event.ends')}>
                  {textInput(t('designer.event.ends'), sch.ends, (ends) =>
                    set({ schedule: { ...sch, ends: ends || undefined } }),
                  )}
                </Field>
              </>
            )}
            <Field label={t('designer.event.preserve')}>
              <input
                type="checkbox"
                checked={ev.preserve}
                onChange={(e) => set({ preserve: e.target.checked })}
              />
            </Field>
            <Field label={t('designer.event.enabled')}>
              <input
                type="checkbox"
                checked={ev.enabled}
                onChange={(e) => set({ enabled: e.target.checked })}
              />
            </Field>
            <Field label={t('designer.field.comment')}>
              {textInput(t('designer.field.comment'), ev.comment, (comment) =>
                set({ comment: comment || undefined }),
              )}
            </Field>
          </>
        )
      }
    />
  );
}

/* ---------------- sequence ---------------- */

export function SequenceDesigner({ tab: wt }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const b = useDesignerBase<SequenceDef>(
    wt,
    'sequence',
    () => ({
      database: wt.state.database,
      schema: wt.state.schema,
      name: '',
      start: '1',
      increment: '1',
    }),
    (d) => (d as { sequence: SequenceDef }).sequence,
  );
  const sq = b.draft;
  const set = (p: Partial<SequenceDef>) => sq && b.setDraft({ ...sq, ...p });
  const original = b.ref
    ? b.def.data && (b.def.data as { sequence: SequenceDef }).sequence
    : undefined;
  const problems = sq ? req(sq.name, 'nameRequired') : [];
  const action: DesignAction | null =
    sq && b.dirty ? { kind: 'saveSequence', sequence: sq, before: original } : null;
  const num = (k: keyof SequenceDef, label: string) => (
    <Field label={label}>
      {textInput(label, sq?.[k] as string | undefined, (v) => set({ [k]: v || undefined }), {
        mono: true,
      })}
    </Field>
  );
  return (
    <Frame
      base={b as never}
      action={action}
      problems={problems}
      savedName={() => ({ name: sq!.name })}
      general={
        sq && (
          <>
            <Field label={t('designer.field.name')}>
              {textInput(t('designer.sequence.name'), sq.name, (name) => set({ name }), {
                mono: true,
                disabled: Boolean(b.ref),
              })}
            </Field>
            {!b.mysql && num('dataType', t('designer.sequence.dataType'))}
            {num('start', t('designer.sequence.start'))}
            {num('increment', t('designer.sequence.increment'))}
            {num('minValue', t('designer.sequence.minValue'))}
            {num('maxValue', t('designer.sequence.maxValue'))}
            {num('cache', t('designer.sequence.cache'))}
            <Field label={t('designer.sequence.cycle')}>
              <input
                type="checkbox"
                checked={Boolean(sq.cycle)}
                onChange={(e) => set({ cycle: e.target.checked })}
              />
            </Field>
            {!b.mysql && num('ownedBy', t('designer.sequence.ownedBy'))}
            {num('comment', t('designer.field.comment'))}
          </>
        )
      }
    />
  );
}
