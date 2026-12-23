// Release notes for a desktop release: the CHANGELOG section of the version, the logo and a
// download table. Usage: node scripts/release-notes.mjs 2.0.0 [signed]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const version = process.argv[2];
const signed = process.argv[3] === 'signed';
if (!version) throw new Error('usage: release-notes.mjs <version>');

const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const start = changelog.indexOf(`## v${version}`);
if (start < 0) throw new Error(`CHANGELOG.md has no "## v${version}" section`);
const rest = changelog.slice(start).split('\n').slice(1);
const end = rest.findIndex((l) => l.startsWith('## '));
// GitHub keeps single line breaks in release notes: unwrap the CHANGELOG's hard-wrapped lines.
const section = (end < 0 ? rest : rest.slice(0, end))
  .join('\n')
  .trim()
  .replace(/\n {2,}(?=\S)/g, ' ')
  .replace(/([^\n])\n(?![-\n#|])/g, '$1 ');

const logo = `https://raw.githubusercontent.com/sekliheng/DB_Studio/v${version}/docs/assets/treedb-logo.png`;
console.log(`<p><img src="${logo}" alt="TreeDB" height="64"></p>

${section}

## Download

| System | File |
| --- | --- |
| macOS, Apple silicon (M1 and later) | \`TreeDB-${version}-mac-arm64.dmg\` (or \`.zip\`) |
| macOS, Intel | \`TreeDB-${version}-mac-x64.dmg\` (or \`.zip\`) |
| Windows 10/11, 64-bit | \`TreeDB-Setup-${version}.exe\` |
| Linux, any distribution | \`TreeDB-${version}.AppImage\` (make it executable, then run it) |
| Debian, Ubuntu | \`treedb_${version}_amd64.deb\` |

\`SHA256SUMS.txt\` lists the checksum of every file: \`shasum -a 256 -c SHA256SUMS.txt\`.
${
  signed
    ? ''
    : `
The installers are **not code-signed** yet. On macOS, Gatekeeper says the app cannot be checked:
right-click TreeDB in Applications › Open, then Open (once). On Windows, SmartScreen shows "Windows
protected your PC": More info › Run anyway.
`
}`);
