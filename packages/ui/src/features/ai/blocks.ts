export interface AnswerPart {
  kind: 'text' | 'code';
  text: string;
  /** False while a code block is still being written. */
  closed: boolean;
}

/** Splits an answer into plain text and fenced code blocks. */
export function answerParts(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const add = (kind: AnswerPart['kind'], lines: string[], closed = true) => {
    const text = lines.join('\n').replace(/^\n+|\s+$/g, '');
    if (text) parts.push({ kind, text, closed });
  };
  let lines: string[] = [];
  let inCode = false;
  for (const line of answer.split('\n')) {
    if (!/^\s*```/.test(line)) {
      lines.push(line);
      continue;
    }
    add(inCode ? 'code' : 'text', lines);
    lines = [];
    inCode = !inCode;
  }
  add(inCode ? 'code' : 'text', lines, !inCode);
  return parts;
}
