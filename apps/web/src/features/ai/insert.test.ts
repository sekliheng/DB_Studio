import { describe, expect, it } from 'vitest';
import { insertionAfter } from './insert';

const apply = (script: string, offset: number, text: string) => {
  const i = insertionAfter(script, offset, text, 'postgres');
  return script.slice(0, i.at) + i.before + text + i.after + script.slice(i.at);
};

describe('insertionAfter', () => {
  it('fills an empty editor with just the statement', () => {
    expect(apply('', 0, 'SELECT 2;')).toBe('SELECT 2;');
  });

  it('ends an open statement first', () => {
    expect(apply('SELECT 1', 3, 'SELECT 2;')).toBe('SELECT 1;\n\nSELECT 2;');
    expect(apply('SELECT 1 -- note', 3, 'SELECT 2;')).toBe('SELECT 1 -- note\n;\n\nSELECT 2;');
  });

  it('keeps the next statement separate', () => {
    expect(apply('SELECT 1; SELECT 3', 3, 'SELECT 2')).toBe('SELECT 1;\n\nSELECT 2\n;\n SELECT 3');
    expect(apply('SELECT 1;\nSELECT 3', 3, 'SELECT 2;')).toBe('SELECT 1;\n\nSELECT 2;\nSELECT 3');
  });
});
