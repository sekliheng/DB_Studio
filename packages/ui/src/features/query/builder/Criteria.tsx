import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  AGGREGATES,
  CONDITION_OPS,
  JOIN_TYPES,
  type BuilderColumn,
  type BuilderCondition,
  type BuilderQuery,
  type JoinType,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { refName, setAt } from './edit';

const cell = 'h-7 rounded-md border border-input bg-background px-1.5 text-xs';
const EXPR = '__expr__';
type Tab = 'columns' | 'joins' | 'where' | 'groupBy' | 'having' | 'orderBy';
const TABS: Tab[] = ['columns', 'joins', 'where', 'groupBy', 'having', 'orderBy'];

/** Picks a table column, or switches to a free SQL expression. */
function ColumnPick({
  q,
  value,
  options,
  onChange,
  label,
}: {
  q: BuilderQuery;
  value: BuilderColumn;
  options: { table: string; column: string }[];
  onChange(v: BuilderColumn): void;
  label: string;
}) {
  const { t } = useTranslation();
  const key =
    value.expression !== undefined
      ? EXPR
      : value.table
        ? `${value.table}.${value.column ?? ''}`
        : '';
  const name = (id: string) => {
    const tb = q.tables.find((x) => x.id === id);
    return tb ? refName(tb) : '?';
  };
  return (
    <span className="flex min-w-0 flex-1 gap-1">
      <select
        aria-label={label}
        className={cn(cell, 'min-w-0 flex-1')}
        value={key}
        onChange={(e) => {
          const v = e.target.value;
          if (v === EXPR)
            onChange({ ...value, table: undefined, column: undefined, expression: '' });
          else {
            const dot = v.indexOf('.');
            onChange({
              ...value,
              expression: undefined,
              table: v.slice(0, dot),
              column: v.slice(dot + 1),
            });
          }
        }}
      >
        <option value="" disabled>
          {t('builder.chooseColumn')}
        </option>
        {options.map((o) => (
          <option key={`${o.table}.${o.column}`} value={`${o.table}.${o.column}`}>
            {name(o.table)}.{o.column}
          </option>
        ))}
        <option value={EXPR}>{t('builder.expression')}</option>
      </select>
      {value.expression !== undefined && (
        <Input
          aria-label={t('builder.expression')}
          className="h-7 min-w-0 flex-1 font-mono text-xs"
          value={value.expression}
          onChange={(e) => onChange({ ...value, expression: e.target.value })}
        />
      )}
    </span>
  );
}

function AggregatePick({
  value,
  onChange,
}: {
  value?: BuilderColumn['aggregate'];
  onChange(v?: BuilderColumn['aggregate']): void;
}) {
  const { t } = useTranslation();
  return (
    <select
      aria-label={t('builder.aggregate')}
      className={cn(cell, 'w-28')}
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || undefined) as BuilderColumn['aggregate'])}
    >
      <option value="">{t('builder.noAggregate')}</option>
      {AGGREGATES.map((a) => (
        <option key={a} value={a}>
          {t(`builder.aggregates.${a}`)}
        </option>
      ))}
    </select>
  );
}

const RemoveButton = ({ onClick, label }: { onClick(): void; label: string }) => (
  <Button
    size="icon"
    variant="ghost"
    className="size-7 shrink-0"
    aria-label={label}
    onClick={onClick}
  >
    <Trash2 />
  </Button>
);

