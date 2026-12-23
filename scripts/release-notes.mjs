// Release notes for a desktop release: the CHANGELOG section of the version, the logo and a
// download table. Usage: node scripts/release-notes.mjs 2.1.0 [mac-signed=true] [win-signed=true]
// [windows=true] (without it, the release has no Windows installer).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const version = process.argv[2];
const flag = (name) => process.argv.slice(3).includes(`${name}=true`);
const macSigned = flag('mac-signed');
const winSigned = flag('win-signed');
const windows = flag('windows');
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

const logo = `https://raw.githubusercontent.com/sekliheng/TreeDB/v${version}/docs/assets/treedb-logo.png`;
console.log(`<p><img src="${logo}" alt="TreeDB" height="64"></p>

${section}

## Download

| System | File |
| --- | --- |
| macOS, Apple silicon (M1, M2, M3, M4) | \`TreeDB-${version}-mac-arm64.dmg\` |
| macOS, Intel | \`TreeDB-${version}-mac-x64.dmg\` |
${windows ? `| Windows 10/11, 64-bit | \`TreeDB-Setup-${version}.exe\` |\n` : ''}
The \`.zip\`, \`.blockmap\` and \`latest*.yml\` files are for the app's automatic updates. \`SHA256SUMS.txt\` lists the checksum of every installer: \`shasum -a 256 -c SHA256SUMS.txt\`.
${
  macSigned
    ? ''
    : `
**macOS:** the app is **not signed** yet. The first time, macOS says it cannot check TreeDB for malicious software: right-click TreeDB in Applications › Open, then Open (or System Settings › Privacy & Security › Open Anyway). Unsigned builds tell you about new versions and open their download page instead of installing them.
`
}${
  !windows
    ? `
**Windows:** this release has no Windows installer. It will come in a later release.
`
    : winSigned
      ? ''
      : `
**Windows:** the installer is **not signed** yet. SmartScreen may say "Windows protected your PC": More info › Run anyway.
`
}`);
