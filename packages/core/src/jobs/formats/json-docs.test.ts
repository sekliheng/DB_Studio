import { describe, expect, it } from 'vitest';
import { splitDocuments } from './json-docs.js';

async function split(text: string, size = 3) {
  const out: string[] = [];
  const chunks = (async function* () {
    for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
  })();
  for await (const d of splitDocuments(chunks)) out.push(d);
  return out;
}

describe('splitDocuments', () => {
  it.each([1, 3, 1000])('splits arrays, lines and runs of documents (chunks of %i)', async (n) => {
    const docs = ['{"a":[1,{"b":"}\\"]"}]}', "{_id:ObjectId('x')}", '{}'];
    expect(await split(`[${docs.join(',\n')}]`, n)).toEqual(docs);
    expect(await split(`\ufeff${docs.join('\n')}\n`, n)).toEqual(docs);
    expect(await split(docs.join(''), n)).toEqual(docs);
    expect(await split('[]', n)).toEqual([]);
  });
  it('rejects text that is not documents, and cut files', async () => {
    await expect(split('a,b\n1,2')).rejects.toThrow(/found "a"/);
    await expect(split('[1,2]')).rejects.toThrow(/found "1"/);
    await expect(split('[{"a":1')).rejects.toThrow(/ends inside/);
  });
});
