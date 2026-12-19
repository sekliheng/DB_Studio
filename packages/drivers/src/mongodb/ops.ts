import type {
  AnyBulkWriteOperation,
  BSON,
  Collection,
  FindCursor,
  AggregationCursor,
} from 'mongodb';
import { MongoBulkWriteError } from 'mongodb';
import {
  formatMongo,
  type MongoChange,
  type MongoDoc,
  type MongoDocs,
  type MongoRef,
} from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import type { DriverSession, MongoOps } from '../types.js';
import { toMongoError, type MongoSession } from './session.js';
import {
  canonical,
  changedFields,
  FieldCounter,
  keepTypes,
  relax,
  same,
  toBson,
} from './values.js';

type Doc = Record<string, unknown>;

/** Stop reading a page past this size: documents can be 16 MB each. */
const MAX_PAGE_BYTES = 20 * 1024 * 1024;
/** Keep BSON number wrappers, so 5.0 and NumberLong(5) are told apart from 5. */
const RAW = { promoteValues: false, promoteLongs: false } as const;

const WRITE_STAGES = ['$out', '$merge'];

async function page(
  cursor: FindCursor<BSON.Document> | AggregationCursor<BSON.Document>,
  limit: number,
  withId: boolean,
): Promise<Omit<MongoDocs, 'durationMs'>> {
  const docs: MongoDoc[] = [];
  let bytes = 0;
  try {
    for await (const d of cursor) {
      if (docs.length === limit || bytes > MAX_PAGE_BYTES) return { docs, hasMore: true };
      const c = canonical(d) as Doc;
      bytes += JSON.stringify(c).length;
      docs.push({
        ...(withId && '_id' in c ? { id: JSON.stringify({ _id: c._id }) } : {}),
        doc: relax(c) as Doc,
      });
    }
    return { docs, hasMore: false };
  } finally {
    await cursor.close();
  }
}

const idFilter = (id: string): BSON.Document => {
  let v: unknown;
  try {
    v = JSON.parse(id);
  } catch {
    v = undefined;
  }
  if (typeof v !== 'object' || v === null || Object.keys(v).join() !== '_id')
    throw new DriverError({ message: 'Invalid document id', code: 'INVALID' });
  return toBson(v as Doc);
};

const show = (v: unknown) => formatMongo(v, 0);
const coll = (ref: MongoRef) => `db.getCollection(${JSON.stringify(ref.collection)})`;

/** The edit as it will run. The stored types are known only when it is applied. */
function updateShell(c: Extract<MongoChange, { kind: 'update' }>): string {
  const f = changedFields(c.before, c.after);
  const id = formatMongo(relax(JSON.parse(c.id)), 0);
  if (f.replace) return `${coll(c)}.replaceOne(${id}, ${formatMongo(c.after)})`;
  const update = {
    ...(Object.keys(f.set).length ? { $set: f.set } : {}),
    ...(f.unset.length ? { $unset: Object.fromEntries(f.unset.map((k) => [k, ''])) } : {}),
  };
  if (!Object.keys(update).length)
    throw new DriverError({ message: 'Nothing was changed.', code: 'INVALID' });
  return `${coll(c)}.updateOne(${id}, ${formatMongo(update)})`;
}

const conflict = () =>
  new DriverError({
    message: 'The document was changed or deleted by someone else. Reload it and try again.',
    code: 'ROW_CONFLICT',
  });

async function applyUpdate(
  collection: Collection,
  c: Extract<MongoChange, { kind: 'update' }>,
): Promise<number> {
  const filter = idFilter(c.id);
  const current = await collection.findOne(filter, RAW);
  if (!current) throw conflict();
  const stored = canonical(current) as Doc;
  if (!same(relax(stored), c.before)) throw conflict();
  if (!same(c.before._id, c.after._id))
    throw new DriverError({ message: 'The _id of a document cannot change.', code: 'INVALID' });
  const f = changedFields(c.before, c.after);
  if (f.replace) {
    // Unchanged fields keep their stored value exactly.
    const next: Doc = {};
    for (const [k, v] of Object.entries(c.after))
      next[k] = same(v, c.before[k]) ? stored[k] : keepTypes(v, stored[k]);
    const r = await collection.replaceOne(filter, toBson(next));
    return r.matchedCount;
  }
  // Also match the old values of the changed fields, so a write in between is not lost.
  const guard: Doc = {};
  for (const k of [...Object.keys(f.set), ...f.unset])
    guard[k] = Object.hasOwn(stored, k) ? { $eq: stored[k] } : { $exists: false };
  const set = Object.fromEntries(
    Object.entries(f.set).map(([k, v]) => [k, keepTypes(v, stored[k])]),
  );
  const r = await collection.updateOne(
    { $and: [filter, toBson(guard)] },
    {
      ...(Object.keys(set).length ? { $set: toBson(set) } : {}),
      ...(f.unset.length ? { $unset: Object.fromEntries(f.unset.map((k) => [k, ''])) } : {}),
    },
  );
  if (!r.matchedCount) throw conflict();
  return r.matchedCount;
}

