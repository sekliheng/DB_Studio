import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { OBJECT_MARK, readSections, type SectionMark } from './backup-format.js';

const dir = mkdtempSync(join(tmpdir(), 'treedb-backup-format-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function sections(script: string) {
  const file = join(dir, `${Math.random()}.sql.gz`);
  writeFileSync(file, gzipSync(script));
  const out: [string, string][] = [];
  await readSections(file, async (mark: SectionMark, text) => {
    out.push([mark.name, text.trim()]);
  });
  return out;
}

describe('readSections', () => {
  it('reads TreeDB backups and backups made before the rename', async () => {
    const mark = (prefix: string, name: string) =>
      `-- ${prefix}${JSON.stringify({ type: 'table', name, part: 'create' })}`;
    const script = [
      '-- header',
      mark(OBJECT_MARK, 'a'),
      'CREATE TABLE a (id int);',
      mark('@dbstudio:object ', 'b'),
      'CREATE TABLE b (id int);',
    ].join('\n');
    expect(await sections(script)).toEqual([
      ['a', 'CREATE TABLE a (id int);'],
      ['b', 'CREATE TABLE b (id int);'],
    ]);
  });
});
