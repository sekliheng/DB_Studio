/**
 * Split JSON text into its documents: one array of objects, one object per line, or objects that
 * simply follow each other. Works on chunks, so files of any size stream through. Yields the text
 * of each top-level object (shell syntax such as ObjectId("…") is fine: only brackets and strings
 * are looked at).
 */
export async function* splitDocuments(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let buf = '';
  let depth = 0;
  let quote = '';
  let escaped = false;
  let inArray = false;
  let first = true;
  for await (const chunk of chunks) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]!;
      if (quote) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === quote) quote = '';
        continue;
      }
      if (depth === 0) {
        if (c === '{') {
          depth = 1;
          start = i;
          first = false;
        } else if (c === '[' && first) {
          inArray = true;
          first = false;
        } else if (c === ']' && inArray) inArray = false;
        else if (!/[\s,\ufeff]/.test(c)) throw new Error(`Expected a document but found "${c}"`);
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) {
        yield buf + chunk.slice(start, i + 1);
        buf = '';
      }
    }
    if (depth > 0) {
      buf += chunk.slice(start);
      // MongoDB documents are at most 16 MB; anything longer is not a list of documents.
      if (buf.length > 64 * 1024 * 1024) throw new Error('A document is too large');
    }
  }
  if (depth > 0) throw new Error('The file ends inside a document');
}