export function mongoOps(as: (s: DriverSession) => MongoSession): MongoOps {
  const at = (s: DriverSession, ref: MongoRef) =>
    as(s).client.db(ref.database).collection(ref.collection);
  /** Wrap every call so errors come out as DriverError. */
  const guard =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      try {
        return await fn(...a);
      } catch (err) {
        throw toMongoError(err);
      }
    };
  const timed = async (read: () => Promise<Omit<MongoDocs, 'durationMs'>>): Promise<MongoDocs> => {
    const started = performance.now();
    return { ...(await read()), durationMs: performance.now() - started };
  };

  return {
    queryText: (q) =>
      'pipeline' in q
        ? `${coll(q)}.aggregate(${formatMongo(q.pipeline)})`
        : `${coll(q)}.find(${show(q.filter)}${q.projection ? `, ${show(q.projection)}` : ''})${
            q.sort ? `.sort(${show(q.sort)})` : ''
          }${q.skip ? `.skip(${q.skip})` : ''}.limit(${q.limit})`,

    find: guard((s, q) =>
      timed(() =>
        page(
          at(s, q).find(toBson(q.filter), {
            ...RAW,
            projection: q.projection && toBson(q.projection),
            sort: q.sort && (toBson(q.sort) as Record<string, 1 | -1>),
            skip: q.skip,
            limit: q.limit + 1,
            maxTimeMS: as(s).maxTimeMS,
          }),
          q.limit,
          true,
        ),
      ),
    ),

    count: guard(async (s, q) =>
      Object.keys(q.filter).length
        ? at(s, q).countDocuments(toBson(q.filter), { maxTimeMS: as(s).maxTimeMS })
        : at(s, q).estimatedDocumentCount({ maxTimeMS: as(s).maxTimeMS }),
    ),

    pipelineWrites: (pipeline) =>
      pipeline.some((st) => Object.keys(st).some((k) => WRITE_STAGES.includes(k))),

    aggregate: guard((s, q) => {
      const pipeline = q.pipeline.map(toBson);
      const writes = q.pipeline.some((st) => Object.keys(st).some((k) => WRITE_STAGES.includes(k)));
      // $out and $merge must be the last stage.
      if (!writes) pipeline.push({ $limit: q.limit + 1 });
      return timed(() =>
        page(
          at(s, q).aggregate(pipeline, { ...RAW, maxTimeMS: as(s).maxTimeMS, allowDiskUse: true }),
          q.limit,
          false,
        ),
      );
    }),

    listIndexes: guard(async (s, ref) => {
      const c = at(s, ref);
      const indexes = await c.listIndexes().toArray();
      // Sizes and usage need extra privileges; the list works without them.
      const sizes = await c
        .aggregate([{ $collStats: { storageStats: {} } }])
        .next()
        .then((r) => (r?.storageStats?.indexSizes ?? {}) as Record<string, number>)
        .catch(() => ({}) as Record<string, number>);
      const usage = await c
        .aggregate([{ $indexStats: {} }])
        .toArray()
        .then((rows) => new Map(rows.map((r) => [String(r.name), Number(r.accesses?.ops ?? 0)])))
        .catch(() => new Map<string, number>());
      return indexes.map((i) => ({
        name: String(i.name),
        keys: relax(canonical(i.key)) as Doc,
        unique: Boolean(i.unique) || i.name === '_id_',
        sparse: Boolean(i.sparse),
        expireAfterSeconds: i.expireAfterSeconds as number | undefined,
        partialFilterExpression:
          i.partialFilterExpression && (relax(canonical(i.partialFilterExpression)) as Doc),
        sizeBytes: sizes[String(i.name)],
        accesses: usage.get(String(i.name)),
      }));
    }),

    analyze: guard(async (s, ref, sample) => {
      const counter = new FieldCounter();
      let sampled = 0;
      const cursor = at(s, ref).aggregate([{ $sample: { size: sample } }], {
        ...RAW,
        maxTimeMS: as(s).maxTimeMS,
        allowDiskUse: true,
      });
      for await (const d of cursor) {
        counter.add(canonical(d) as Doc);
        sampled++;
      }
      return { sampled, fields: counter.result() };
    }),

    async *documents(s, q) {
      const cursor = at(s, q).find(toBson(q.filter), {
        ...RAW,
        sort: q.sort && (toBson(q.sort) as Record<string, 1 | -1>),
        batchSize: 500,
      });
      try {
        for await (const d of cursor) yield canonical(d) as Doc;
      } catch (err) {
        throw toMongoError(err);
      } finally {
        await cursor.close();
      }
    },

    insertBatch: guard(async (s, ref, docs) => {
      const ops: AnyBulkWriteOperation[] = docs.map((d) => ({
        insertOne: { document: toBson(d) },
      }));
      try {
        const r = await at(s, ref).bulkWrite(ops, { ordered: false });
        return { inserted: r.insertedCount, errors: [] };
      } catch (err) {
        if (!(err instanceof MongoBulkWriteError)) throw err;
        const errors = Array.isArray(err.writeErrors) ? err.writeErrors : [err.writeErrors];
        return { inserted: err.insertedCount, errors: errors.map((e) => e.errmsg ?? err.message) };
      }
    }),

    buildChange(c) {
      switch (c.kind) {
        case 'insert':
          return c.docs.length === 1
            ? [`${coll(c)}.insertOne(${formatMongo(c.docs[0])})`]
            : [`${coll(c)}.insertMany(${formatMongo(c.docs)})`];
        case 'update':
          idFilter(c.id);
          return [updateShell(c)];
        case 'delete': {
          const ids = c.ids.map((id) => (relax(canonical(idFilter(id))) as Doc)._id);
          return [
            ids.length === 1
              ? `${coll(c)}.deleteOne(${show({ _id: ids[0] })})`
              : `${coll(c)}.deleteMany(${show({ _id: { $in: ids } })})`,
          ];
        }
        case 'createIndex':
          return [
            `${coll(c)}.createIndex(${show(c.keys)}${
              Object.values(c.options).some((v) => v !== undefined)
                ? `, ${show(JSON.parse(JSON.stringify(c.options)))}`
                : ''
            })`,
          ];
        case 'dropIndex':
          return [`${coll(c)}.dropIndex(${JSON.stringify(c.name)})`];
        case 'createCollection':
          return [`db.createCollection(${JSON.stringify(c.collection)})`];
        case 'dropCollection':
          return [`${coll(c)}.drop()`];
      }
    },

    applyChange: guard(async (s, c) => {
      const collection = at(s, c);
      switch (c.kind) {
        case 'insert':
          return (await collection.insertMany(c.docs.map(toBson))).insertedCount;
        case 'update':
          return applyUpdate(collection, c);
        case 'delete': {
          const ids = c.ids.map((id) => idFilter(id)._id as unknown);
          return (await collection.deleteMany({ _id: { $in: ids } } as BSON.Document)).deletedCount;
        }
        case 'createIndex': {
          if (!Object.keys(c.keys).length)
            throw new DriverError({ message: 'An index needs a field.', code: 'INVALID' });
          const { partialFilterExpression: partial, ...rest } = c.options;
          await collection.createIndex(relax(c.keys) as Record<string, 1 | -1>, {
            ...(JSON.parse(JSON.stringify(rest)) as object),
            ...(partial ? { partialFilterExpression: toBson(partial) } : {}),
          });
          return 1;
        }
        case 'dropIndex':
          await collection.dropIndex(c.name);
          return 1;
        case 'createCollection':
          await as(s).client.db(c.database).createCollection(c.collection);
          return 1;
        case 'dropCollection':
          return (await collection.drop()) ? 1 : 0;
      }
    }),
  };
}
