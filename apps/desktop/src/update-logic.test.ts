import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  decideOffer,
  DEFAULT_SETTINGS,
  isOfflineError,
  isPrerelease,
  normalizeSettings,
  notesFromAtom,
  releaseUrl,
} from './update-logic.js';

describe('compareVersions', () => {
  it('orders releases: 2.0.0 < 2.0.1 < 2.1.0 < 10.0.0', () => {
    const sorted = ['10.0.0', '2.1.0', '2.0.0', '2.0.1'].sort(compareVersions);
    expect(sorted).toEqual(['2.0.0', '2.0.1', '2.1.0', '10.0.0']);
    expect(compareVersions('v2.1.0', '2.1.0')).toBe(0);
  });

  it('puts pre-releases before their release, in semver order', () => {
    const sorted = ['2.1.0', '2.1.0-beta.2', '2.1.0-alpha', '2.1.0-beta.10', '2.1.0-beta'].sort(
      compareVersions,
    );
    expect(sorted).toEqual(['2.1.0-alpha', '2.1.0-beta', '2.1.0-beta.2', '2.1.0-beta.10', '2.1.0']);
    expect(compareVersions('2.0.1', '2.1.0-beta.1')).toBe(-1);
    expect(isPrerelease('2.1.0-rc.1')).toBe(true);
    expect(isPrerelease('2.1.0')).toBe(false);
  });

  it('rejects what is not a version', () => {
    expect(() => compareVersions('latest', '2.0.0')).toThrow(/Not a version/);
  });
});

describe('decideOffer', () => {
  const s = { includeBeta: false, skipped: [] as string[] };

  it('offers only newer versions (never a downgrade or the same version)', () => {
    expect(decideOffer('2.0.0', '2.1.0', s, false)).toBe('offer');
    expect(decideOffer('2.1.0', '2.1.0', s, true)).toBe('none');
    expect(decideOffer('2.1.0', '2.0.0', s, true)).toBe('none');
    expect(decideOffer('2.1.0', undefined, s, true)).toBe('none');
    expect(decideOffer('2.1.0', 'garbage', s, true)).toBe('none');
  });

  it('offers pre-releases only with betas on', () => {
    expect(decideOffer('2.1.0', '2.2.0-beta.1', s, true)).toBe('none');
    expect(decideOffer('2.1.0', '2.2.0-beta.1', { ...s, includeBeta: true }, false)).toBe('offer');
  });

  it('skips a skipped version on automatic checks, but a manual check still shows it', () => {
    const skipped = { ...s, skipped: ['2.2.0'] };
    expect(decideOffer('2.1.0', '2.2.0', skipped, false)).toBe('skipped');
    expect(decideOffer('2.1.0', '2.2.0', skipped, true)).toBe('offer');
    expect(decideOffer('2.1.0', '2.2.1', skipped, false)).toBe('offer');
  });
});

describe('normalizeSettings', () => {
  it('fills in defaults: check automatically on, download and betas off', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      autoCheck: true,
      autoDownload: false,
      includeBeta: false,
    });
  });

  it('keeps valid values, drops invalid ones and duplicate skipped versions', () => {
    expect(
      normalizeSettings({
        autoCheck: false,
        autoDownload: 'yes',
        includeBeta: true,
        skipped: ['2.2.0', '2.2.0', 'nope', 3],
        lastChecked: 'not a date',
        updateUrl: 'https://evil.example',
      }),
    ).toEqual({ autoCheck: false, autoDownload: false, includeBeta: true, skipped: ['2.2.0'] });
  });

  it('applies a partial change on top of the current settings', () => {
    const current = {
      ...DEFAULT_SETTINGS,
      skipped: ['2.2.0'],
      lastChecked: '2026-12-01T00:00:00Z',
    };
    expect(normalizeSettings({ includeBeta: true }, current)).toEqual({
      ...current,
      includeBeta: true,
    });
    expect(normalizeSettings({ skipped: [] }, current).skipped).toEqual([]);
  });
});

describe('isOfflineError', () => {
  it('recognizes network failures', () => {
    expect(isOfflineError('getaddrinfo ENOTFOUND github.com')).toBe(true);
    expect(isOfflineError('net::ERR_INTERNET_DISCONNECTED')).toBe(true);
    expect(isOfflineError('sha512 checksum mismatch')).toBe(false);
  });
});

describe('release notes', () => {
  it('reads one version from the releases feed', () => {
    const feed = `<?xml version="1.0"?><feed>
      <entry><link rel="alternate" type="text/html" href="https://github.com/sekliheng/TreeDB/releases/tag/v2.1.0"/>
      <content type="html">&lt;h2&gt;Changed&lt;/h2&gt;&lt;p&gt;Desktop &amp;amp; only&lt;/p&gt;</content></entry>
      <entry><link rel="alternate" type="text/html" href="https://github.com/sekliheng/TreeDB/releases/tag/v2.0.0"/>
      <content type="html">&lt;p&gt;Old&lt;/p&gt;</content></entry></feed>`;
    expect(notesFromAtom(feed, '2.1.0')).toBe('<h2>Changed</h2><p>Desktop &amp; only</p>');
    expect(notesFromAtom(feed, '2.0.0')).toBe('<p>Old</p>');
    expect(notesFromAtom(feed, '9.9.9')).toBeUndefined();
  });

  it('links releases on GitHub only', () => {
    expect(releaseUrl('2.1.0')).toBe('https://github.com/sekliheng/TreeDB/releases/tag/v2.1.0');
  });
});
