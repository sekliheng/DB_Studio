/**
 * Pure update rules (no Electron): version order, which update to offer, the settings file and
 * release notes from the GitHub releases feed. The updater (updater.ts) uses them.
 */
import type { UpdateSettings } from '@treedb/shared';

export type { UpdateSettings };

/** Where updates come from. Fixed: no setting or remote content can change it. */
export const UPDATE_OWNER = 'sekliheng';
export const UPDATE_REPO = 'TreeDB';
export const RELEASES_URL = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`;
export const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;
export const RELEASES_FEED_URL = `${RELEASES_URL}.atom`;
export const releaseUrl = (version: string) =>
  `${RELEASES_URL}/tag/v${encodeURIComponent(version)}`;

interface Parsed {
  core: [number, number, number];
  pre: (string | number)[];
}

function parse(version: string): Parsed | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    version.trim(),
  );
  if (!m) return undefined;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [],
  };
}

export const isValidVersion = (v: string): boolean => parse(v) !== undefined;

export const isPrerelease = (v: string): boolean => (parse(v)?.pre.length ?? 0) > 0;

/** Semantic version order: -1, 0 or 1. A pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) throw new Error(`Not a version: ${!x ? a : b}`);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! < y.core[i]! ? -1 : 1;
  if (!x.pre.length || !y.pre.length)
    return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export const DEFAULT_SETTINGS: UpdateSettings = {
  autoCheck: true,
  autoDownload: false,
  includeBeta: false,
  skipped: [],
};

/** Settings from the file (or a changed part from the page), with anything invalid dropped. */
export function normalizeSettings(
  raw: unknown,
  base: UpdateSettings = DEFAULT_SETTINGS,
): UpdateSettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bool = (k: 'autoCheck' | 'autoDownload' | 'includeBeta') =>
    typeof o[k] === 'boolean' ? (o[k] as boolean) : base[k];
  const skipped = Array.isArray(o.skipped)
    ? [...new Set(o.skipped.filter((v): v is string => typeof v === 'string' && isValidVersion(v)))]
    : base.skipped;
  const lastChecked =
    typeof o.lastChecked === 'string' && !Number.isNaN(Date.parse(o.lastChecked))
      ? o.lastChecked
      : base.lastChecked;
  return {
    autoCheck: bool('autoCheck'),
    autoDownload: bool('autoDownload'),
    includeBeta: bool('includeBeta'),
    skipped: skipped.slice(-20),
    ...(lastChecked ? { lastChecked } : {}),
  };
}

export type OfferDecision = 'offer' | 'none' | 'skipped';

/**
 * Whether to offer `latest` to a user on `current`: never an older or equal version, never a
 * pre-release unless betas are on, and not a skipped version unless the user asked (manual check).
 */
export function decideOffer(
  current: string,
  latest: string | undefined,
  settings: Pick<UpdateSettings, 'includeBeta' | 'skipped'>,
  manual: boolean,
): OfferDecision {
  if (!latest || !isValidVersion(latest) || !isValidVersion(current)) return 'none';
  if (compareVersions(latest, current) <= 0) return 'none';
  if (isPrerelease(latest) && !settings.includeBeta) return 'none';
  if (!manual && settings.skipped.includes(latest)) return 'skipped';
  return 'offer';
}

/** Errors of an automatic check that only mean "offline" (retried later, never shown). */
export function isOfflineError(message: string): boolean {
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|net::ERR_|socket hang up|getaddrinfo/i.test(
    message,
  );
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
      );
    return ENTITIES[e] ?? m;
  });

/** The release notes (HTML) of one version from GitHub's releases Atom feed, if listed there. */
export function notesFromAtom(xml: string, version: string): string | undefined {
  for (const entry of xml.split('<entry>').slice(1)) {
    const link = /<link[^>]*href="([^"]+)"/.exec(entry)?.[1] ?? '';
    if (!link.endsWith(`/tag/v${version}`)) continue;
    const content = /<content type="html">([\s\S]*?)<\/content>/.exec(entry)?.[1];
    return content ? unescapeXml(content) : undefined;
  }
  return undefined;
}
