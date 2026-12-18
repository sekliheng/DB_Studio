import yauzl from 'yauzl';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_m, e: string) => ENTITIES[e] ?? _m);

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]!] = unescapeXml(m[2]!);
  return out;
}

/** Read small zip entries by name (the workbook part and its relationships). */
function readEntries(path: string, names: Set<string>): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error('Not a zip file'));
      const found = new Map<string, string>();
      zip.on('entry', (entry: yauzl.Entry) => {
        if (!names.has(entry.fileName) || entry.uncompressedSize > 20 * 1024 * 1024) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e ?? new Error('Unreadable zip entry'));
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('error', reject);
          stream.on('end', () => {
            found.set(entry.fileName, Buffer.concat(chunks).toString('utf8'));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(found));
      zip.on('error', reject);
      zip.readEntry();
    });
  });
}

/**
 * The sheets of an .xlsx file in workbook order, with the number of each sheet's part
 * (`xl/worksheets/sheet<N>.xml`). Streaming readers only learn names when the workbook part comes
 * first in the zip, which many writers do not guarantee.
 */
export async function xlsxSheets(path: string): Promise<{ name: string; part: string }[]> {
  const parts = await readEntries(path, new Set(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']));
  const wb = parts.get('xl/workbook.xml') ?? '';
  const rels = parts.get('xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const part = /sheet(\d+)\.xml$/.exec(a.Target ?? '')?.[1];
    if (a.Id && part) targets.set(a.Id, part);
  }
  const sheets: { name: string; part: string }[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const part = targets.get(a['r:id'] ?? '');
    if (a.name && part) sheets.push({ name: a.name, part });
  }
  return sheets;
}
