import { describe, expect, it } from 'vitest';
import { sanitizeReleaseNotes } from './sanitize';

describe('sanitizeReleaseNotes', () => {
  it('keeps headings, lists, emphasis, code and https links', () => {
    const html =
      '<h2>Fixed</h2><ul><li><strong>Paste</strong> in <code>grid</code></li></ul><p><a href="https://github.com/sekliheng/TreeDB">repo</a></p>';
    expect(sanitizeReleaseNotes(html)).toBe(
      '<h2>Fixed</h2><ul><li><strong>Paste</strong> in <code>grid</code></li></ul><p><a href="https://github.com/sekliheng/TreeDB" target="_blank" rel="noreferrer noopener">repo</a></p>',
    );
  });

  it('drops scripts, images, styles, event handlers and non-https links', () => {
    const html =
      '<p onclick="alert(1)" style="color:red">hi<script>alert(1)</script><img src=x onerror="alert(2)"></p><a href="javascript:alert(3)">x</a><a href="http://example.com">y</a><div><span>kept</span></div>';
    const out = sanitizeReleaseNotes(html);
    expect(out).toBe('<p>hi</p><a>x</a><a>y</a>kept');
    expect(out).not.toMatch(/script|onerror|onclick|javascript|style|img/);
  });
});