function Conditions({
  q,
  list,
  options,
  aggregates,
  onChange,
}: {
  q: BuilderQuery;
  list: BuilderCondition[];
  options: { table: string; column: string }[];
  aggregates?: boolean;
  onChange(l: BuilderCondition[]): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {list.map((c, i) => (
        <div key={i} className="flex items-center gap-1" data-testid="builder-condition">
          {i === 0 ? (
            <span className="w-16 text-xs text-muted-foreground">{t('builder.if')}</span>
          ) : (
            <select
              aria-label={t('builder.connector')}
              className={cn(cell, 'w-16')}
              value={c.connector}
              onChange={(e) =>
                onChange(setAt(list, i, { ...c, connector: e.target.value as 'AND' | 'OR' }))
              }
            >
              <option value="AND">AND</option>
              <option value="OR">OR</option>
            </select>
          )}
          {aggregates && (
            <AggregatePick
              value={c.left.aggregate}
              onChange={(a) =>
                onChange(setAt(list, i, { ...c, left: { ...c.left, aggregate: a } }))
              }
            />
          )}
          <ColumnPick
            q={q}
            label={t('builder.column')}
            value={c.left}
            options={options}
            onChange={(left) => onChange(setAt(list, i, { ...c, left }))}
          />
          <select
            aria-label={t('builder.operator')}
            className={cn(cell, 'w-28')}
            value={c.op}
            onChange={(e) =>
              onChange(setAt(list, i, { ...c, op: e.target.value as BuilderCondition['op'] }))
            }
          >
            {CONDITION_OPS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          {c.op !== 'IS NULL' && c.op !== 'IS NOT NULL' && (
            <Input
              aria-label={t('builder.value')}
              placeholder={c.op === 'IN' ? "'a', 'b'" : "'value'"}
              className="h-7 min-w-0 flex-1 font-mono text-xs"
              value={c.right}
              onChange={(e) => onChange(setAt(list, i, { ...c, right: e.target.value }))}
            />
          )}
          <RemoveButton
            label={t('common.delete')}
            onClick={() => onChange(setAt(list, i, undefined))}
          />
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        disabled={!options.length}
        onClick={() =>
          onChange([
            ...list,
            {
              left: { table: options[0]!.table, column: options[0]!.column },
              op: '=',
              right: '',
              connector: 'AND',
            },
          ])
        }
      >
        <Plus /> {t('builder.addCondition')}
      </Button>
    </>
  );
}

/** The builder's clauses below the canvas: columns, joins, WHERE, GROUP BY, HAVING, ORDER BY. */
export function Criteria({
  q,
  options,
  joinTypes = JOIN_TYPES,
  onChange,
}: {
  q: BuilderQuery;
  options: { table: string; column: string }[];
  /** Join types the engine supports. */
  joinTypes?: readonly JoinType[];
  onChange(q: BuilderQuery): void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('columns');
  const name = (id: string) => {
    const tb = q.tables.find((x) => x.id === id);
    return tb ? refName(tb) : '?';
  };
  const count: Record<Tab, number> = {
    columns: q.columns.length,
    joins: q.joins.length,
    where: q.where.length,
    groupBy: q.groupBy.length,
    having: q.having.length,
    orderBy: q.orderBy.length,
  };
  const first = options[0];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" className="flex shrink-0 gap-0.5 border-b px-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={cn(
              'border-b-2 px-2 py-1 text-xs',
              tab === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground',
            )}
            onClick={() => setTab(k)}
          >
            {t(`builder.tabs.${k}`)}
            {count[k] > 0 && <span className="ml-1 text-muted-foreground">({count[k]})</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 space-y-1 overflow-auto p-2">
        {tab === 'columns' && (
          <>
            {!q.columns.length && (
              <p className="text-xs text-muted-foreground">{t('builder.allColumns')}</p>
            )}
            {q.columns.map((c, i) => (
              <div key={i} className="flex items-center gap-1" data-testid="builder-column">
                <AggregatePick
                  value={c.aggregate}
                  onChange={(a) =>
                    onChange({ ...q, columns: setAt(q.columns, i, { ...c, aggregate: a }) })
                  }
                />
                <ColumnPick
                  q={q}
                  label={t('builder.column')}
                  value={c}
                  options={options}
                  onChange={(v) => onChange({ ...q, columns: setAt(q.columns, i, v) })}
                />
                <Input
                  aria-label={t('builder.alias')}
                  placeholder={t('builder.alias')}
                  className="h-7 w-32 text-xs"
                  value={c.alias ?? ''}
                  onChange={(e) =>
                    onChange({
                      ...q,
                      columns: setAt(q.columns, i, { ...c, alias: e.target.value || undefined }),
                    })
                  }
                />
                <RemoveButton
                  label={t('common.delete')}
                  onClick={() => onChange({ ...q, columns: setAt(q.columns, i, undefined) })}
                />
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={!first}
              onClick={() =>
                onChange({
                  ...q,
                  columns: [...q.columns, { table: first!.table, column: first!.column }],
                })
              }
            >
              <Plus /> {t('builder.addColumn')}
            </Button>
          </>
        )}
        {tab === 'joins' && (
          <>
            {!q.joins.length && (
              <p className="text-xs text-muted-foreground">{t('builder.joinHint')}</p>
            )}
            {q.joins.map((j, i) => (
              <div
                key={j.id}
                className="flex items-center gap-2 text-xs"
                data-testid="builder-join"
              >
                <span className="font-medium">{name(j.left)}</span>
                <select
                  aria-label={t('builder.joinType')}
                  className={cn(cell, 'w-32')}
                  value={j.type}
                  onChange={(e) =>
                    onChange({
                      ...q,
                      joins: setAt(q.joins, i, { ...j, type: e.target.value as JoinType }),
                    })
                  }
                >
                  {joinTypes.map((x) => (
                    <option key={x} value={x}>
                      {t(`builder.joins.${x}`)}
                    </option>
                  ))}
                </select>
                <span className="font-medium">{name(j.right)}</span>
                <span className="truncate font-mono text-muted-foreground">
                  ON{' '}
                  {j.on
                    .map((p) => `${name(j.left)}.${p.left} = ${name(j.right)}.${p.right}`)
                    .join(' AND ')}
                </span>
                <RemoveButton
                  label={t('common.delete')}
                  onClick={() => onChange({ ...q, joins: setAt(q.joins, i, undefined) })}
                />
              </div>
            ))}
          </>
        )}
        {tab === 'where' && (
          <Conditions
            q={q}
            list={q.where}
            options={options}
            onChange={(where) => onChange({ ...q, where })}
          />
        )}
        {tab === 'having' && (
          <Conditions
            q={q}
            list={q.having}
            options={options}
            aggregates
            onChange={(having) => onChange({ ...q, having })}
          />
        )}
        {tab === 'groupBy' && (
          <>
            {q.groupBy.map((c, i) => (
              <div key={i} className="flex items-center gap-1">
                <ColumnPick
                  q={q}
                  label={t('builder.column')}
                  value={c}
                  options={options}
                  onChange={(v) => onChange({ ...q, groupBy: setAt(q.groupBy, i, v) })}
                />
                <RemoveButton
                  label={t('common.delete')}
                  onClick={() => onChange({ ...q, groupBy: setAt(q.groupBy, i, undefined) })}
                />
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={!first}
              onClick={() =>
                onChange({
                  ...q,
                  groupBy: [...q.groupBy, { table: first!.table, column: first!.column }],
                })
              }
            >
              <Plus /> {t('builder.addGroup')}
            </Button>
          </>
        )}
        {tab === 'orderBy' && (
          <>
            {q.orderBy.map((o, i) => (
              <div key={i} className="flex items-center gap-1">
                {o.alias && !o.column && o.expression === undefined ? (
                  <span className="flex-1 font-mono text-xs">{o.alias}</span>
                ) : (
                  <ColumnPick
                    q={q}
                    label={t('builder.column')}
                    value={o}
                    options={options}
                    onChange={(v) =>
                      onChange({ ...q, orderBy: setAt(q.orderBy, i, { ...v, dir: o.dir }) })
                    }
                  />
                )}
                <select
                  aria-label={t('builder.direction')}
                  className={cn(cell, 'w-24')}
                  value={o.dir}
                  onChange={(e) =>
                    onChange({
                      ...q,
                      orderBy: setAt(q.orderBy, i, { ...o, dir: e.target.value as 'asc' | 'desc' }),
                    })
                  }
                >
                  <option value="asc">ASC</option>
                  <option value="desc">DESC</option>
                </select>
                <RemoveButton
                  label={t('common.delete')}
                  onClick={() => onChange({ ...q, orderBy: setAt(q.orderBy, i, undefined) })}
                />
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={!first}
              onClick={() =>
                onChange({
                  ...q,
                  orderBy: [
                    ...q.orderBy,
                    { table: first!.table, column: first!.column, dir: 'asc' },
                  ],
                })
              }
            >
              <Plus /> {t('builder.addOrder')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
