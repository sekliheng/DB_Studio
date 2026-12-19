import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { ModelDocument, ModelEntity } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, Textarea } from '@/components/ui/form';
import { useCapabilities } from '@/features/connections/api';
import {
  addColumn,
  moveColumn,
  newId,
  removeColumn,
  updateColumn,
  updateEntity,
} from './model-edit';

const cell = 'h-7 px-1.5 text-xs';
const num = (v: string) => (v.trim() === '' ? undefined : Math.max(0, Math.trunc(Number(v)) || 0));

/** Properties of one table: name, comment, colour, layer, columns and indexes. */
export function EntityPanel({
  doc,
  entity: e,
  onChange,
  onRemove,
}: {
  doc: ModelDocument;
  entity: ModelEntity;
  onChange(d: ModelDocument): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const types = useCapabilities(doc.engine)?.dataTypes ?? [];
  const typeList = useId();
  const set = (patch: Partial<ModelEntity>) =>
    onChange(updateEntity(doc, e.id, (x) => ({ ...x, ...patch })));
  const setIndex = (i: number, patch: Partial<ModelEntity['indexes'][number]>) =>
    set({ indexes: e.indexes.map((x, k) => (k === i ? { ...x, ...patch } : x)) });

  return (
    <div className="space-y-3" data-testid="entity-panel">
      <label className="block text-xs">
        {t('model.tableName')}
        <Input
          aria-label={t('model.tableName')}
          className={cell}
          value={e.name}
          onChange={(v) => set({ name: v.target.value })}
        />
      </label>
      <label className="block text-xs">
        {t('model.logicalName')}
        <Input
          className={cell}
          value={e.logicalName ?? ''}
          onChange={(v) => set({ logicalName: v.target.value || undefined })}
        />
      </label>
      <label className="block text-xs">
        {t('designer.field.comment')}
        <Textarea
          className="min-h-12"
          value={e.comment ?? ''}
          onChange={(v) => set({ comment: v.target.value || undefined })}
        />
      </label>
      <div className="flex gap-2">
        <label className="flex items-center gap-1 text-xs">
          {t('model.color')}
          <input
            type="color"
            value={e.color ?? '#e5e7eb'}
            onChange={(v) => set({ color: v.target.value })}
          />
        </label>
        {doc.layers.length > 0 && (
          <label className="flex flex-1 items-center gap-1 text-xs">
            {t('model.layer')}
            <Select
              className={cell}
              value={e.layerId ?? ''}
              onChange={(v) => set({ layerId: v.target.value || undefined })}
            >
              <option value="">{t('model.noLayer')}</option>
              {doc.layers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>

      <section>
        <div className="mb-1 flex items-center">
          <h4 className="text-xs font-semibold">{t('designer.tabs.fields')}</h4>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => onChange(addColumn(doc, e.id))}
          >
            <Plus /> {t('model.addColumn')}
          </Button>
        </div>
        <datalist id={typeList}>
          {types.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <div className="space-y-1.5">
          {e.columns.map((c, i) => {
            const patch = (p: Parameters<typeof updateColumn>[3]) =>
              onChange(updateColumn(doc, e.id, c.id, p));
            return (
              <div key={c.id} className="rounded border p-1.5" data-testid="model-column">
                <div className="flex gap-1">
                  <Input
                    aria-label={t('designer.field.name')}
                    className={cell}
                    value={c.name}
                    onChange={(v) => patch({ name: v.target.value })}
                  />
                  <Input
                    aria-label={t('designer.field.type')}
                    className={`${cell} w-28 font-mono`}
                    list={typeList}
                    value={c.dataType}
                    onChange={(v) => patch({ dataType: v.target.value })}
                  />
                  <Input
                    aria-label={t('designer.field.length')}
                    className={`${cell} w-12`}
                    inputMode="numeric"
                    value={c.length ?? c.precision ?? ''}
                    onChange={(v) =>
                      c.precision !== undefined
                        ? patch({ precision: num(v.target.value) })
                        : patch({ length: num(v.target.value) })
                    }
                  />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                  {(
                    [
                      ['primaryKey', 'PK', c.primaryKey],
                      ['notNull', 'NN', !c.nullable],
                      ['autoIncrement', 'AI', c.autoIncrement],
                      ['unique', 'UQ', c.unique],
                    ] as const
                  ).map(([k, short, on]) => (
                    <label
                      key={k}
                      className="flex items-center gap-0.5"
                      title={t(`model.flags.${k}`)}
                    >
                      <input
                        type="checkbox"
                        aria-label={`${c.name} ${t(`model.flags.${k}`)}`}
                        checked={Boolean(on)}
                        onChange={(v) => {
                          const x = v.target.checked;
                          if (k === 'notNull') patch({ nullable: !x });
                          else if (k === 'primaryKey')
                            patch({ primaryKey: x || undefined, nullable: x ? false : c.nullable });
                          else patch({ [k]: x || undefined });
                        }}
                      />
                      {short}
                    </label>
                  ))}
                  <Input
                    aria-label={t('designer.field.default')}
                    placeholder={t('designer.field.default')}
                    className={`${cell} h-6 w-20 flex-1`}
                    value={c.defaultValue ?? ''}
                    onChange={(v) => patch({ defaultValue: v.target.value || undefined })}
                  />
                  <span className="ml-auto flex">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      aria-label={t('designer.moveUp')}
                      disabled={i === 0}
                      onClick={() => onChange(moveColumn(doc, e.id, c.id, -1))}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      aria-label={t('designer.moveDown')}
                      disabled={i === e.columns.length - 1}
                      onClick={() => onChange(moveColumn(doc, e.id, c.id, 1))}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      aria-label={t('model.removeColumn', { name: c.name })}
                      onClick={() => onChange(removeColumn(doc, e.id, c.id))}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <div className="mb-1 flex items-center">
          <h4 className="text-xs font-semibold">{t('designer.tabs.indexes')}</h4>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={!e.columns.length}
            onClick={() =>
              set({
                indexes: [
                  ...e.indexes,
                  {
                    id: newId(),
                    name: `ix_${e.name}_${e.indexes.length + 1}`,
                    columns: [e.columns[0]!.id],
                  },
                ],
              })
            }
          >
            <Plus /> {t('model.addIndex')}
          </Button>
        </div>
        {e.indexes.map((ix, i) => (
          <div key={ix.id} className="mb-1.5 space-y-1 rounded border p-1.5">
            <div className="flex items-center gap-1">
              <Input
                aria-label={t('model.indexName')}
                className={cell}
                value={ix.name}
                onChange={(v) => setIndex(i, { name: v.target.value })}
              />
              <label className="flex items-center gap-0.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={Boolean(ix.unique)}
                  onChange={(v) => setIndex(i, { unique: v.target.checked || undefined })}
                />
                {t('designer.index.unique')}
              </label>
              <Button
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={t('common.delete')}
                onClick={() => set({ indexes: e.indexes.filter((_, k) => k !== i) })}
              >
                <Trash2 />
              </Button>
            </div>
            <select
              multiple
              aria-label={t('model.indexColumns')}
              className="w-full rounded border bg-background text-xs"
              value={ix.columns}
              onChange={(v) => {
                const ids = [...v.target.selectedOptions].map((o) => o.value);
                if (ids.length) setIndex(i, { columns: ids });
              }}
            >
              {e.columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ))}
      </section>

      <Button size="sm" variant="destructive" onClick={onRemove}>
        <Trash2 /> {t('model.removeTable')}
      </Button>
    </div>
  );
}
