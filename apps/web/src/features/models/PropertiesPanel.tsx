import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  CARDINALITIES,
  ENGINE_LABELS,
  type Engine,
  type ModelDocument,
  type ModelRelationship,
} from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, Textarea } from '@/components/ui/form';
import { useDrivers } from '@/features/connections/api';
import { toast } from '@/lib/toast';
import { convertModel } from './api';
import { EntityPanel } from './EntityPanel';
import { newId, updateNote, updateRelationship } from './model-edit';

export type Selection = { kind: 'entity' | 'relationship' | 'note'; id: string };

const FK_ACTIONS = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'] as const;
const cell = 'h-7 px-1.5 text-xs';
/** i18next reads ':' as a namespace separator, so cardinalities get plain keys. */
const CARD_KEY = { '1:1': 'oneToOne', '1:N': 'oneToMany', 'N:M': 'manyToMany' } as const;

/** Right-hand panel: the selected table, relationship or note, or the model itself. */
export function PropertiesPanel(p: {
  name: string;
  onName(n: string): void;
  doc: ModelDocument;
  onChange(d: ModelDocument): void;
  selection?: Selection;
  onSelect(s?: Selection): void;
  onRemove(): void;
}) {
  const { doc, selection } = p;
  const entity = selection?.kind === 'entity' && doc.entities.find((e) => e.id === selection.id);
  const rel =
    selection?.kind === 'relationship' && doc.relationships.find((r) => r.id === selection.id);
  const note = selection?.kind === 'note' && doc.notes.find((n) => n.id === selection.id);
  return (
    <aside className="w-80 shrink-0 overflow-auto border-l bg-panel p-3 text-sm">
      {entity ? (
        <EntityPanel doc={doc} entity={entity} onChange={p.onChange} onRemove={p.onRemove} />
      ) : rel ? (
        <RelationshipPanel doc={doc} rel={rel} onChange={p.onChange} onRemove={p.onRemove} />
      ) : note ? (
        <NotePanel doc={doc} id={note.id} onChange={p.onChange} onRemove={p.onRemove} />
      ) : (
        <ModelPanel name={p.name} onName={p.onName} doc={doc} onChange={p.onChange} />
      )}
    </aside>
  );
}

