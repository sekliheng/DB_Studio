import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import type { SyncObjectType } from '@dbstudio/shared';

/** Comment markers in a backup script (see backup.ts). */
export const BACKUP_MARK = '@dbstudio:backup ';
export const OBJECT_MARK = '@dbstudio:object ';

export interface BackupHeader {
  version: 1;
  engine: string;
  connection: string;
  database?: string;
  schema?: string;
  includeData: boolean;
  createdAt: string;
}

export interface SectionMark {
  type: SyncObjectType;
  name: string;
  /** create: the object; data: a table's rows; constraints: a table's foreign keys. */
  part: 'create' | 'data' | 'constraints';
}

/**
 * Reads a gzipped backup script line by line and hands each section's text to `onText` in
 * pieces (`final` on the last piece of the section). Text before the first section is skipped.
 */
export async function readSections(
  path: string,
  onText: (mark: SectionMark, text: string, final: boolean) => Promise<void>,
  opts: { signal?: AbortSignal; pieceBytes?: number } = {},
): Promise<void> {
  const limit = opts.pieceBytes ?? 1024 * 1024;
  const lines = createInterface({
    input: createReadStream(path).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  let mark: SectionMark | undefined;
  let buf: string[] = [];
  let size = 0;
  const end = async () => {
    if (mark) await onText(mark, buf.join('\n'), true);
    buf = [];
    size = 0;
  };
  try {
    for await (const line of lines) {
      if (opts.signal?.aborted) break;
      if (line.startsWith(`-- ${OBJECT_MARK}`)) {
        await end();
        mark = JSON.parse(line.slice(3 + OBJECT_MARK.length)) as SectionMark;
        continue;
      }
      if (!mark) continue;
      buf.push(line);
      size += line.length + 1;
      if (size >= limit) {
        await onText(mark, `${buf.join('\n')}\n`, false);
        buf = [];
        size = 0;
      }
    }
    await end();
  } finally {
    lines.close();
  }
}
