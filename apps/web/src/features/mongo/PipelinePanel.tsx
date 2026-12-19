import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Copy, Eye, Play, Plus, Trash2 } from 'lucide-react';
import { formatMongo, parseMongo, type MongoDocs } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/form';
import { ApiRequestError } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { useWorkspace } from '@/stores/workspace';
import type { MongoTabState, StageState } from './actions';
import { aggregate } from './api';
import { DocViews, ModePicker } from './DocViews';
import type { DocMode } from './text';

/** Stages offered, with a starting body. */
const STAGES: Record<string, string> = {
  $match: '{ field: "value" }',
  $project: '{ field: 1 }',
  $group: '{ _id: "$field", count: { $sum: 1 } }',
  $sort: '{ field: -1 }',
  $limit: '10',
  $skip: '10',
  $unwind: '"$field"',
  $lookup: '{ from: "other", localField: "field", foreignField: "_id", as: "joined" }',
  $addFields: '{ total: { $add: ["$a", "$b"] } }',
  $count: '"count"',
  $sortByCount: '"$field"',
  $bucket: '{ groupBy: "$field", boundaries: [0, 10, 100], default: "other" }',
  $facet: '{ first: [{ $limit: 5 }] }',
  $replaceRoot: '{ newRoot: "$field" }',
  $sample: '{ size: 10 }',
  $unionWith: '{ coll: "other" }',
  $setWindowFields: '{ sortBy: { field: 1 }, output: { n: { $documentNumber: {} } } }',
  $unset: '"field"',
  $out: '"new_collection"',
  $merge: '{ into: "other" }',
};
const WRITES = ['$out', '$merge'];
const PREVIEW_DOCS = 10;

const newStage = (op: string): StageState => ({
  id: crypto.randomUUID().slice(0, 8),
  op,
  body: STAGES[op] ?? '{}',
});

type Result = { title: string; data: MongoDocs };