function ModelPanel({
  name,
  onName,
  doc,
  onChange,
}: {
  name: string;
  onName(n: string): void;
  doc: ModelDocument;
  onChange(d: ModelDocument): void;
}) {
  const { t } = useTranslation();
  const drivers = useDrivers();
  const [error, setError] = useState<unknown>();
  const engines = (drivers.data?.drivers ?? [])
    .filter((d) => d.capabilities.kind === 'sql')
    .map((d) => d.engine);
  const setLayers = (layers: ModelDocument['layers']) => onChange({ ...doc, layers });
  return (
    <div className="space-y-3" data-testid="model-panel">
      <label className="block text-xs">
        {t('model.name')}
        <Input
          aria-label={t('model.name')}
          className={cell}
          value={name}
          onChange={(e) => onName(e.target.value)}
        />
      </label>
      <label className="block text-xs">
        {t('model.engine')}
        <Select
          aria-label={t('model.engine')}
          className={cell}
          value={doc.engine}
          onChange={(e) => {
            const engine = e.target.value as Engine;
            setError(undefined);
            convertModel(doc, engine)
              .then((d) => {
                onChange(d);
                toast.success(t('model.converted', { engine: ENGINE_LABELS[engine] }));
              })
              .catch(setError);
          }}
        >
          {engines.map((x) => (
            <option key={x} value={x}>
              {ENGINE_LABELS[x]}
            </option>
          ))}
        </Select>
        <span className="text-[11px] text-muted-foreground">{t('model.engineHint')}</span>
      </label>
      <ErrorBox error={error} />
      {doc.engine !== 'sqlite' && (
        <label className="block text-xs">
          {t('model.schema')}
          <Input
            className={cell}
            value={doc.schema ?? ''}
            onChange={(e) => onChange({ ...doc, schema: e.target.value || undefined })}
          />
        </label>
      )}
      <p className="text-xs text-muted-foreground">
        {t('model.counts', {
          tables: doc.entities.length,
          relationships: doc.relationships.length,
        })}
      </p>
      <section>
        <div className="mb-1 flex items-center">
          <h4 className="text-xs font-semibold">{t('model.layers')}</h4>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() =>
              setLayers([
                ...doc.layers,
                {
                  id: newId(),
                  name: t('model.layerN', { n: doc.layers.length + 1 }),
                  color: '#dbeafe',
                  visible: true,
                },
              ])
            }
          >
            <Plus /> {t('model.addLayer')}
          </Button>
        </div>
        {doc.layers.map((l, i) => (
          <div key={l.id} className="mb-1 flex items-center gap-1">
            <input
              type="checkbox"
              aria-label={t('model.layerVisible', { name: l.name })}
              checked={l.visible}
              onChange={(e) =>
                setLayers(
                  doc.layers.map((x, k) => (k === i ? { ...x, visible: e.target.checked } : x)),
                )
              }
            />
            <input
              type="color"
              value={l.color ?? '#dbeafe'}
              onChange={(e) =>
                setLayers(doc.layers.map((x, k) => (k === i ? { ...x, color: e.target.value } : x)))
              }
            />
            <Input
              className={cell}
              value={l.name}
              onChange={(e) =>
                setLayers(doc.layers.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))
              }
            />
            <Button
              size="icon"
              variant="ghost"
              className="size-6"
              aria-label={t('common.delete')}
              onClick={() =>
                onChange({
                  ...doc,
                  layers: doc.layers.filter((x) => x.id !== l.id),
                  entities: doc.entities.map((e) =>
                    e.layerId === l.id ? { ...e, layerId: undefined } : e,
                  ),
                  notes: doc.notes.map((n) =>
                    n.layerId === l.id ? { ...n, layerId: undefined } : n,
                  ),
                })
              }
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </section>
      <p className="text-[11px] text-muted-foreground">{t('model.hint')}</p>
    </div>
  );
}

function RelationshipPanel({
  doc,
  rel,
  onChange,
  onRemove,
}: {
  doc: ModelDocument;
  rel: ModelRelationship;
  onChange(d: ModelDocument): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const child = doc.entities.find((e) => e.id === rel.from);
  const parent = doc.entities.find((e) => e.id === rel.to);
  const set = (patch: Partial<ModelRelationship>) =>
    onChange(updateRelationship(doc, rel.id, patch));
  const setPair = (i: number, side: 'from' | 'to', id: string) =>
    set({ columns: rel.columns.map((p, k) => (k === i ? { ...p, [side]: id } : p)) });
  return (
    <div className="space-y-3" data-testid="relationship-panel">
      <p className="text-xs">
        <span className="font-medium">{child?.name}</span> →{' '}
        <span className="font-medium">{parent?.name}</span>
      </p>
      <label className="block text-xs">
        {t('model.relationshipName')}
        <Input
          className={cell}
          value={rel.name ?? ''}
          onChange={(e) => set({ name: e.target.value || undefined })}
        />
      </label>
      <label className="block text-xs">
        {t('model.cardinality')}
        <Select
          aria-label={t('model.cardinality')}
          className={cell}
          value={rel.cardinality}
          onChange={(e) => set({ cardinality: e.target.value as ModelRelationship['cardinality'] })}
        >
          {CARDINALITIES.map((c) => (
            <option key={c} value={c}>
              {t(`model.cardinalities.${CARD_KEY[c]}`)}
            </option>
          ))}
        </Select>
      </label>
      {rel.cardinality === 'N:M' ? (
        <p className="text-[11px] text-muted-foreground">{t('model.junctionHint')}</p>
      ) : (
        <section>
          <div className="mb-1 flex items-center">
            <h4 className="text-xs font-semibold">{t('model.columnPairs')}</h4>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              disabled={!child?.columns.length || !parent?.columns.length}
              onClick={() =>
                set({
                  columns: [
                    ...rel.columns,
                    { from: child!.columns[0]!.id, to: parent!.columns[0]!.id },
                  ],
                })
              }
            >
              <Plus />
            </Button>
          </div>
          {rel.columns.map((pair, i) => (
            <div key={i} className="mb-1 flex items-center gap-1">
              <Select
                className={cell}
                value={pair.from}
                onChange={(e) => setPair(i, 'from', e.target.value)}
              >
                {child?.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              →
              <Select
                className={cell}
                value={pair.to}
                onChange={(e) => setPair(i, 'to', e.target.value)}
              >
                {parent?.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Button
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={t('common.delete')}
                onClick={() => set({ columns: rel.columns.filter((_, k) => k !== i) })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </section>
      )}
      {(['onDelete', 'onUpdate'] as const).map((k) => (
        <label key={k} className="block text-xs">
          {t(`designer.fk.${k}`)}
          <Select
            className={cell}
            value={rel[k] ?? ''}
            onChange={(e) =>
              set({ [k]: (e.target.value || undefined) as ModelRelationship[typeof k] })
            }
          >
            <option value="">{t('model.engineDefault')}</option>
            {FK_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
        </label>
      ))}
      <Button size="sm" variant="destructive" onClick={onRemove}>
        <Trash2 /> {t('model.removeRelationship')}
      </Button>
    </div>
  );
}

function NotePanel({
  doc,
  id,
  onChange,
  onRemove,
}: {
  doc: ModelDocument;
  id: string;
  onChange(d: ModelDocument): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const note = doc.notes.find((n) => n.id === id)!;
  return (
    <div className="space-y-3">
      <label className="block text-xs">
        {t('model.noteText')}
        <Textarea
          aria-label={t('model.noteText')}
          className="min-h-32 font-sans"
          value={note.text}
          onChange={(e) => onChange(updateNote(doc, id, { text: e.target.value }))}
        />
      </label>
      <label className="flex items-center gap-2 text-xs">
        {t('model.color')}
        <input
          type="color"
          value={note.color ?? '#fef3c7'}
          onChange={(e) => onChange(updateNote(doc, id, { color: e.target.value }))}
        />
      </label>
      <Button size="sm" variant="destructive" onClick={onRemove}>
        <Trash2 /> {t('model.removeNote')}
      </Button>
    </div>
  );
}
