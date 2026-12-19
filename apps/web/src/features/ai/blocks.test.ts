import { describe, expect, it } from 'vitest';
import { answerParts } from './blocks';

describe('answerParts', () => {
  it('separates text from code blocks', () => {
    expect(answerParts('Try this:\n\n```sql\nSELECT 1;\n```\nDone.')).toEqual([
      { kind: 'text', text: 'Try this:', closed: true },
      { kind: 'code', text: 'SELECT 1;', closed: true },
      { kind: 'text', text: 'Done.', closed: true },
    ]);
  });

  it('marks a block that is still being written', () => {
    expect(answerParts('```sql\nDELETE FROM t')).toEqual([
      { kind: 'code', text: 'DELETE FROM t', closed: false },
    ]);
  });
});