/** Aggregation pipeline builder: ordered stages, a preview after any stage, and the result. */
export function PipelinePanel({ tabId, state }: { tabId: string; state: MongoTabState }) {
  const { t } = useTranslation();
  const { connectionId, database, collection } = state;
  const [stages, setStagesState] = useState<StageState[]>(state.stages ?? [newStage('$match')]);
  const [adding, setAdding] = useState('$match');
  const [mode, setMode] = useState<DocMode>('json');
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Record<string, unknown>[]>();

  const setStages = (next: StageState[]) => {
    setStagesState(next);
    useWorkspace.getState().updateTab(tabId, { state: { stages: next } });
  };
  const patch = (id: string, p: Partial<StageState>) =>
    setStages(stages.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const move = (i: number, by: number) => {
    const next = [...stages];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    setStages(next);
  };

  /** The enabled stages as a pipeline; throws naming the stage that does not parse. */
  const build = (upTo = stages.length) =>
    stages.slice(0, upTo).flatMap((s, i) => {
      if (s.off) return [];
      try {
        return [{ [s.op]: parseMongo(s.body) }];
      } catch (e) {
        throw new Error(
          t('mongo.stageError', { number: i + 1, op: s.op, message: (e as Error).message }),
          { cause: e },
        );
      }
    });
  const run = async (opts: { upTo?: number; confirmed?: boolean } = {}) => {
    setError(undefined);
    let pipeline: Record<string, unknown>[];
    try {
      pipeline = build(opts.upTo);
    } catch (e) {
      setError(e);
      return;
    }
    const preview = opts.upTo !== undefined;
    // A preview never writes: $out and $merge are left out.
    if (preview) pipeline = pipeline.filter((s) => !WRITES.includes(Object.keys(s)[0]!));
    else if (!opts.confirmed && pipeline.some((s) => WRITES.includes(Object.keys(s)[0]!))) {
      setConfirm(pipeline);
      return;
    }
    setBusy(true);
    try {
      const data = await aggregate(connectionId, {
        database,
        collection,
        pipeline,
        limit: preview ? PREVIEW_DOCS : 100,
        confirm: opts.confirmed,
      });
      setConfirm(undefined);
      setResult({
        title: preview
          ? t('mongo.afterStage', { number: opts.upTo, op: stages[opts.upTo! - 1]!.op })
          : t('mongo.result'),
        data,
      });
    } catch (e) {
      setError(e);
      if (!(e instanceof ApiRequestError)) setConfirm(undefined);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => {
    try {
      void copyText(
        `db.getCollection(${JSON.stringify(collection)}).aggregate(${formatMongo(build())})`,
        t('mongo.copied'),
      );
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      <section
        aria-label={t('mongo.stages')}
        className="flex w-2/5 min-w-72 max-w-lg shrink-0 flex-col border-r bg-panel"
      >
        <ol className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
          {stages.map((s, i) => (
            <li
              key={s.id}
              data-testid="pipeline-stage"
              className={`rounded-md border bg-background p-2 ${s.off ? 'opacity-60' : ''}`}
            >
              <div className="mb-1.5 flex items-center gap-1">
                <input
                  type="checkbox"
                  aria-label={t('mongo.stageOn', { number: i + 1 })}
                  checked={!s.off}
                  onChange={(e) => patch(s.id, { off: !e.target.checked })}
                />
                <span className="w-4 text-center text-xs text-muted-foreground">{i + 1}</span>
                <Select
                  aria-label={t('mongo.stageType', { number: i + 1 })}
                  className="h-7 w-36 font-mono text-xs"
                  value={s.op}
                  onChange={(e) =>
                    // Keep a body that was typed; replace an untouched example.
                    patch(s.id, {
                      op: e.target.value,
                      body: s.body === STAGES[s.op] ? STAGES[e.target.value]! : s.body,
                    })
                  }
                >
                  {Object.keys(STAGES).map((op) => (
                    <option key={op}>{op}</option>
                  ))}
                </Select>
                <span className="ml-auto" />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('mongo.previewStage', { number: i + 1 })}
                  title={t('mongo.previewStage', { number: i + 1 })}
                  disabled={busy || s.off}
                  onClick={() => void run({ upTo: i + 1 })}
                >
                  <Eye />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('mongo.moveUp', { number: i + 1 })}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('mongo.moveDown', { number: i + 1 })}
                  disabled={i === stages.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('mongo.removeStage', { number: i + 1 })}
                  onClick={() => setStages(stages.filter((x) => x.id !== s.id))}
                >
                  <Trash2 />
                </Button>
              </div>
              <Textarea
                aria-label={t('mongo.stageBody', { number: i + 1 })}
                className="min-h-16"
                rows={Math.min(12, s.body.split('\n').length + 1)}
                spellCheck={false}
                value={s.body}
                onChange={(e) => patch(s.id, { body: e.target.value })}
              />
            </li>
          ))}
          <li className="flex gap-1">
            <Select
              aria-label={t('mongo.newStage')}
              className="h-7 flex-1 font-mono text-xs"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
            >
              {Object.keys(STAGES).map((op) => (
                <option key={op}>{op}</option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setStages([...stages, newStage(adding)])}
            >
              <Plus /> {t('mongo.addStage')}
            </Button>
          </li>
        </ol>
      </section>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1">
          <Button size="sm" disabled={busy} onClick={() => void run()}>
            <Play /> {t('mongo.run')}
          </Button>
          <Button size="sm" variant="ghost" onClick={copy}>
            <Copy /> {t('mongo.copyPipeline')}
          </Button>
          <span className="ml-auto text-xs text-muted-foreground" data-testid="pipeline-result">
            {result &&
              t('mongo.resultInfo', {
                title: result.title,
                count: result.data.docs.length,
                more: result.data.hasMore ? '+' : '',
                ms: Math.round(result.data.durationMs),
              })}
          </span>
          <ModePicker mode={mode} onChange={setMode} />
        </div>
        {error !== undefined && !confirm && <ErrorBox error={error} className="m-3" />}
        <div className="min-h-0 flex-1 overflow-auto">
          {result ? (
            <DocViews docs={result.data.docs} mode={mode} />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">{t('mongo.pipelineHint')}</p>
          )}
        </div>
      </div>
      {confirm && (
        <SqlPreviewDialog
          title={t('mongo.pipelineWrites')}
          description={t('mongo.pipelineWritesHint')}
          statements={[
            `db.getCollection(${JSON.stringify(collection)}).aggregate(${formatMongo(confirm)})`,
          ]}
          confirmLabel={t('mongo.run')}
          destructive
          pending={busy}
          error={error}
          onClose={() => {
            setConfirm(undefined);
            setError(undefined);
          }}
          onConfirm={() => void run({ confirmed: true })}
        />
      )}
    </div>
  );
}
