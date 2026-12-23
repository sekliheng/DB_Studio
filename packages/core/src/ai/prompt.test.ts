import { describe, expect, it } from 'vitest';
import type { CompletionTable } from '@dbstudio/shared';
import { schemaText, taskText } from './prompt.js';

const table = (name: string): CompletionTable =>
  ({
    name,
    type: 'table',
    columns: Array.from({ length: 10 }, (_, i) => ({ name: `col_${i}`, dataType: 'integer' })),
  }) as unknown as CompletionTable;

describe('assistant prompt', () => {
  it('keeps the tables a question mentions when the schema is too large', () => {
    const tables = Array.from({ length: 100 }, (_, i) => table(`t${i}`));
    expect(schemaText(tables.slice(0, 2), '').partial).toBe(false);
    const { text, partial } = schemaText(tables, 'Why is T97 slow?', 3000);
    expect(partial).toBe(true);
    expect(text.length).toBeLessThan(3500);
    expect(text).toContain('t97(col_0 integer');
    expect(text).not.toContain('t96(');
    expect(text).toContain('t96');
  });

  it('builds each task', () => {
    expect(taskText('optimize', 'SELECT 1', '', 'Seq Scan')).toMatch(/SELECT 1[^]*Seq Scan/);
    expect(taskText('write', '', 'count rows')).toBe('Write SQL for this request:\n\ncount rows');
  });
});
