import { describe, expect, it } from 'vitest';
import '@/i18n';
import { reduceMessage, type TabRuntime } from './runtime';
import { layoutPlan } from './plan-layout';
import { snippetText } from './snippets';

const empty: TabRuntime = {
  results: [],
  log: [],
  inTransaction: false,
  panel: 'messages',
  baseOffset: 0,
};
const apply = (t: TabRuntime, msgs: Parameters<typeof reduceMessage>[1][]) =>
  msgs.reduce((acc, m) => ({ ...acc, ...reduceMessage(acc, m) }), t);

describe('query runtime reducer', () => {
  it('builds result sets from streamed messages and switches to the first result', () => {
    const t = apply(empty, [
      { type: 'query.statement', runId: 'r', index: 0, total: 1, sql: 'select 1', offset: 0 },
      {
        type: 'query.columns',
        runId: 'r',
        index: 0,
        columns: [{ name: 'a', dataType: 'int', family: 'number' }],
      },
      { type: 'query.rows', runId: 'r', index: 0, rows: [[1], [2]] },
      { type: 'query.rows', runId: 'r', index: 0, rows: [[3]] },
      {
        type: 'query.statementDone',
        runId: 'r',
        index: 0,
        rowCount: 3,
        truncated: false,
        durationMs: 4,
      },
    ]);
    expect(t.panel).toBe(0);
    expect(t.results[0]).toMatchObject({ rowCount: 3, done: true, rows: [[1], [2], [3]] });
    expect(t.log.at(-1)?.text).toBe('3 rows returned in 4 ms');
  });

  it('places error markers relative to the run selection', () => {
    const t = apply({ ...empty, baseOffset: 100 }, [
      {
        type: 'query.error',
        runId: 'r',
        index: 1,
        offset: 12,
        error: {
          code: 'DB_ERROR',
          message: 'bad column',
          dbError: { message: 'bad column', code: '42703', position: 8, statement: 'select nope' },
        },
      },
    ]);
    expect(t.marker).toEqual({ offset: 112, position: 8, length: 11, message: 'bad column' });
    expect(t.panel).toBe('messages');
    expect(t.log.at(-1)?.text).toBe('[42703] bad column');
  });
});

describe('plan layout', () => {
  it('centres parents over their children', () => {
    const leaf = (id: string) => ({ id, operation: id, details: {}, children: [] });
    const { nodes, edges } = layoutPlan({
      id: 'root',
      operation: 'Join',
      details: {},
      children: [leaf('a'), leaf('b')],
    });
    const x = Object.fromEntries(nodes.map((n) => [n.node.id, n.x]));
    expect(x.root).toBe((x.a! + x.b!) / 2);
    expect(edges).toEqual([
      ['root', 'a'],
      ['root', 'b'],
    ]);
  });
});

describe('snippetText', () => {
  it('strips snippet placeholders', () => {
    expect(snippetText('SELECT ${1:*}\nFROM ${2:table};$0')).toBe('SELECT *\nFROM table;');
  });
});
