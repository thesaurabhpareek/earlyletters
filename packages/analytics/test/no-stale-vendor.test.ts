/**
 * ER-A18 (BL-1253): crash capture is PostHog Error Tracking, one switch (crash.ts). No other crash vendor
 * is named in the analytics source, and the unused native plugin stays out of the app's dependencies
 * until FH-13 says yes. This grep test reads every file under packages/analytics/src and
 * apps/mobile/src/lib/analytics (both recursively), apps/mobile/app.config.ts and apps/mobile/package.json,
 * and fails on any of the stale names below, case-insensitive.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const SRC = resolve(__dirname, '../src');
const MOBILE_PACKAGE = resolve(ROOT, 'apps/mobile/package.json');
const MOBILE_ANALYTICS = resolve(ROOT, 'apps/mobile/src/lib/analytics');
const MOBILE_CONFIG = resolve(ROOT, 'apps/mobile/app.config.ts');
const THIS_FILE = resolve(__filename);

const STALE = ['sentry', 'glitchtip', '@posthog/react-native-plugin', 'react-native-plugin'] as const;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** Whole-word match, so identifiers like `isEntry` (which contains "sentry") do not trip the test. */
const MATCHERS = STALE.map((word) => ({ word, re: new RegExp(`(?<![a-z0-9])${escape(word)}(?![a-z0-9])`, 'i') }));

function staleHits(text: string): string[] {
  return MATCHERS.filter(({ re }) => re.test(text)).map(({ word }) => word);
}

function scannedFiles(): string[] {
  return [...walk(SRC), ...walk(MOBILE_ANALYTICS), MOBILE_CONFIG, MOBILE_PACKAGE].filter((f) => resolve(f) !== THIS_FILE);
}

describe('[BL-1253] ER-A18 no stale vendor names in analytics or the app dependencies', () => {
  it('[BL-1253] ER-A18 the matcher catches each stale name in any case and passes the current wording', () => {
    expect(staleHits('// crash capture via Sentry, when added')).toEqual(['sentry']);
    expect(staleHits('or GLITCHTIP self-hosted')).toEqual(['glitchtip']);
    expect(staleHits('"@posthog/react-native-plugin": "2.13.3"')).toEqual(['@posthog/react-native-plugin', 'react-native-plugin']);
    expect(staleHits('the React-Native-Plugin')).toEqual(['react-native-plugin']);
    expect(staleHits('import * as Sentry from "@sentry/react-native"')).toEqual(['sentry']);
    expect(staleHits('PostHog Error Tracking, one switch')).toEqual([]);
    expect(staleHits('const isEntryScreen = cssEntryFile && isEntry;')).toEqual([]);
  });

  it('[BL-1253] ER-A18 the scanned set is the analytics source, the app analytics folder, app.config.ts and package.json, not this test', () => {
    const files = scannedFiles();
    expect(files.length).toBeGreaterThan(1);
    expect(files).toContain(MOBILE_PACKAGE);
    expect(files).toContain(join(SRC, 'posthog.ts'));
    expect(files).toContain(join(SRC, 'crash.ts'));
    expect(files).toContain(join(SRC, 'index.ts'));
    expect(files.some((f) => f.startsWith(join(SRC, 'insights')))).toBe(true);
    expect(files).toContain(join(MOBILE_ANALYTICS, 'index.ts'));
    expect(files).toContain(MOBILE_CONFIG);
    expect(files).not.toContain(THIS_FILE);
  });

  it('[BL-1253] ER-A18 no scanned file names Sentry, GlitchTip or the native plugin', () => {
    const hits = scannedFiles().flatMap((file) =>
      staleHits(readFileSync(file, 'utf8')).map((word) => `${relative(ROOT, file)}: ${word}`),
    );
    expect(hits).toEqual([]);
  });

  it('[BL-1253] ER-A18 apps/mobile/package.json lists no native plugin in any dependency block', () => {
    const pkg = JSON.parse(readFileSync(MOBILE_PACKAGE, 'utf8')) as Record<string, unknown>;
    const blocks = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;
    const names = blocks.flatMap((b) => Object.keys((pkg[b] as Record<string, string> | undefined) ?? {}));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => staleHits(n).length > 0)).toEqual([]);
  });
});
