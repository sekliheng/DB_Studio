import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderPlus, Plus, X } from 'lucide-react';
import {
  FILTER_OPS,
  UNARY_FILTER_OPS,
  type FilterCondition,
  type FilterGroup,
  type FilterNode,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { activeConditions, emptyGroup, type FilterValue } from './view';

interface Props {
  columns: string[];
  value: FilterValue;
  onApply(v: FilterValue): void;
}

/** Visual filter builder with AND/OR groups, or a raw WHERE condition. */
export function FilterBuilder(p: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'builder' | 'sql'>(
    p.value.where && !activeConditions(p.value.filter) ? 'sql' : 'builder',
  );
  const [root, setRoot] = useState<FilterGroup>(p.value.filter ?? emptyGroup());
  const [where, setWhere] = useState(p.value.where ?? '');
  const apply = () => p.onApply({ filter: root, where: where.trim() || undefined });

  return (
    <div className="space-y-2 border-b bg-panel/60 p-2 text-xs" data-testid="filter-builder">
      <div className="flex items-center gap-1">
        <div role="tablist" className="flex rounded-md border p-0.5">
          {(['builder', 'sql'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                'rounded px-2 py-0.5',
                mode === m ? 'bg-background shadow-sm' : 'text-muted-foreground',
              )}
            >
              {t(`data.filterMode.${m}`)}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setRoot(emptyGroup());
            setWhere('');
            p.onApply({});
          }}
        >
          {t('data.clearFilter')}
        </Button>
        <Button size="sm" onClick={apply}>
          {t('data.applyFilter')}
        </Button>
      </div>
      {mode === 'builder' ? (
        <GroupEditor group={root} columns={p.columns} onChange={setRoot} onSubmit={apply} />
      ) : (
        <Input
          aria-label={t('data.whereLabel')}
          value={where}
          onChange={(e) => setWhere(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
          placeholder={t('data.wherePlaceholder')}
          className="font-mono text-xs"
        />
      )}
      {mode === 'builder' && where.trim() && (
        <p className="text-muted-foreground">{t('data.whereAlsoApplied', { where })}</p>
      )}
    </div>
  );
}

function GroupEditor(p: {
  group: FilterGroup;
  columns: string[];
  onChange(g: FilterGroup): void;
  onRemove?(): void;
  onSubmit(): void;
}) {
  const { t } = useTranslation();
  const g = p.group;
  const setChild = (i: number, node: FilterNode | null) =>
    p.onChange({
      ...g,
      children: node
        ? g.children.map((c, j) => (j === i ? node : c))
        : g.children.filter((_, j) => j !== i),
    });
  const addCond = () =>
    p.onChange({
      ...g,
      children: [...g.children, { kind: 'cond', column: p.columns[0] ?? '', op: 'eq', value: '' }],
    });

  return (
    <div className={cn('space-y-1', p.onRemove && 'rounded-md border border-dashed p-1.5')}>
      <div className="flex items-center gap-1">
        <Select
          aria-label={t('data.groupOp')}
          value={g.op}
          onChange={(e) => p.onChange({ ...g, op: e.target.value as 'and' | 'or' })}
          className="h-7 w-auto text-xs"
        >
          <option value="and">{t('data.matchAll')}</option>
          <option value="or">{t('data.matchAny')}</option>
        </Select>
        <Button size="sm" variant="ghost" onClick={addCond}>
          <Plus /> {t('data.addCondition')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            p.onChange({
              ...g,
              children: [...g.children, { kind: 'group', op: 'or', children: [] }],
            })
          }
        >
          <FolderPlus /> {t('data.addGroup')}
        </Button>
        {p.onRemove && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('data.removeGroup')}
            onClick={p.onRemove}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="space-y-1 pl-3">
        {g.children.map((c, i) =>
          c.kind === 'group' ? (
            <GroupEditor
              key={i}
              group={c}
              columns={p.columns}
              onChange={(n) => setChild(i, n)}
              onRemove={() => setChild(i, null)}
              onSubmit={p.onSubmit}
            />
          ) : (
            <ConditionEditor
              key={i}
              cond={c}
              columns={p.columns}
              onChange={(n) => setChild(i, n)}
              onRemove={() => setChild(i, null)}
              onSubmit={p.onSubmit}
            />
          ),
        )}
      </div>
    </div>
  );
}

function ConditionEditor(p: {
  cond: FilterCondition;
  columns: string[];
  onChange(c: FilterCondition): void;
  onRemove(): void;
  onSubmit(): void;
}) {
  const { t } = useTranslation();
  const c = p.cond;
  const unary = UNARY_FILTER_OPS.includes(c.op);
  const list = c.op === 'in' || c.op === 'notIn';
  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && p.onSubmit();
  return (
    <div className="flex items-center gap-1" data-testid="filter-condition">
      <input
        type="checkbox"
        aria-label={t('data.conditionEnabled')}
        checked={c.enabled !== false}
        onChange={(e) => p.onChange({ ...c, enabled: e.target.checked })}
      />
      <Select
        aria-label={t('data.filterColumn')}
        value={c.column}
        onChange={(e) => p.onChange({ ...c, column: e.target.value })}
        className="h-7 w-40 text-xs"
      >
        {p.columns.map((col) => (
          <option key={col}>{col}</option>
        ))}
      </Select>
      <Select
        aria-label={t('data.filterOp')}
        value={c.op}
        onChange={(e) => p.onChange({ ...c, op: e.target.value as FilterCondition['op'] })}
        className="h-7 w-36 text-xs"
      >
        {FILTER_OPS.map((op) => (
          <option key={op} value={op}>
            {t(`data.ops.${op}`)}
          </option>
        ))}
      </Select>
      {!unary && (
        <Input
          aria-label={t('data.filterValue')}
          value={list ? (c.values ?? []).join(', ') : (c.value ?? '')}
          placeholder={list ? t('data.listPlaceholder') : undefined}
          onChange={(e) =>
            p.onChange(
              list
                ? {
                    ...c,
                    values: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  }
                : { ...c, value: e.target.value },
            )
          }
          onKeyDown={enter}
          className="h-7 w-48 text-xs"
        />
      )}
      {c.op === 'between' && (
        <>
          <span className="text-muted-foreground">{t('data.and')}</span>
          <Input
            aria-label={t('data.filterValue2')}
            value={c.value2 ?? ''}
            onChange={(e) => p.onChange({ ...c, value2: e.target.value })}
            onKeyDown={enter}
            className="h-7 w-36 text-xs"
          />
        </>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t('data.removeCondition')}
        onClick={p.onRemove}
      >
        <X />
      </Button>
    </div>
  );
}
