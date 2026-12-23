import { parseMongo, type MongoDoc } from '@dbstudio/shared';

export type Doc = Record<string, unknown>;

/** Ways to look at documents. */
export const DOC_MODES = ['grid', 'tree', 'json'] as const;
export type DocMode = (typeof DOC_MODES)[number];

/** Text of a query part as an object; braces may be left out. Empty text is `undefined`. */
export function parsePart(text: string): Doc | undefined {
  const s = text.trim();
  if (!s) return undefined;
  const v = parseMongo(s.startsWith('{') ? s : `{ ${s} }`);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('Expected { … }');
  return v as Doc;
}

/** Text of one document (for the editor). */
export function parseDoc(text: string): Doc {
  const v = parsePart(text);
  if (!v) throw new Error('Expected { … }');
  return v;
}

/** Documents typed for an insert: one, or an array of them. */
export function parseDocs(text: string): Doc[] {
  const v = parseMongo(text);
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || list.some((d) => typeof d !== 'object' || d === null || Array.isArray(d)))
    throw new Error('Expected a document { … } or an array of documents');
  return list as Doc[];
}

/** Every top-level field of a page, in order of appearance. */
export function columnsOf(docs: MongoDoc[]): string[] {
  return [...new Set(docs.flatMap((d) => Object.keys(d.doc)))];
}
