/// <reference types="node" />
/**
 * The NX-39 phase switches (BL-858; NX-39-R37, R39; NX-39 section 3 for the table, section 16 for this file's name).
 *
 * Seven build switches, one per phase, live in src/lib/capabilities.ts (`MEDIA_PHASE_SWITCHES`, `mediaPhaseBuilt`,
 * `mediaPhaseMayRun`). These tests prove what a switch does and does not do:
 *  - off, its phase and every phase that builds on it may not run (no screen, no read), whatever the remote says;
 *  - the remote kill switches (`photos`, `photoMoments`, `videos`) pause and never start;
 *  - no screen or read can go round a switch, because each variable is read in one place;
 *  - Export and Erase never read a switch, and erase still removes a picture with every switch off;
 *  - each switch is off in the `production` profile and in every store profile (not written, or written `off`).
 *
 * Fixtures use the fictional family Asha. The kill-switch drill on a real TestFlight phone is not here: it is the
 * founder's device step (docs/release/media-phases-kill-switch-drill.md).
 */
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join, matchesGlob, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { configDefaults } from 'vitest/config';
import {
  MEDIA_PHASE_SWITCHES,
  mediaPhaseBuilt,
  mediaPhaseMayRun,
  parseServerFeatures,
  setMediaPhaseForTests,
  type KillSwitchView,
  type MediaPhase,
} from '../src/lib/capabilities';
import { migrate } from '../src/lib/db/migrations';
import type { SqlDb } from '../src/lib/db/sql';
import { erasePictureOf } from '../src/lib/photos/device';
import { entryMediaStore } from '../src/lib/photos/entry-media';
import { expoPhotoFiles } from '../src/lib/photos/files';
import { planExport } from '../src/lib/export/build.logic';
import { parsePhotosFlag, photoSurfaces, photosBuildEnabled, photosPaused, setPhotosForTest } from '../src/lib/photos/flag';
import { photoStartShows } from '../src/lib/photos/start-shows';
import type { StoredPhoto } from '../src/lib/photos/types';
import { KILL_SWITCH_KEYS } from '../../../packages/api/src/kill-switches';
import { G6_CARD_FLAGS, resolveProfile, STORE_FLAGS, storeProfiles } from '../../../scripts/release/store-flags.mjs';
import { ashaSnapshot } from './helpers/asha-export';
import { createDisk, iosContainer, type Disk } from './helpers/expo-fs-standin';
import { nodeDb } from './helpers/node-db';

const h = vi.hoisted(() => ({ disk: null as unknown as Disk, db: null as unknown as SqlDb, ids: 0 }));
vi.mock('expo-file-system', async () => (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk));
vi.mock('expo-crypto', async () => {
  const { createHash } = await import('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, bytes: Uint8Array) => Uint8Array.from(createHash('sha256').update(bytes).digest()).buffer,
  };
});
vi.mock('../src/lib/store', () => ({ localSqlDb: () => h.db, notifyStoreChanged: () => {}, uuidv7: () => `m${++h.ids}` }));

const APP = join(__dirname, '..');
const SRC = join(APP, 'src');
const PHASES: MediaPhase[] = MEDIA_PHASE_SWITCHES.map((s) => s.phase);
const PAUSE_KEYS: string[] = [...new Set(MEDIA_PHASE_SWITCHES.flatMap((s) => s.pauseKeys))].sort();

const switchOf = (phase: MediaPhase) => MEDIA_PHASE_SWITCHES.find((s) => s.phase === phase)!;
/** The phase and every phase it needs, nearest first. */
const chain = (phase: MediaPhase): MediaPhase[] => {
  const out: MediaPhase[] = [];
  for (let p: MediaPhase | null = phase; p; p = switchOf(p).needs) out.push(p);
  return out;
};
/** The phases that are gone when `phase` is off: itself and every phase whose chain holds it. */
const goneWith = (phase: MediaPhase): Set<MediaPhase> => new Set(PHASES.filter((q) => chain(q).includes(phase)));
/** The phases a remote key pauses: every phase whose chain names the key. */
const pausedBy = (key: string): Set<MediaPhase> => new Set(PHASES.filter((q) => chain(q).some((p) => switchOf(p).pauseKeys.includes(key))));

const allSwitches = (value: boolean | null) => {
  PHASES.forEach((p) => setMediaPhaseForTests(p, value));
  // P0's screens read lib/photos/flag.ts, which has its own test override; keep the two in step.
  setPhotosForTest(value);
};
afterEach(() => allSwitches(null));

/** Every remote config a phone could hold, from none to every key true. */
const CONFIGS: Array<KillSwitchView | null | undefined> = [
  null,
  undefined,
  {},
  { killSwitches: null },
  { killSwitches: Object.fromEntries(PAUSE_KEYS.map((k) => [k, false])) },
  { killSwitches: Object.fromEntries(PAUSE_KEYS.map((k) => [k, true])) },
];

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

const scriptKind = (file: string): ts.ScriptKind =>
  file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.jsx') ? ts.ScriptKind.JSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(file));

const SWITCH_NAMES: string[] = MEDIA_PHASE_SWITCHES.map((s) => s.env);

const REPO = join(APP, '..', '..');
const PACKAGES = join(REPO, 'packages');
const posix = (p: string) => p.split(sep).join('/');
const repoRel = (file: string) => posix(relative(REPO, file));

const inNodeModules = (p: string) => p.split(sep).includes('node_modules');

/**
 * The folders Metro bundles from: metro.config.js's own `watchFolders`, as Metro reads them (Review A M6: at this install
 * that is node_modules, apps/mobile, apps/web, every packages/* folder and experiments). node_modules is left out here;
 * no file under it is scanned.
 */
const METRO_WATCH: string[] = ((createRequire(join(APP, 'package.json'))('./metro.config.js') as { watchFolders?: string[] }).watchFolders ?? []).map((d) => resolve(d));

/**
 * The name scan reads every code file git would hand a build, not a list of folders, so its coverage no longer depends
 * on a root list (round 5: Review A N1 to N3, Review B B1 to B6; round 6: Review A M1 and M6, Review B M1). The roots
 * are apps/mobile, each packages/* folder and every folder Metro watches; under each, the files are what
 * `git ls-files --cached --others --exclude-standard` lists, so .gitignore (which EAS uploads by) decides what is tool
 * output. That reads subpath exports such as packages/design-tokens/fonts and textures, apps/mobile/shims
 * (metro.config.js resolves decode-uri-component to it on every platform), the local modules, the configs
 * (app.config.ts, metro.config.js), scripts, test helpers, anything under a `__tests__` folder, and a source folder named
 * `build` or `dist` inside src. Left out on top of .gitignore: anything under node_modules at any depth; a folder a tool
 * writes (build, dist, coverage, .expo, .turbo, .cache) only directly under a root; ios and android only at the app's top
 * level (prebuild output; the local modules' own ios and android folders are read). apps/mobile/web-preview is read too,
 * though only a web build holds it: skipping it would make the scan depend on metro.config.js's platform switch staying
 * as it is. Any code file outside these that a scanned file imports is scanned as well (scanSet).
 */
const OUTPUT_AT_ROOT_TOP = new Set(['build', 'dist', 'coverage', '.expo', '.turbo', '.cache']);
const SKIP_AT_APP_TOP = new Set(['ios', 'android']);
const WALK_ROOTS: string[] = [
  ...new Set([APP, ...readdirSync(PACKAGES).map((p) => join(PACKAGES, p)).filter((d) => statSync(d).isDirectory()), ...METRO_WATCH.filter((d) => !inNodeModules(d + sep))]),
].sort();
/** The code files under one root, as git lists them, less the skips above. */
function walkTree(root: string): string[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(listed.split('\0').filter(Boolean))]
    .filter((rel) => {
      const parts = rel.split('/');
      if (parts.includes('node_modules') || !CODE_FILE.test(rel)) return false;
      if (parts.length > 1 && OUTPUT_AT_ROOT_TOP.has(parts[0])) return false;
      return !(root === APP && parts.length > 1 && SKIP_AT_APP_TOP.has(parts[0]));
    })
    .map((rel) => join(root, ...rel.split('/')))
    .filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile());
}

/** One set of files a vitest run collects: its include and exclude globs, relative to its root. */
type VitestRun = { root: string; include: string[]; exclude: string[]; from: string };
const VITEST_CONFIG_NAMES = ['vitest', 'vite'].flatMap((b) => ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((e) => `${b}.config.${e}`));

/**
 * The config file each `vitest` command in a workspace's package.json scripts runs: `--config X`, or the config file
 * vitest finds by itself in the workspace folder, or null when there is none (vitest's own defaults). An argument this
 * does not know (a file filter, `--root`, `--project`) fails the test rather than guess what the command runs.
 */
function vitestConfigsOf(dir: string): Array<string | null> {
  const scripts: Record<string, string> = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {};
  const out: Array<string | null> = [];
  for (const [name, command] of Object.entries(scripts)) {
    for (const part of command.split(/&&|\|\||;/)) {
      const words = part.trim().split(/\s+/);
      const at = words.indexOf('vitest');
      if (at < 0) continue;
      let config: string | null = null;
      const args = words.slice(at + 1);
      for (let i = 0; i < args.length; i++) {
        if (i === 0 && args[i] === 'run') continue;
        // apps/web runs `vitest run --passWithNoTests`: it changes the exit code, not which files are collected
        if (args[i] === '--passWithNoTests') continue;
        if (args[i] === '--config' || args[i] === '-c') config = args[++i];
        else if (args[i].startsWith('--config=')) config = args[i].slice('--config='.length);
        else throw new Error(`${repoRel(dir)} script "${name}": vitest argument ${args[i]} is not read by the switch scan; teach vitestConfigsOf what it runs`);
      }
      out.push(config ? join(dir, config) : (VITEST_CONFIG_NAMES.map((n) => join(dir, n)).find((f) => existsSync(f)) ?? null));
    }
  }
  return out;
}

type LoadedConfig = { root?: string; test?: { include?: string[]; exclude?: string[]; root?: string; projects?: Array<string | LoadedConfig> } };
async function loadVitestConfig(file: string): Promise<LoadedConfig> {
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  const c = mod.default ?? mod;
  return (typeof c === 'function' ? await c({ command: 'serve', mode: 'test' }) : c) as LoadedConfig;
}

/** What one config runs: its projects' files when it has projects (as vitest 3 runs them), else its own include. */
async function runsOf(file: string | null, dir: string): Promise<VitestRun[]> {
  const defaults = { include: [...configDefaults.include], exclude: [...configDefaults.exclude] };
  if (file === null) return [{ root: dir, ...defaults, from: `${repoRel(dir)} (vitest defaults)` }];
  const c = await loadVitestConfig(file);
  const root = c.root ? resolve(dir, c.root) : dir;
  const own = (p: LoadedConfig, at: string, from: string): VitestRun => ({
    root: p.root ? resolve(at, p.root) : at,
    include: p.test?.include ?? defaults.include,
    exclude: p.test?.exclude ?? defaults.exclude,
    from,
  });
  const projects = c.test?.projects;
  if (!projects) return [own({ ...c, root: undefined }, root, repoRel(file))];
  const out: VitestRun[] = [];
  for (const p of projects) {
    if (typeof p === 'string') {
      const f = resolve(root, p);
      if (!statSync(f, { throwIfNoEntry: false })?.isFile()) throw new Error(`${repoRel(file)}: project ${p} is not a config file the switch scan can read`);
      out.push(...(await runsOf(f, dirname(f))));
    } else out.push(own(p, root, `${repoRel(file)} project ${(p as { test?: { name?: string } }).test?.name ?? '?'}`));
  }
  return out;
}

/** Does a vitest run collect this file: one of its include globs matches it and none of its exclude globs. */
const collectedBy = (run: VitestRun, file: string): boolean => {
  const rel = posix(relative(run.root, file));
  return !rel.startsWith('../') && run.include.some((g) => matchesGlob(rel, g)) && !run.exclude.some((g) => matchesGlob(rel, g));
};

/** Every vitest run of apps/mobile and of each package, from the configs their scripts name (and the projects in them). */
async function vitestRuns(): Promise<VitestRun[]> {
  const out: VitestRun[] = [];
  for (const dir of WALK_ROOTS) for (const file of vitestConfigsOf(dir)) out.push(...(await runsOf(file, dir)));
  return out;
}

const RESOLVE_EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'];
/**
 * The platform suffixes Metro tries on iOS, in its order: `x.ios.ts`, then `x.native.ts`, then `x.ts` (Review A P1: the
 * repo pairs `components/platform/toggle.tsx` with `toggle.ios.tsx`, and an iOS store bundle ships the `.ios` file).
 */
const IOS_PLATFORM_SUFFIXES = ['.ios', '.native', ''];
/**
 * Every code file Metro could pick for `base` on iOS: `base` itself, then `base.ios.<ext>`, `base.native.<ext>` and
 * `base.<ext>` for each extension, and the same for `base/index`. All that exist are returned, not the first, so the
 * closure and the scan read the iOS file Metro ships and the base file next to it alike; reading one more file only
 * adds a read to check, never hides one.
 */
const codeFilesFor = (base: string): string[] => {
  const stems = [base, join(base, 'index')];
  const candidates = [base, ...stems.flatMap((stem) => IOS_PLATFORM_SUFFIXES.flatMap((p) => RESOLVE_EXTS.map((e) => `${stem}${p}.${e}`)))];
  return [...new Set(candidates.filter((c) => statSync(c, { throwIfNoEntry: false })?.isFile() && CODE_FILE.test(c)))];
};
/** The workspace packages by name, with their export map, so `@scribe/design-tokens/fonts` resolves as Metro does. */
const WORKSPACES: Map<string, { dir: string; main?: string; exports?: Record<string, string> }> = new Map(
  WALK_ROOTS.filter((d) => d !== APP).map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; main?: string; exports?: Record<string, string> };
    return [pkg.name, { dir, main: pkg.main, exports: pkg.exports }];
  }),
);
/**
 * Resolve a module specifier written in `from` to the code files in the tree Metro could bundle for it on iOS, or none
 * (an outside package, or not code): relative paths, the app's `@/` alias, and the workspace packages through their
 * `exports` (or `main` and a deep path). Each platform variant that exists is returned (codeFilesFor). JavaScript counts
 * as much as TypeScript: Metro bundles a `.js`, `.jsx` or `.mjs` helper an eraser imports, so the closure follows it
 * (Review A X3: `./erase-gate.js` calling mediaPhaseBuilt was never scanned).
 */
function resolveImport(from: string, spec: string): string[] {
  if (spec.startsWith('@/')) return codeFilesFor(join(SRC, spec.slice(2)));
  if (spec.startsWith('.')) return codeFilesFor(join(dirname(from), spec));
  const m = /^(@scribe\/[^/]+)(?:\/(.*))?$/.exec(spec);
  const ws = m ? WORKSPACES.get(m[1]) : undefined;
  if (!m || !ws) return [];
  const sub = m[2] === undefined ? '.' : `./${m[2]}`;
  if (ws.exports) {
    const exact = ws.exports[sub];
    if (exact !== undefined) return codeFilesFor(join(ws.dir, exact));
    for (const [k, v] of Object.entries(ws.exports)) {
      if (k.endsWith('/*') && sub.startsWith(k.slice(0, -1))) return codeFilesFor(join(ws.dir, v.replace('*', sub.slice(k.length - 1))));
    }
    return [];
  }
  return codeFilesFor(join(ws.dir, sub === '.' ? (ws.main ?? 'index') : sub));
}
/**
 * The module specifiers a file names: `from 'x'` (import, export-from, import type), `require('x')`, `import('x')`, and
 * a side-effect import `import 'x';` (Review A M2: src/lib/billing/index.ts has `import './letter-ledger.keychain';`,
 * and an eraser could pull in a gate the same way). Read from the raw text, so a match in a comment or a string
 * counts too: that only adds a file to follow, never drops one.
 */
const IMPORT_SPEC = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/g;
const importSpecs = (code: string): string[] => [...code.matchAll(IMPORT_SPEC)].map((m) => m[1]);
/** The code files in the tree a file imports, by any of those forms and in every iOS platform variant, outside node_modules. */
const importsOf = (file: string): string[] => [
  ...new Set(importSpecs(readFileSync(file, 'utf8')).flatMap((spec) => resolveImport(file, spec)).filter((f) => !inNodeModules(f))),
];

/**
 * The files the name scan reads, out of the walked ones: every file but those vitest runs. A file vitest runs is left
 * out only while no scanned file imports it (Metro would bundle it then, test or not), so the scan follows imports
 * from what it reads into a test file until nothing new turns up. The skip comes from the configs vitest actually runs
 * (`include` and `exclude` of apps/mobile's projects and of each package's test configs), never from a file's name:
 * a `.spec.ts` or `.test.js` in src, or a helper under `__tests__`, is not collected by apps/mobile's
 * `*.test.ts` glob under src, so it is read like any other (Review B B3 to B5, Review A N3).
 */
function scanSet(walked: string[], isRun: (f: string) => boolean): { scanned: string[]; skipped: string[]; outside: string[] } {
  const scanned = new Set(walked.filter((f) => !isRun(f)));
  const walkedSet = new Set(walked);
  // Any code file a scanned file imports is scanned, walked or not (Review A M6: `experiments/video-gate.ts` re-exported
  // by a relative path from src). importsOf already leaves node_modules out.
  for (const queue = [...scanned]; queue.length; ) {
    for (const next of importsOf(queue.pop() as string)) {
      if (!scanned.has(next)) {
        scanned.add(next);
        queue.push(next);
      }
    }
  }
  return { scanned: [...scanned].sort(), skipped: walked.filter((f) => !scanned.has(f)).sort(), outside: [...scanned].filter((f) => !walkedSet.has(f)).sort() };
}

let treeScan: Promise<{ walked: string[]; scanned: string[]; skipped: string[]; outside: string[]; runs: VitestRun[] }> | undefined;
/** The walk, the vitest runs and the scan set, worked out once per file run. */
function nameScan() {
  treeScan ??= (async () => {
    const walked = WALK_ROOTS.flatMap(walkTree).sort();
    const runs = await vitestRuns();
    return { walked, runs, ...scanSet(walked, (f) => runs.some((r) => collectedBy(r, f))) };
  })();
  return treeScan;
}

const nameIn = (name: string) => new RegExp(`(?<![A-Za-z0-9_$])${name}(?![A-Za-z0-9_$])`, 'g');

/**
 * How many times each switch variable is named in a file's code: in an identifier, a string, a template or JSX text
 * (as the parser reads them, so an escape such as `\\u005f` counts), or in the comment-stripped source text, whichever
 * is more. Comments do not count. Any spelling Expo inlines (`process.env.NAME`, `process.env?.NAME`,
 * `process.env['NAME']`, `process['env'].NAME`) names the variable, so this sees every read whatever its spelling.
 */
function nameMentions(file: string): Record<string, number> {
  const texts: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isRegularExpressionLiteral(n) || ts.isJsxText(n)) texts.push(n.text);
    n.forEachChild(visit);
  };
  visit(parse(file));
  const parsed = texts.join('\n');
  const stripped = stripComments(readFileSync(file, 'utf8'));
  return Object.fromEntries(SWITCH_NAMES.map((n) => [n, Math.max(parsed.match(nameIn(n))?.length ?? 0, stripped.match(nameIn(n))?.length ?? 0)]));
}

/** The two lists of the store gate (scripts/release/store-flags.mjs) that may name a switch, and how each names it. */
const STORE_GATE_LISTS: Readonly<Record<string, 'env' | 'entry'>> = { STORE_FLAGS: 'env', G6_CARD_FLAGS: 'entry' };

/**
 * Every place the store gate's code names a switch other than as a name in one of its two lists (BL-2273): a STORE_FLAGS
 * row's `env` string, or a string entry of G6_CARD_FLAGS, each inside nothing but array and object literals and
 * `Object.freeze`, under a top-level declaration. Any `process` or `import.meta` in its code is one too, so the file
 * cannot read a variable in any spelling. Empty means the file only names switches, for the gates that read the lists.
 */
function storeGateNameProblems(file: string): string[] {
  const source = parse(file);
  const problems: string[] = [];
  const inList = (n: ts.Node): boolean => {
    let child: ts.Node = n;
    let viaEnv = false;
    for (let p = n.parent; p; child = p, p = p.parent) {
      if (ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p)) continue;
      if (ts.isPropertyAssignment(p) && p.initializer === child && ts.isIdentifier(p.name) && p.name.text === 'env' && !viaEnv) {
        viaEnv = true;
        continue;
      }
      if (ts.isCallExpression(p) && p.expression.getText(source) === 'Object.freeze' && p.arguments.includes(child as ts.Expression)) continue;
      if (!ts.isVariableDeclaration(p) || p.initializer !== child || !ts.isIdentifier(p.name)) return false;
      const how = STORE_GATE_LISTS[p.name.text];
      return how !== undefined && (how === 'env') === viaEnv && p.parent.parent.parent === source;
    }
    return false;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === 'process') problems.push(`process at ${n.getStart(source)}`);
    if (ts.isMetaProperty(n)) problems.push(`import.meta at ${n.getStart(source)}`);
    const text = ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isRegularExpressionLiteral(n) || ts.isJsxText(n) ? n.text : null;
    if (text !== null && SWITCH_NAMES.some((s) => nameIn(s).test(text)) && !(ts.isStringLiteral(n) && SWITCH_NAMES.includes(n.text) && inList(n))) problems.push(`${text} at ${n.getStart(source)}`);
    n.forEachChild(visit);
  };
  visit(source);
  return problems;
}

/**
 * A start point and every iOS platform variant of it that exists: for `app/settings/erase.tsx`, also `erase.ios.tsx`,
 * `erase.native.tsx` and the rest codeFilesFor finds for `app/settings/erase`. Expo Router has platform routes on by
 * default (expo-router's getRoutesCore.js: `options.platformRoutes ?? true`, and an `.ios` route wins over the base file
 * on iOS), and no file imports a route, so the import resolver never reaches a route's variants (Review A round 8, P2:
 * an `erase.ios.tsx` reading a switch survived). Every start point the checks use goes through this.
 */
const startFilesFor = (file: string): string[] => [...new Set([file, ...codeFilesFor(file.replace(/\.[^./]+$/, ''))])];

/**
 * Every source file reachable from the entries, and from each entry's platform variants (startFilesFor), by import,
 * export-from, require(), import() or a side-effect import.
 */
function closureOf(entries: string[]): string[] {
  const seen = new Set<string>();
  const stack = entries.flatMap(startFilesFor);
  while (stack.length) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const next of importsOf(file)) if (!seen.has(next)) stack.push(next);
  }
  return [...seen].sort();
}

/** The name an import, an export or a declaration gives, which is not a use of what it names. */
function isDeclaredName(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return true;
  if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isMethodDeclaration(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p)) {
    return p.name === id;
  }
  return false;
}

/** A function's body (or an arrow's expression), comments stripped and white space folded, for a word-for-word pin. */
function bodyIn(sf: ts.SourceFile, name: string): string | undefined {
  let out: string | undefined;
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === name && n.body) out = n.body.getText(sf);
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && ts.isArrowFunction(n.initializer)) out = n.initializer.body.getText(sf);
    n.forEachChild(visit);
  };
  visit(sf);
  return out === undefined ? undefined : stripComments(out).replace(/\s+/g, ' ').trim();
}
/** The top-level statements that declare `name`, comments stripped and white space folded. */
const statementsDeclaring = (sf: ts.SourceFile, name: string): string[] =>
  sf.statements
    .filter(ts.isVariableStatement)
    .filter((st) => st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name))
    .map((st) => stripComments(st.getText(sf)).replace(/\s+/g, ' ').trim());
// A pin fails on any change inside these bodies, a Prettier rewrap included (Review A N7, note 4): re-pin after review.
const PIN = 're-pin after review: a switch reader changed';

/** The functions that read a phase switch, for P0 through its own module and for every phase through capabilities. */
const SWITCH_READERS = ['mediaPhaseMayRun', 'mediaPhaseBuilt', 'photosBuildEnabled', 'photosPausedNow', 'photosPaused', 'photoSurfaces', 'photoStartShows'];

/**
 * `file#function` for every reference to a switch reader in these files (the enclosing named function, or `<module>`).
 * Any reference counts, not only a call: a copy into a local (`const gate = mediaPhaseMayRun`), `.call`, `.apply` or
 * `.bind`, or passing it as a value would each go round a call-only scan. An import or export specifier and the name a
 * declaration gives (a function's own name, an object key) are not references, with one exception: an export that
 * renames a reader (`export { mediaPhaseBuilt as phaseOn } from './capabilities'`) is a reference where it is written,
 * and the new name is a reader in every file scanned (Review B N3: a barrel alias imported by erase-everything.ts).
 */
function switchReads(files: string[]): string[] {
  const found: string[] = [];
  const parsed = files.map((file) => ({ file, sf: parse(file) }));
  // Names a reader is exported under, across the files, until no new one turns up (an alias of an alias is one too).
  const exported = new Set(SWITCH_READERS);
  for (let size = -1; size !== exported.size; ) {
    size = exported.size;
    for (const { sf } of parsed) {
      const visitExports = (n: ts.Node): void => {
        if (ts.isExportSpecifier(n) && exported.has((n.propertyName ?? n.name).text)) exported.add(n.name.text);
        n.forEachChild(visitExports);
      };
      visitExports(sf);
    }
  }
  for (const { file, sf } of parsed) {
    // A reader imported under another name (`import { mediaPhaseMayRun as gate }`) is still a reader.
    const readers = new Set(exported);
    sf.forEachChild((st) => {
      const named = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) if (exported.has((el.propertyName ?? el.name).text)) readers.add(el.name.text);
      }
    });
    const visit = (n: ts.Node, owner: string): void => {
      let here = owner;
      if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) here = n.name.getText(sf);
      else if (ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) here = n.name.getText(sf);
      // a reader using a reader is the definition itself (mediaPhaseBuilt recurses through `needs`), not a use
      if (ts.isIdentifier(n) && readers.has(n.text) && !isDeclaredName(n) && !SWITCH_READERS.includes(here)) found.push(`${relative(SRC, file)}#${here}`);
      // A reader named by a string is a reference too: `caps['mediaPhaseBuilt']('video')` after `import * as caps`
      // (Review A X7), or the name kept in a const and looked up later. An object's own key is a name it gives, not a use.
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && exported.has(n.text) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) && !ts.isImportDeclaration(n.parent) && !ts.isExportDeclaration(n.parent) && !SWITCH_READERS.includes(here)) found.push(`${relative(SRC, file)}#${here}`);
      if (ts.isExportSpecifier(n) && n.propertyName && n.propertyName.text !== n.name.text && readers.has(n.propertyName.text)) found.push(`${relative(SRC, file)}#${here}`);
      n.forEachChild((c) => visit(c, here));
    };
    visit(sf, '<module>');
  }
  return [...new Set(found)].sort();
}

/**
 * The data-right entry points: the Export and Erase everything screens and the logic behind them (Review B N4: a switch
 * read in the Export screen itself), lib/export and Erase everything. Erase now and the 30-day purge call
 * `erasePictureOf` from the store's audio eraser, so the store is in Erase's closure.
 *
 * BL-2275 (PR #2124 Review A L2, PR #2309 Review B): the routes that lead to those screens are entries too, since a
 * switch there hides the data right while the screens themselves stay clean. Settings home holds the Export and Erase
 * rows; the Settings stack, the root stack (which pushes Settings), the tab layout and the Me tab (which open it) wrap
 * them in navigators a guard could close; +native-intent.tsx rewrites deep links to them; and the other Settings pages
 * and the first-run held screen hold second links to Export (its route in held-screen.logic.ts, its button in
 * new-phone-screens.tsx, and onboarding.tsx, which shows that screen; PR #2309 Review A round 2).
 */
const DATA_RIGHT_ENTRIES = [
  join(SRC, 'app', 'settings', 'export.tsx'),
  join(SRC, 'app', 'settings', 'erase.tsx'),
  join(SRC, 'components', 'settings', 'wipe.logic.ts'),
  join(SRC, 'lib', 'export', 'index.ts'),
  join(SRC, 'lib', 'erase-everything.ts'),
  join(SRC, 'lib', 'photos', 'device.ts'),
  join(SRC, 'app', 'settings', 'index.tsx'),
  join(SRC, 'app', 'settings', '_layout.tsx'),
  join(SRC, 'app', '_layout.tsx'),
  join(SRC, 'app', '+native-intent.tsx'),
  join(SRC, 'app', '(tabs)', '_layout.tsx'),
  join(SRC, 'app', '(tabs)', 'you.tsx'),
  join(SRC, 'app', 'settings', 'where-letters-live.tsx'),
  join(SRC, 'app', 'settings', 'privacy.tsx'),
  join(SRC, 'app', 'settings', 'delete-account.tsx'),
  join(SRC, 'app', 'settings', 'children', 'delete-book.tsx'),
  join(SRC, 'lib', 'first-run', 'held-screen.logic.ts'),
  join(SRC, 'components', 'onboarding', 'new-phone-screens.tsx'),
  join(SRC, 'app', 'onboarding.tsx'),
];
/**
 * The one switch read allowed inside that closure: `registerPhotoDevice` registers the picker (a screen's input) and
 * returns early when P0 is off. It is not called by any data right; the erasers and the sweep in the same file read no
 * switch (NS-01-R19).
 */
const ALLOWED_IN_DATA_RIGHTS = ['lib/photos/device.ts#registerPhotoDevice'];

// A phone on the newest schema with one letter and its picture, for the erase check (as test/photos-phone.test.ts).
const ctx = { now: '2026-11-25T00:00:00.000Z', newId: () => 'id' };
function phoneWithPicture(name: string): SqlDb {
  const { db } = nodeDb();
  migrate(db, ctx);
  db.run(
    `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits, final_text, in_book, updated_at)
     VALUES ('e1', 'letter', '2026-06-12', '2026-06-12T09:00:00Z', 'typed', 'clean', 1, 'x', '[]', 'Asha and the rain boots.', 1, '2026-06-12T09:00:00Z')`,
  );
  h.db = db;
  h.disk = createDisk(iosContainer(`B81D7E44-NEW0-4A7F-8C21-ASHA0000${name}`));
  const photo: StoredPhoto = { entryId: 'e1', mediaId: 'm1', ext: 'jpg', bytes: 3, sha256: 'ab', width: 4, height: 4, text: null, place: null, addedAt: '2026-11-25T00:00:00Z', deletedAt: null };
  entryMediaStore(db).put(photo);
  return db;
}

describe('[NX-39-R37] a phase switch removes screens and reads, never a data right', () => {
  it('[NX-39-R37] each phase switch removes its screens and reads and leaves export and erase working', async () => {
    // Built with nothing on (every test build, and production): no phase may run, whatever the remote config holds.
    // A kill switch can pause; nothing remote can start a phase.
    for (const phase of PHASES) {
      expect(mediaPhaseBuilt(phase), phase).toBe(false);
      for (const config of CONFIGS) expect(mediaPhaseMayRun(phase, config), `${phase} ${JSON.stringify(config)}`).toBe(false);
    }

    // Every switch on: every phase may run with no remote config.
    allSwitches(true);
    for (const phase of PHASES) expect(mediaPhaseMayRun(phase, null), phase).toBe(true);

    // One switch off takes its phase and every phase built on it, and nothing else.
    for (const off of PHASES) {
      allSwitches(true);
      setMediaPhaseForTests(off, false);
      const gone = goneWith(off);
      for (const phase of PHASES) expect(mediaPhaseMayRun(phase, null), `${off} off: ${phase}`).toBe(!gone.has(phase));
    }
    // The chain the table implies: P0 off removes every picture phase; P2b off removes P2c; P4a stands alone.
    expect([...goneWith('photos')].sort()).toEqual(['libraryChooser', 'mediaMetadata', 'moments', 'momentsBackground', 'photos', 'video']);
    expect([...goneWith('moments')].sort()).toEqual(['moments', 'momentsBackground']);
    expect([...goneWith('occasions')]).toEqual(['occasions']);

    // Each remote key pauses the phases that name it and the phases built on them, and only `true` pauses.
    allSwitches(true);
    for (const key of PAUSE_KEYS) {
      const paused = pausedBy(key);
      for (const phase of PHASES) {
        expect(mediaPhaseMayRun(phase, { killSwitches: { [key]: true } }), `${key}: ${phase}`).toBe(!paused.has(phase));
        for (const notTrue of [false, 'true', 1, null]) expect(mediaPhaseMayRun(phase, { killSwitches: { [key]: notTrue } }), `${key}=${String(notTrue)}: ${phase}`).toBe(true);
      }
    }
    // The remote `photos` switch removes P2a and every later picture phase (the row's drill), and leaves P4a.
    expect([...pausedBy('photos')].sort()).toEqual(['libraryChooser', 'mediaMetadata', 'moments', 'momentsBackground', 'photos', 'video']);
    for (const key of PAUSE_KEYS) expect(KILL_SWITCH_KEYS as readonly string[], `${key} is a key the signed config can carry`).toContain(key);

    // P0 is the one phase with screens today. Every screen that draws a P0 surface asks photoSurfaces with the build
    // switch, and with the switch off nothing draws, paused or not; Home's photo start is absent too.
    const p0Callers = (await nameScan()).scanned.filter((f) => f.startsWith(SRC + sep) && /\.tsx?$/.test(f)).filter((f) => /\bphotoSurfaces\(/.test(stripComments(readFileSync(f, 'utf8'))) && !f.endsWith(join('photos', 'flag.ts')));
    expect(p0Callers.length).toBeGreaterThan(0);
    for (const f of p0Callers) {
      const calls = stripComments(readFileSync(f, 'utf8')).match(/photoSurfaces\(\{[^}]*\}\)/g) ?? [];
      expect(calls.length, relative(SRC, f)).toBeGreaterThan(0);
      for (const c of calls) expect(c, relative(SRC, f)).toMatch(/build:\s*photosBuildEnabled\(\)/);
    }
    allSwitches(false);
    expect(photosBuildEnabled()).toBe(false);
    for (const paused of [false, true]) {
      expect(photoSurfaces({ build: photosBuildEnabled(), paused })).toEqual({ start: false, lens: false, addActions: false });
      expect(photoStartShows(paused)).toBe(false);
    }

    // Export and Erase read no switch: in everything they import, the only switch read is the picker registration.
    const closure = closureOf(DATA_RIGHT_ENTRIES);
    expect(closure.map((f) => relative(SRC, f))).toEqual(expect.arrayContaining(['app/settings/export.tsx', 'app/settings/erase.tsx', 'components/settings/wipe.logic.ts', 'lib/export/index.ts', 'lib/erase-everything.ts', 'lib/store.ts', 'lib/photos/device.ts', 'app/settings/index.tsx', 'app/settings/_layout.tsx', 'app/_layout.tsx', 'app/+native-intent.tsx', 'app/(tabs)/_layout.tsx', 'app/(tabs)/you.tsx', 'components/onboarding/new-phone-screens.tsx', 'app/onboarding.tsx']));
    expect(switchReads(closure)).toEqual(ALLOWED_IN_DATA_RIGHTS);

    // Export works with every switch off: the plan is the same as with every switch on (nothing a switch hides is
    // dropped from a parent's copy of their book).
    // The plan's two writers (readerFor, readmeFor) are compared by what they write, with no picture written and with
    // every one, and with and without the pictures section.
    const planText = (plan: ReturnType<typeof planExport>) => {
      const { readerFor, readmeFor, ...data } = plan;
      const all = new Set(plan.photos.map((p) => p.entryId));
      return { ...data, reader: [readerFor(new Set()), readerFor(all)], readme: [readmeFor(false), readmeFor(true)] };
    };
    allSwitches(true);
    const planOn = planText(planExport(ashaSnapshot()));
    allSwitches(false);
    const planOff = planText(planExport(ashaSnapshot()));
    expect(planOff.textFiles.length).toBeGreaterThan(0);
    expect(planOff).toEqual(planOn);

    // And erase works with every switch off: the letter's picture file and its row go.
    const db = phoneWithPicture('0858');
    const files = expoPhotoFiles();
    await files.write('m1.jpg', Uint8Array.of(1, 2, 3));
    expect(await files.list()).toEqual(['m1.jpg']);
    erasePictureOf('e1');
    expect(await files.list()).toEqual([]);
    expect(db.all('SELECT id FROM entry_media')).toEqual([]);
    // About 3 s alone; vitest's default 5 s was hit once under a full run on 4 cores (Review B).
  }, 20_000);

  it('[NX-39-R37] positive control: a switch read added to an export or erase function is caught', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx39-r37-'));
    try {
      const file = join(dir, 'copy.ts');
      writeFileSync(file, "import { mediaPhaseMayRun } from './capabilities';\nexport function exportCopy() {\n  if (!mediaPhaseMayRun('photos', null)) return;\n}\n");
      expect(switchReads([file])[0]).toMatch(/copy\.ts#exportCopy$/);
      writeFileSync(file, 'export const eraseAll = () => { if (photosBuildEnabled()) return; };\n');
      expect(switchReads([file])[0]).toMatch(/copy\.ts#eraseAll$/);
      writeFileSync(file, "import { mediaPhaseMayRun as gate } from './capabilities';\nexport function exportSnapshot() {\n  return gate('photos', null);\n}\n");
      expect(switchReads([file])[0]).toMatch(/copy\.ts#exportSnapshot$/);
      // Review B M4 and M5: a copy into a local, and `.call`, are references too.
      writeFileSync(file, "import { mediaPhaseMayRun } from './capabilities';\nexport function exportPlan() {\n  const gate = mediaPhaseMayRun;\n  return gate('photos', null);\n}\n");
      expect(switchReads([file])).toEqual([expect.stringMatching(/copy\.ts#exportPlan$/)]);
      writeFileSync(file, "import { mediaPhaseMayRun } from './capabilities';\nconst gate = mediaPhaseMayRun;\nexport function exportPlan() {\n  return gate('photos', null);\n}\n");
      expect(switchReads([file])).toEqual([expect.stringMatching(/copy\.ts#<module>$/)]);
      writeFileSync(file, "import { mediaPhaseBuilt } from './capabilities';\nexport function eraseEverything() {\n  return mediaPhaseBuilt.call(null, 'photos');\n}\n");
      expect(switchReads([file])).toEqual([expect.stringMatching(/copy\.ts#eraseEverything$/)]);
      // Review B N3: a barrel that renames a reader, and the eraser that imports the new name, are both reads.
      const barrel = join(dir, 'barrel.ts');
      writeFileSync(barrel, "export { mediaPhaseBuilt as phaseOn } from './capabilities';\n");
      writeFileSync(file, "import { phaseOn } from './barrel';\nexport function eraseEverything() {\n  if (phaseOn('video')) return;\n}\n");
      expect(switchReads([barrel, file])).toEqual([expect.stringMatching(/barrel\.ts#<module>$/), expect.stringMatching(/copy\.ts#eraseEverything$/)]);
      writeFileSync(barrel, "import { mediaPhaseMayRun } from './capabilities';\nexport { mediaPhaseMayRun as gate };\n");
      expect(switchReads([barrel])).toEqual([expect.stringMatching(/barrel\.ts#<module>$/)]);
      // Review A X7: a reader looked up by a string key, written in place or kept in a const.
      writeFileSync(file, "import * as caps from './capabilities';\nexport function eraseEverything() {\n  if (caps['mediaPhaseBuilt']('video')) return;\n}\n");
      expect(switchReads([file])).toEqual([expect.stringMatching(/copy\.ts#eraseEverything$/)]);
      writeFileSync(file, "import * as caps from './capabilities';\nconst key = `photosBuildEnabled`;\nexport function exportPlan() {\n  return (caps as Record<string, () => boolean>)[key]();\n}\n");
      expect(switchReads([file])).toEqual([expect.stringMatching(/copy\.ts#<module>$/)]);
      // Review A X3: a JavaScript helper an eraser imports is in the closure, and its read is seen.
      writeFileSync(join(dir, 'erase-gate.js'), "import { mediaPhaseBuilt } from './capabilities';\nexport function eraseGate() {\n  return mediaPhaseBuilt('video');\n}\n");
      writeFileSync(join(dir, 'erase-mod.mjs'), "export { mediaPhaseMayRun as gateMjs } from './capabilities';\n");
      writeFileSync(file, "import { eraseGate } from './erase-gate.js';\nimport { gateMjs } from './erase-mod.mjs';\nexport function eraseEverything() {\n  if (eraseGate() || gateMjs('video', null)) return;\n}\n");
      const jsClosure = closureOf([file]);
      expect(jsClosure.map((f) => basename(f))).toEqual(['copy.ts', 'erase-gate.js', 'erase-mod.mjs']);
      expect(switchReads(jsClosure)).toEqual([
        expect.stringMatching(/copy\.ts#eraseEverything$/),
        expect.stringMatching(/erase-gate\.js#eraseGate$/),
        expect.stringMatching(/erase-mod\.mjs#<module>$/),
      ]);
      // Review A M2: a side-effect import, in either quote, is followed, and the gate it pulls in is a read (a module
      // that sets an erase policy from mediaPhaseBuilt('video'), imported by `import './erase-gate2';` from the eraser).
      expect(importSpecs("import './a';\nimport \"b\";\nimport'./c';\nexport * from './d';\nimport type { E } from './e';\n")).toEqual(['./a', 'b', './c', './d', './e']);
      writeFileSync(join(dir, 'erase-policy.ts'), 'export const erasePolicy = { keepPictures: false };\n');
      writeFileSync(join(dir, 'erase-gate2.ts'), "import { mediaPhaseBuilt } from './capabilities';\nimport { erasePolicy } from './erase-policy';\nerasePolicy.keepPictures = mediaPhaseBuilt('video');\n");
      writeFileSync(join(dir, 'erase-side.js'), "import { mediaPhaseMayRun } from './capabilities';\nexport const sideOn = mediaPhaseMayRun('video', null);\n");
      writeFileSync(file, "import './erase-gate2';\nimport \"./erase-side.js\";\nimport { erasePolicy } from './erase-policy';\nexport function eraseEverything() {\n  if (erasePolicy.keepPictures) return;\n}\n");
      const sideClosure = closureOf([file]);
      expect(sideClosure.map((f) => basename(f))).toEqual(['copy.ts', 'erase-gate2.ts', 'erase-policy.ts', 'erase-side.js']);
      expect(switchReads(sideClosure)).toEqual([expect.stringMatching(/erase-gate2\.ts#<module>$/), expect.stringMatching(/erase-side\.js#<module>$/)]);
      // Review A P1: a clean base file with an iOS file next to it that reads a switch. Metro ships the iOS file on iOS,
      // so the closure follows every platform variant (base, `.ios`, `.native`, and under an index folder too).
      writeFileSync(join(dir, 'erase-gate3.ts'), 'export const keepVideoPictures = (): boolean => false;\n');
      writeFileSync(join(dir, 'erase-gate3.ios.ts'), "import { mediaPhaseBuilt } from './capabilities';\nexport const keepVideoPictures = (): boolean => mediaPhaseBuilt('video');\n");
      mkdirSync(join(dir, 'erase-dir'));
      writeFileSync(join(dir, 'erase-dir', 'index.ts'), 'export const keepAudio = false;\n');
      writeFileSync(join(dir, 'erase-dir', 'index.native.tsx'), "import { mediaPhaseMayRun } from '../capabilities';\nexport const keepAudio = mediaPhaseMayRun('video', null);\n");
      writeFileSync(file, "import { keepVideoPictures } from './erase-gate3';\nimport { keepAudio } from './erase-dir';\nexport function eraseEverything() {\n  if (keepVideoPictures() || keepAudio) return;\n}\n");
      expect(resolveImport(file, './erase-gate3').map((f) => basename(f))).toEqual(['erase-gate3.ios.ts', 'erase-gate3.ts']);
      const iosClosure = closureOf([file]);
      expect(iosClosure.map((f) => relative(dir, f))).toEqual(['copy.ts', join('erase-dir', 'index.native.tsx'), join('erase-dir', 'index.ts'), 'erase-gate3.ios.ts', 'erase-gate3.ts']);
      expect(switchReads(iosClosure)).toEqual([expect.stringMatching(/index\.native\.tsx#<module>$/), expect.stringMatching(/erase-gate3\.ios\.ts#keepVideoPictures$/)]);
      // Review A round 8, P2: a clean route with an iOS route next to it that reads a switch. Nothing imports a route,
      // so the closure starts from each entry's platform variants too (startFilesFor), `.ios` and `.native` alike.
      const routes = join(dir, 'app', 'settings');
      mkdirSync(routes, { recursive: true });
      const route = join(routes, 'erase.tsx');
      writeFileSync(route, 'export default function EraseScreen() {\n  const askToErase = () => undefined;\n  return askToErase;\n}\n');
      writeFileSync(join(routes, 'erase.ios.tsx'), "import { mediaPhaseBuilt } from '../../capabilities';\nexport default function EraseScreen() {\n  const askToErase = () => {\n    if (mediaPhaseBuilt('video')) return;\n  };\n  return askToErase;\n}\n");
      writeFileSync(join(routes, 'export.tsx'), 'export default function ExportScreen() {\n  return null;\n}\n');
      writeFileSync(join(routes, 'export.native.tsx'), "import { mediaPhaseMayRun } from '../../capabilities';\nexport default function ExportScreen() {\n  return mediaPhaseMayRun('photos', null);\n}\n");
      expect(switchReads([route])).toEqual([]);
      expect(startFilesFor(route).map((f) => basename(f))).toEqual(['erase.tsx', 'erase.ios.tsx']);
      const routeClosure = closureOf([route, join(routes, 'export.tsx')]);
      expect(routeClosure.map((f) => relative(dir, f))).toEqual([join('app', 'settings', 'erase.ios.tsx'), join('app', 'settings', 'erase.tsx'), join('app', 'settings', 'export.native.tsx'), join('app', 'settings', 'export.tsx')]);
      expect(switchReads(routeClosure)).toEqual([expect.stringMatching(/erase\.ios\.tsx#askToErase$/), expect.stringMatching(/export\.native\.tsx#ExportScreen$/)]);
      // BL-2275 (PR #2124 Review A L2): the real Settings home with its Export row wrapped in a switch is a read there.
      // Settings home is a closure entry (above), so this mutant fails the R37 check; on the real file there is none.
      const home = join(SRC, 'app', 'settings', 'index.tsx');
      const homeText = readFileSync(home, 'utf8');
      const exportRow = '<ListRow title={h.exportLabel}';
      expect(homeText.split(exportRow), 'BL-2275 case: the Export row in settings/index.tsx moved; update its anchor here').toHaveLength(2);
      const wrapped = homeText.replace(exportRow, `{photosBuildEnabled() && ${exportRow}`).replace(/(<ListRow title=\{h\.exportLabel\}[^\n]*\/>)/, '$1}');
      expect(wrapped, 'BL-2275 case: the Export row is no longer on one line; update the wrap here').toMatch(/\{photosBuildEnabled\(\) && <ListRow title=\{h\.exportLabel\}[^\n]*\/>\}/);
      const homeMutant = join(routes, 'index.tsx');
      writeFileSync(homeMutant, `import { photosBuildEnabled } from '@/lib/photos/flag';\n${wrapped}`);
      expect(switchReads([home])).toEqual([]);
      expect(switchReads([homeMutant])).toEqual([expect.stringMatching(/index\.tsx#Settings$/)]);
      // and the names an import or a declaration gives are not reads
      writeFileSync(file, "import { mediaPhaseBuilt } from './capabilities';\nexport { mediaPhaseBuilt };\nexport const keys = { mediaPhaseBuilt: 1, 'photosPaused': 2 };\n");
      expect(switchReads([file])).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[NX-39-R37] the phase override is for tests only, and goes back to the build value', () => {
    setMediaPhaseForTests('occasions', true);
    expect(mediaPhaseBuilt('occasions')).toBe(true);
    const saved = process.env.VITEST;
    delete process.env.VITEST;
    try {
      expect(() => setMediaPhaseForTests('occasions', false)).toThrow(/tests only/);
      expect(() => setMediaPhaseForTests('photos', true)).toThrow(/tests only/);
    } finally {
      process.env.VITEST = saved;
    }
    // the refused calls changed nothing
    expect(mediaPhaseBuilt('occasions')).toBe(true);
    expect(mediaPhaseBuilt('photos')).toBe(false);
    setMediaPhaseForTests('occasions', null);
    expect(mediaPhaseBuilt('occasions')).toBe(false);
  });

  it('[NX-39-R37] P0\'s screens read the same variable, with the same rule and the same pause, as its switch here', () => {
    // lib/photos/flag.ts draws P0's surfaces; it must agree with capabilities.ts, or one could be on while the other is off.
    for (const v of [undefined, null, '', 'off', 'on', ' ON ', 'On', 'true', '1', 'yes']) expect(parsePhotosFlag(v), String(v)).toBe(parseServerFeatures(v));
    expect(stripComments(readFileSync(join(SRC, 'lib', 'photos', 'flag.ts'), 'utf8'))).toMatch(/parsePhotosFlag\(process\.env\.EXPO_PUBLIC_PHOTOS\)/);
    // P0's reader, word for word, as capabilities.ts's are below (Review B M4: a `HermesInternal` branch in
    // photosBuildEnabled would turn P0's screens on in a release build alone and pass every test run in Node).
    const flag = parse(join(SRC, 'lib', 'photos', 'flag.ts'));
    expect(bodyIn(flag, 'parsePhotosFlag'), PIN).toBe("(raw ?? '').trim().toLowerCase() === 'on'");
    expect(statementsDeclaring(flag, 'BUILD_VALUE'), PIN).toEqual(['const BUILD_VALUE: boolean = parsePhotosFlag(process.env.EXPO_PUBLIC_PHOTOS);']);
    expect(statementsDeclaring(flag, 'testOverride'), PIN).toEqual(['let testOverride: boolean | null = null;']);
    expect(bodyIn(flag, 'photosBuildEnabled'), PIN).toBe('testOverride ?? BUILD_VALUE');
    expect(bodyIn(flag, 'photoSurfaces'), PIN).toBe('{ const on = input.build && !input.paused; return { start: on, lens: on, addActions: on }; }');
    // and nothing else in it touches the build value or the override: declared, set by setPhotosForTest, read once
    const flagCode = stripComments(readFileSync(join(SRC, 'lib', 'photos', 'flag.ts'), 'utf8'));
    expect(flagCode.match(/\bBUILD_VALUE\b/g)?.length, PIN).toBe(2);
    expect(flagCode.match(/\btestOverride\b/g)?.length, PIN).toBe(3);
    setMediaPhaseForTests('photos', true);
    for (const config of CONFIGS) {
      expect(photosPaused(config as Parameters<typeof photosPaused>[0]), JSON.stringify(config)).toBe(!mediaPhaseMayRun('photos', config));
    }
  });

  it('[NX-39-R37] no screen or read goes round a switch: each phase variable is named in capabilities.ts only (and P0 in lib/photos/flag.ts), in any spelling, anywhere a build reads code', async () => {
    // Expo inlines `process.env.NAME`, `process.env?.NAME`, `process.env['NAME']` and `process['env'].NAME` alike
    // (babel-preset-expo, plugins/inline-env-vars), so the scan is for the bare name anywhere in code (Review B N1, N2),
    // in every code file of apps/mobile and of the packages that vitest does not run (nameScan above).
    const CAPS = 'apps/mobile/src/lib/capabilities.ts';
    const FLAG = 'apps/mobile/src/lib/photos/flag.ts';
    // Test support, not a read: media-log-canary.test.ts gates the eas.json names this file lists (NX-39-R30). Vitest
    // does not collect it, so it is scanned like any other file, and it may name them only while every file that
    // imports it is one vitest runs, so no bundle can hold it (checked below).
    const CANARY = 'apps/mobile/test/support/media-log-canary.ts';
    const { walked, scanned, skipped, outside } = await nameScan();
    const rels = new Set(scanned.map(repoRel));
    // The roots are apps/mobile, every package and every folder Metro watches but node_modules (Review A M6).
    expect(METRO_WATCH.length).toBeGreaterThan(0);
    for (const d of METRO_WATCH) expect(inNodeModules(d + sep) || WALK_ROOTS.includes(d), `Metro watches ${d}`).toBe(true);
    expect(WALK_ROOTS.map(repoRel)).toEqual(expect.arrayContaining(['apps/mobile', 'apps/web', 'experiments', 'packages/core', 'packages/design-tokens']));
    // The walk reaches what the root list missed (Review A N1 to N3, Review B B1 to B6) as well as src and the packages.
    expect([...rels]).toEqual(
      expect.arrayContaining([
        CAPS,
        FLAG,
        CANARY,
        'apps/mobile/app.config.ts',
        'apps/mobile/metro.config.js',
        'apps/mobile/shims/decode-uri-component.js',
        'apps/mobile/web-preview/sqlite-worker-channel.js',
        'apps/mobile/modules/scribe-photo/index.ts',
        'apps/mobile/src/lib/packs/__tests__/memory-ports.ts',
        'packages/core/src/index.ts',
        'packages/content/src/index.ts',
        'packages/brand/index.ts',
        'packages/design-tokens/fonts/index.ts',
        'packages/design-tokens/textures/index.ts',
        'experiments/gate.ts',
        'apps/web/e2e/health.e2e.ts',
      ]),
    );
    // Every code file a package exports (its main and each `exports` entry) is scanned, so a folder that the walk skips
    // can never hold one. apps/web and experiments export nothing; their files are walked like the rest.
    for (const [name, ws] of WORKSPACES) {
      if (!ws.dir.startsWith(PACKAGES + sep)) continue;
      const targets = [ws.main, ...Object.values(ws.exports ?? {})].filter((t): t is string => !!t && CODE_FILE.test(t) && !t.includes('*'));
      expect(targets.length, name).toBeGreaterThan(0);
      for (const t of targets) expect(rels.has(repoRel(join(ws.dir, t))), `${name} exports ${t}`).toBe(true);
    }
    // What is skipped is the files vitest runs: this one, the component suite, each package's tests.
    expect(skipped.map(repoRel)).toEqual(expect.arrayContaining(['apps/mobile/test/media-switches.test.ts', 'apps/mobile/test/capabilities.test.ts', 'packages/content/test/claims-capabilities.test.ts']));
    expect(skipped.some((f) => repoRel(f).startsWith('apps/mobile/test/component/'))).toBe(true);
    // Every walked file is scanned or skipped; what is scanned beyond the walk is only what a scanned file imports.
    const scannedSet = new Set(scanned);
    for (const f of walked) expect(scannedSet.has(f) || skipped.includes(f), repoRel(f)).toBe(true);
    expect(scanned.length + skipped.length).toBe(walked.length + outside.length);
    for (const f of outside) expect(inNodeModules(f), repoRel(f)).toBe(false);

    const named: Record<string, string[]> = Object.fromEntries(SWITCH_NAMES.map((n) => [n, []]));
    const counts: Record<string, Record<string, number>> = {};
    for (const f of scanned) {
      const rel = repoRel(f);
      counts[rel] = nameMentions(f);
      for (const n of SWITCH_NAMES) if (counts[rel][n] > 0) named[n].push(rel);
    }
    const CANARY_NAMES = ['EXPO_PUBLIC_PHOTO_MOMENTS', 'EXPO_PUBLIC_MOMENTS_BACKGROUND'];
    // The store gate (scripts/release/store-flags.mjs) is a Node script, reached now that the scan follows imports out
    // of the walk (Review A M6). It names switches for the release gates only: each STORE_FLAGS row's `env`
    // (preflight-testflight.mjs, store-flags.test.ts) and each entry of G6_CARD_FLAGS, which spreads those rows (gate
    // G6 and both store preflights, BL-2273). The allowance is that one file, the names G6_CARD_FLAGS lists, once each,
    // and only as names in those two lists with no `process` in the file (storeGateNameProblems), while no file under
    // src reaches it by import, so no bundle can hold it (checked below). A list of switch names in any other file, a
    // release script included, fails here: import G6_CARD_FLAGS, or add that file here in a reviewed diff.
    const STORE_GATE = 'scripts/release/store-flags.mjs';
    const STORE_GATE_NAMES = SWITCH_NAMES.filter((n) => (G6_CARD_FLAGS as readonly string[]).includes(n));
    for (const s of MEDIA_PHASE_SWITCHES) {
      const expected = [CAPS, ...(s.phase === 'photos' ? [FLAG] : []), ...(CANARY_NAMES.includes(s.env) ? [CANARY] : []), ...(STORE_GATE_NAMES.includes(s.env) ? [STORE_GATE] : [])];
      expect(named[s.env].sort(), s.env).toEqual(expected.sort());
    }
    // capabilities.ts names each one twice, its row in MEDIA_PHASE_SWITCHES and its one read (R39 pins both), so a
    // second read in another spelling there (N1: `process.env?.EXPO_PUBLIC_VIDEO` in mediaPhaseMayRun) fails here.
    expect(counts[CAPS]).toEqual(Object.fromEntries(SWITCH_NAMES.map((n) => [n, 2])));
    // flag.ts names P0's once, in its one read, and no other switch.
    expect(counts[FLAG]).toEqual(Object.fromEntries(SWITCH_NAMES.map((n) => [n, n === 'EXPO_PUBLIC_PHOTOS' ? 1 : 0])));
    // the canary list names its two once each, and only files vitest runs import it
    expect(counts[CANARY]).toEqual(Object.fromEntries(SWITCH_NAMES.map((n) => [n, CANARY_NAMES.includes(n) ? 1 : 0])));
    const importers = walked.filter((f) => importsOf(f).includes(join(REPO, CANARY)));
    expect(importers.map(repoRel)).toEqual(['apps/mobile/test/media-log-canary.test.ts']);
    for (const f of importers) expect(skipped, repoRel(f)).toContain(f);
    // the store gate names each of its switches once, and nothing the app's code imports, at any depth, reaches it or
    // the canary list
    expect(counts[STORE_GATE]).toEqual(Object.fromEntries(SWITCH_NAMES.map((n) => [n, STORE_GATE_NAMES.includes(n) ? 1 : 0])));
    expect(storeGateNameProblems(join(REPO, STORE_GATE))).toEqual([]);
    const appReach = closureOf(scanned.filter((f) => f.startsWith(SRC + sep))).map(repoRel);
    expect(appReach.length).toBeGreaterThan(500);
    expect(appReach).not.toContain(STORE_GATE);
    expect(appReach).not.toContain(CANARY);
    // The walk reads about 1,700 files and parses the 1,000 or so it scans: about 2 s alone, so the R37 main test's
    // 20 s, as for any slow test here (Review A note 1: the default 5 s was hit under load).
  }, 20_000);

  it('[NX-39-R37] positive control: the scan skips only what vitest runs, and follows an import into a test file', async () => {
    const { runs } = await nameScan();
    const isRun = (rel: string) => runs.some((r) => collectedBy(r, join(REPO, rel)));
    for (const f of ['apps/mobile/src/lib/a.test.ts', 'apps/mobile/test/a.test.ts', 'apps/mobile/test/component/a.test.tsx', 'apps/mobile/src/lib/packs/a.test.ts', 'packages/core/test/a.test.ts', 'packages/api/test/a.test.ts', 'packages/content/test/a.spec.ts']) {
      expect(isRun(f), f).toBe(true);
    }
    // Review B B3 to B5, Review A N3: names a bundle can hold that no vitest run collects.
    for (const f of [
      'apps/mobile/src/lib/video.spec.ts',
      'apps/mobile/src/lib/video.test.js',
      'apps/mobile/src/lib/a.test.tsx',
      'apps/mobile/src/lib/remote/__tests__/gate.ts',
      'apps/mobile/src/lib/video.test.gate.ts',
      'apps/mobile/test/helpers/gate.ts',
      'apps/mobile/shims/gate.js',
      'apps/mobile/metro.config.js',
      'packages/design-tokens/fonts/index.ts',
      'packages/api/src/a.spec.ts',
    ]) {
      expect(isRun(f), f).toBe(false);
    }
    const dir = mkdtempSync(join(tmpdir(), 'nx39-scan-'));
    try {
      const gate = join(dir, 'gate.test.ts');
      const alone = join(dir, 'alone.test.ts');
      const screen = join(dir, 'screen.ts');
      writeFileSync(gate, 'export const on = !!process.env?.EXPO_PUBLIC_VIDEO;\n');
      writeFileSync(alone, "import { on } from './gate.test';\nexport const b = on;\n");
      writeFileSync(screen, 'export const a = 1;\n');
      const byName = (f: string) => f.endsWith('.test.ts');
      expect(scanSet([gate, alone, screen], byName)).toEqual({ scanned: [screen], skipped: [alone, gate].sort(), outside: [] });
      // a screen that imports a test file puts it in the bundle, so it is scanned, and its read is counted
      writeFileSync(screen, "import { on } from './gate.test';\nexport const a = on;\n");
      expect(scanSet([gate, alone, screen], byName).scanned).toEqual([gate, screen].sort());
      expect(nameMentions(gate).EXPO_PUBLIC_VIDEO).toBe(1);
      // Review A M2: so does a side-effect import of it, in either quote
      for (const line of ["import './gate.test';\n", 'import "./gate.test";\n']) {
        writeFileSync(screen, `${line}export const a = 1;\n`);
        expect(scanSet([gate, alone, screen], byName).scanned, line).toEqual([gate, screen].sort());
      }
      // Review A M6: a file outside every walked root that a scanned file imports is scanned too
      mkdirSync(join(dir, 'away'));
      const away = join(dir, 'away', 'video-gate.ts');
      writeFileSync(away, 'export const videoOn: boolean = !!process.env.EXPO_PUBLIC_VIDEO;\n');
      writeFileSync(screen, "export { videoOn } from './away/video-gate';\n");
      expect(scanSet([gate, alone, screen], byName)).toEqual({ scanned: [away, screen].sort(), skipped: [alone, gate].sort(), outside: [away] });
      // The walk lists what git lists, skips a tool's output folder only directly under the root, and node_modules at
      // any depth (Review A M1, Review B M1: src/lib/build/video-gate.ts is source).
      const repo = join(dir, 'repo');
      for (const f of ['src/lib/build/video-gate.ts', 'src/dist/a.ts', 'src/a.ts', 'build/out.js', 'dist/out.js', 'coverage/x.js', '.expo/x.js', 'node_modules/p/i.js', 'src/node_modules/p/i.js', 'src/ignored/x.ts', 'src/notes.md']) {
        mkdirSync(dirname(join(repo, f)), { recursive: true });
        writeFileSync(join(repo, f), 'export {};\n');
      }
      writeFileSync(join(repo, '.gitignore'), 'ignored/\n');
      execFileSync('git', ['init', '-q'], { cwd: repo });
      expect(walkTree(repo).map((f) => posix(relative(repo, f))).sort()).toEqual(['src/a.ts', 'src/dist/a.ts', 'src/lib/build/video-gate.ts']);
      // the scripts are read as vitest reads them, and a command the scan does not understand fails
      mkdirSync(join(dir, 'pkg'));
      const scripts = (s: Record<string, string>) => writeFileSync(join(dir, 'pkg', 'package.json'), JSON.stringify({ name: 'x', scripts: s }));
      scripts({ test: 'vitest run', cover: 'vitest run --config v.config.ts && node report.mjs' });
      expect(vitestConfigsOf(join(dir, 'pkg'))).toEqual([null, join(dir, 'pkg', 'v.config.ts')]);
      writeFileSync(join(dir, 'pkg', 'vitest.config.ts'), 'export default {};\n');
      expect(vitestConfigsOf(join(dir, 'pkg'))[0]).toBe(join(dir, 'pkg', 'vitest.config.ts'));
      scripts({ test: 'vitest run src/one.test.ts' });
      expect(() => vitestConfigsOf(join(dir, 'pkg'))).toThrow(/not read by the switch scan/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // 20 s: run alone (a -t filter), this test is the one that pays for the walk and the vitest configs.
  }, 20_000);

  it('[NX-39-R37] positive control: a switch name in any spelling Expo inlines is counted, and a comment is not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx39-names-'));
    try {
      const file = join(dir, 'flag.ts');
      const cases: Array<[string, number]> = [
        ["export const a = !!process.env?.EXPO_PUBLIC_VIDEO;\n", 1],
        ["export const a = !!process.env['EXPO_PUBLIC_VIDEO'];\n", 1],
        ['export const a = process["env"]?.EXPO_PUBLIC_VIDEO !== undefined;\n', 1],
        ['export const a = process.env?.["EXPO_PUBLIC_VIDEO"];\n', 1],
        ["export const a = process.env['EXPO\\u005fPUBLIC_VIDEO'];\n", 1],
        ["export const a = process.env[`EXPO_PUBLIC_VIDEO`];\n", 1],
        ["const s = '/*';\nexport const a = process.env?.EXPO_PUBLIC_VIDEO;\nconst t = '*/';\n", 1],
        ['// process.env?.EXPO_PUBLIC_VIDEO\n/* process.env.EXPO_PUBLIC_VIDEO */\nexport const a = 1;\n', 0],
        ["export const a = process.env.EXPO_PUBLIC_VIDEO_X;\n", 0],
      ];
      for (const [code, n] of cases) {
        writeFileSync(file, code);
        expect(nameMentions(file).EXPO_PUBLIC_VIDEO, code).toBe(n);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[NX-39-R37] positive control: the store gate may name a switch only in its two lists, and never read one', () => {
    const real = readFileSync(join(REPO, 'scripts', 'release', 'store-flags.mjs'), 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'nx39-gate-'));
    try {
      const file = join(dir, 'store-flags.mjs');
      const problemsWith = (code: string) => {
        writeFileSync(file, code);
        return storeGateNameProblems(file);
      };
      expect(problemsWith(real)).toEqual([]);
      const entry = "  'EXPO_PUBLIC_VIDEO', // NS-52, card 27 (E38)\n";
      expect(real).toContain(entry);
      const mutants: Array<[string, string]> = [
        ['a read in the file', `${real}\nexport const videoOn = process.env.EXPO_PUBLIC_VIDEO === 'on';\n`],
        ['a read by a computed name', `${real}\nexport const on = (n) => process.env[n];\n`],
        ['a second list of names', `${real}\nexport const MORE = Object.freeze(['EXPO_PUBLIC_VIDEO']);\n`],
        ['a name in a G6 entry that is not a plain string', real.replace(entry, '  `EXPO_PUBLIC_VIDEO`,\n')],
        ['a name in a STORE_FLAGS row that is not its env', real.replace("card: 'NX-39 P4a'", "card: 'EXPO_PUBLIC_OCCASIONS'")],
        ['a name in a function', `${real}\nexport function f() { return ['EXPO_PUBLIC_VIDEO']; }\n`],
      ];
      for (const [label, code] of mutants) {
        expect(code, label).not.toBe(real);
        expect(problemsWith(code).length, label).toBeGreaterThan(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

type Eas = { build: Record<string, { env?: Record<string, unknown>; distribution?: string; ios?: { simulator?: boolean }; extends?: string }> };
const readEas = (path = join(APP, 'eas.json')): Eas => JSON.parse(readFileSync(path, 'utf8'));
const isOff = (v: unknown) => v === undefined || String(v).trim().toLowerCase() === 'off';

/**
 * Problems with the phase switches in one eas.json: in production and in every store profile each switch is off, that
 * is not written or written `off` (store-flags.mjs reads off the same way). Every store profile writes each one as the
 * literal `off` (BL-858, E9; test/config.test.ts pins the names and values each profile writes), and the build reads a
 * missing name as off too, so either passes here.
 */
function phaseSwitchProblems(eas: Eas): string[] {
  const problems: string[] = [];
  const names = new Set([...storeProfiles(eas), 'production']);
  for (const name of [...names].sort()) {
    const env = (resolveProfile(eas.build, name)?.env ?? {}) as Record<string, unknown>;
    for (const s of MEDIA_PHASE_SWITCHES) if (!isOff(env[s.env])) problems.push(`${name} ${s.env}=${JSON.stringify(env[s.env])}`);
  }
  return problems;
}

describe('[NX-39-R39] the switches of section 3', () => {
  it('[NX-39-R39] every phase has a switch and each is off in production', () => {
    expect(MEDIA_PHASE_SWITCHES.map((s) => [s.nx39, s.env])).toEqual([
      ['P0', 'EXPO_PUBLIC_PHOTOS'],
      ['P1', 'EXPO_PUBLIC_MEDIA_METADATA'],
      ['P2a', 'EXPO_PUBLIC_LIBRARY_CHOOSER'],
      ['P2b', 'EXPO_PUBLIC_PHOTO_MOMENTS'], // NX-39 proposed the bare name MOMENTS; develop's name wins (CR-69 A5)
      ['P2c', 'EXPO_PUBLIC_MOMENTS_BACKGROUND'],
      ['P3', 'EXPO_PUBLIC_VIDEO'],
      ['P4a', 'EXPO_PUBLIC_OCCASIONS'],
    ]);
    // What each phase builds on and which remote keys pause it, written out here so a change to the table is a
    // reviewed change to this test too (Review A K3, K8: the loops in R37 build their expectations from the table).
    expect(MEDIA_PHASE_SWITCHES.map((s) => [s.nx39, s.phase, s.needs, s.pauseKeys])).toEqual([
      ['P0', 'photos', null, ['photos']],
      ['P1', 'mediaMetadata', 'photos', []],
      ['P2a', 'libraryChooser', 'photos', ['photoMoments']], // E6: photoMoments pauses library picking (NS-51)
      ['P2b', 'moments', 'photos', ['photoMoments']],
      ['P2c', 'momentsBackground', 'moments', []],
      ['P3', 'video', 'photos', ['videos']],
      ['P4a', 'occasions', null, []],
    ]);
    // and what each remote key pauses, with every switch on
    allSwitches(true);
    const pausedNow = (key: string) => PHASES.filter((p) => !mediaPhaseMayRun(p, { killSwitches: { [key]: true } })).sort();
    expect(PAUSE_KEYS).toEqual(['photoMoments', 'photos', 'videos']);
    expect(pausedNow('photos')).toEqual(['libraryChooser', 'mediaMetadata', 'moments', 'momentsBackground', 'photos', 'video']);
    expect(pausedNow('photoMoments')).toEqual(['libraryChooser', 'moments', 'momentsBackground']);
    expect(pausedNow('videos')).toEqual(['video']);
    allSwitches(null);
    // Expo inlines only a read written out in full: each variable is read once, literally, in capabilities.ts, through
    // parseServerFeatures into its own phase's build value (Review B M2: a `!!process.env...` read would turn `off` on).
    const code = stripComments(readFileSync(join(SRC, 'lib', 'capabilities.ts'), 'utf8'));
    const buildValues = code.match(/const MEDIA_PHASE_BUILD_VALUE: Readonly<Record<MediaPhase, boolean>> = \{\n([\s\S]*?)\n\};/)?.[1];
    expect(buildValues).toBeDefined();
    expect(buildValues!.split('\n')).toEqual(MEDIA_PHASE_SWITCHES.map((s) => `  ${s.phase}: parseServerFeatures(process.env.${s.env}),`));
    expect(code).toMatch(/const own = mediaPhaseTestOverride\[phase\] \?\? MEDIA_PHASE_BUILD_VALUE\[phase\];/);
    // The readers' bodies, word for word (Review A X6). The env test below runs them under vitest, where `__DEV__` is
    // undefined and Platform is a stand-in, so a branch on either (`if (!__DEV__ && phase === 'video') return true;`)
    // would turn a phase on in a release build alone and pass every other test here.
    const caps = parse(join(SRC, 'lib', 'capabilities.ts'));
    const bodyOf = (name: string) => bodyIn(caps, name);
    // parseServerFeatures decides what each inlined value means, and the override's initializer is the one value the
    // override starts from in a release build (Review A N5, N6: a `HermesInternal` branch in either passes every test
    // run in Node). Both live in capabilities.ts; they are pinned here without editing it.
    expect(bodyOf('parseServerFeatures'), PIN).toBe("{ return (raw ?? '').trim().toLowerCase() === 'on'; }");
    expect(statementsDeclaring(caps, 'mediaPhaseTestOverride'), PIN).toEqual(['let mediaPhaseTestOverride: Partial<Record<MediaPhase, boolean>> = {};']);
    expect(code.match(/\bfunction parseServerFeatures\b/g)?.length, PIN).toBe(1);
    expect(bodyOf('mediaPhaseSwitch'), PIN).toBe(
      "{ const s = MEDIA_PHASE_SWITCHES.find((m) => m.phase === phase); if (!s) throw new Error(`unknown media phase ${phase}`); return s; }",
    );
    expect(bodyOf('mediaPhaseBuilt'), PIN).toBe(
      '{ const s = mediaPhaseSwitch(phase); const own = mediaPhaseTestOverride[phase] ?? MEDIA_PHASE_BUILD_VALUE[phase]; return own && (s.needs === null || mediaPhaseBuilt(s.needs)); }',
    );
    expect(bodyOf('mediaPhaseMayRun'), PIN).toBe(
      '{ if (!mediaPhaseBuilt(phase)) return false; for (let s: MediaPhaseSwitch | null = mediaPhaseSwitch(phase); s; s = s.needs === null ? null : mediaPhaseSwitch(s.needs)) { if (s.pauseKeys.some((k) => config?.killSwitches?.[k] === true)) return false; } return true; }',
    );
    // and neither reader file branches on the build mode anywhere in its code
    for (const f of [join(SRC, 'lib', 'capabilities.ts'), join(SRC, 'lib', 'photos', 'flag.ts')]) {
      expect(stripComments(readFileSync(f, 'utf8')), relative(SRC, f)).not.toMatch(/\b__DEV__\b/);
    }
    // and nothing else touches the build values or the test override: MEDIA_PHASE_BUILD_VALUE is named at its
    // declaration and in the `own` line only, so no later write (guarded by the environment, say) can turn a phase on
    // after the pinned block (Review A N2); the override is named where it is declared, read in `own`, and in
    // setMediaPhaseForTests (copied, then replaced).
    expect(code.match(/\bMEDIA_PHASE_BUILD_VALUE\b/g)?.length).toBe(2);
    expect(code.match(/\bmediaPhaseTestOverride\b/g)?.length).toBe(4);
    for (const s of MEDIA_PHASE_SWITCHES) {
      expect(code.match(new RegExp(`process\\.env\\.${s.env}\\b`, 'g'))?.length, s.env).toBe(1);
      expect(code, s.env).toMatch(new RegExp(`\\n  ${s.phase}: parseServerFeatures\\(process\\.env\\.${s.env}\\),\\n`));
    }
    // production and every store profile leave each one off, and the build reads what production holds as off
    const eas = readEas();
    expect(storeProfiles(eas)).toContain('production');
    expect(phaseSwitchProblems(eas)).toEqual([]);
    const production = (resolveProfile(eas.build, 'production')?.env ?? {}) as Record<string, string | undefined>;
    for (const s of MEDIA_PHASE_SWITCHES) expect(parseServerFeatures(production[s.env]), s.env).toBe(false);
    // and the store-wide gates know every name: STORE_FLAGS (preflight and store-flags.test.ts) or G6's own list
    const g6 = readFileSync(join(APP, 'test', 'g6-production-flags-off.test.ts'), 'utf8');
    const storeFlagNames = STORE_FLAGS.map((f: { env: string }) => f.env);
    for (const s of MEDIA_PHASE_SWITCHES) expect(storeFlagNames.includes(s.env) || g6.includes(`'${s.env}'`), s.env).toBe(true);
  });

  it('[NX-39-R39] each switch is off for every value but `on`, read from the environment as a build reads it', async () => {
    // A fresh copy of capabilities.ts per value, with the variable set in process.env, as a bundle inlines it, read
    // through both mediaPhaseBuilt and mediaPhaseMayRun.
    // `on` is matched after trim and lower-case (parseServerFeatures, the rule of every switch in capabilities.ts and of
    // lib/photos/flag.ts), so `On` and ` ON ` are on; store-flags.mjs and G6 refuse any written value but `off` anyway.
    const OFF_VALUES: Array<string | undefined> = [undefined, '', '   ', 'off', ' OFF ', 'Off', 'true', '1', 'yes', 'no', 'onn', 'o n', 'enabled'];
    const ON_VALUES = ['on', 'On', ' ON '];
    const saved = Object.fromEntries(MEDIA_PHASE_SWITCHES.map((s) => [s.env, process.env[s.env]]));
    const builtWith = async (env: Record<string, string | undefined>): Promise<Record<MediaPhase, boolean>> => {
      for (const s of MEDIA_PHASE_SWITCHES) {
        const v = env[s.env];
        if (v === undefined) delete process.env[s.env];
        else process.env[s.env] = v;
      }
      vi.resetModules();
      const fresh = await import('../src/lib/capabilities');
      // What a screen asks, mediaPhaseMayRun, must give the same answer as the build value with no remote config and
      // with every remote key false (Review B N1: a second read of the variable inside mediaPhaseMayRun).
      const noKeys = { killSwitches: Object.fromEntries(PAUSE_KEYS.map((k) => [k, false])) };
      for (const p of PHASES) {
        expect(fresh.mediaPhaseMayRun(p, null), `${p} may run, ${JSON.stringify(env)}`).toBe(fresh.mediaPhaseBuilt(p));
        expect(fresh.mediaPhaseMayRun(p, noKeys), `${p} may run, keys false, ${JSON.stringify(env)}`).toBe(fresh.mediaPhaseBuilt(p));
      }
      return Object.fromEntries(PHASES.map((p) => [p, fresh.mediaPhaseBuilt(p)])) as Record<MediaPhase, boolean>;
    };
    try {
      for (const s of MEDIA_PHASE_SWITCHES) {
        // every phase it builds on is on, so only its own value decides
        const needed = Object.fromEntries(chain(s.phase).slice(1).map((p) => [switchOf(p).env, 'on']));
        for (const v of [...OFF_VALUES, ...ON_VALUES]) {
          const built = await builtWith({ ...needed, [s.env]: v });
          expect(built[s.phase], `${s.env}=${JSON.stringify(v)}`).toBe(ON_VALUES.includes(v as string));
          for (const p of chain(s.phase).slice(1)) expect(built[p], `${s.env}: ${p} needed and on`).toBe(true);
        }
      }
      // nothing set at all (production, every test build): every phase is off
      expect(Object.values(await builtWith({}))).toEqual(PHASES.map(() => false));
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      vi.resetModules();
    }
  });

  it('[NX-39-R39] mutant: a copy of eas.json with any one switch on in production or a store profile is caught', () => {
    for (const s of MEDIA_PHASE_SWITCHES) {
      for (const value of ['on', ' ON ', 'true']) {
        const copy = readEas();
        copy.build.production.env = { ...copy.build.production.env, [s.env]: value };
        expect(phaseSwitchProblems(copy), `${s.env}=${value}`).toEqual([`production ${s.env}=${JSON.stringify(value)}`]);
      }
      // written `off` is as good as not written
      const written = readEas();
      written.build.production.env = { ...written.build.production.env, [s.env]: 'off' };
      expect(phaseSwitchProblems(written), `${s.env}=off`).toEqual([]);
      const copy = readEas();
      copy.build.testflight.env = { ...copy.build.testflight.env, [s.env]: 'on' };
      expect(phaseSwitchProblems(copy), `testflight ${s.env}`).toEqual([`testflight ${s.env}="on"`]);
    }
  });
});

/**
 * Each place a file writes `process.env` or lets it go where a write could follow: an assignment, `delete`, `++` or
 * `--` on one of its keys or on `process.env` itself, `process.env` handed to anything (`Object.assign`,
 * `Reflect.set`, a local alias), `process` itself handed on, or `process` imported. A read of one key, and a spread
 * into a new object, are not. Comments are not code, so they never count.
 */
function processEnvWrites(file: string): string[] {
  const sf = parse(file);
  const out: string[] = [];
  const at = (n: ts.Node, what: string) => out.push(`${repoRel(file)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${what}`);
  const keyOf = (n: ts.Node): string | null =>
    ts.isPropertyAccessExpression(n) ? n.name.text : ts.isElementAccessExpression(n) ? (ts.isStringLiteralLike(n.argumentExpression) ? n.argumentExpression.text : '[computed]') : null;
  const isMemberOf = (n: ts.Node) => (ts.isPropertyAccessExpression(n.parent) || ts.isElementAccessExpression(n.parent)) && n.parent.expression === n;
  const isWriteTarget = (n: ts.Node): boolean => {
    const p = n.parent;
    if (ts.isParenthesizedExpression(p)) return isWriteTarget(p);
    if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
    if (ts.isDeleteExpression(p)) return true;
    if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(p.operator)) return true;
    return ts.isShorthandPropertyAssignment(p) || ts.isArrayLiteralExpression(p) || (ts.isPropertyAssignment(p) && p.initializer === n && ts.isObjectLiteralExpression(p.parent) && isWriteTarget(p.parent));
  };
  const isProcess = (n: ts.Node): boolean =>
    (ts.isIdentifier(n) && n.text === 'process' && !(isMemberOf(n.parent) === false && (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n))) ||
    (keyOf(n) === 'process' && ts.isIdentifier((n as ts.PropertyAccessExpression).expression) && ['globalThis', 'global', 'window', 'self'].includes(((n as ts.PropertyAccessExpression).expression as ts.Identifier).text));
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && /^(node:)?process$/.test(n.moduleSpecifier.text)) || (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteral(n.arguments[0]) && /^(node:)?process$/.test(n.arguments[0].text) && n.expression.getText(sf) === 'require')) {
      at(n, 'imports process');
    } else if (isProcess(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
      if (!isMemberOf(n)) at(n, 'hands process on');
      else if (keyOf(n.parent) === 'env' || keyOf(n.parent) === '[computed]') {
        const env = n.parent;
        if (isWriteTarget(env)) at(env, 'writes process.env');
        else if (isMemberOf(env)) {
          if (isWriteTarget(env.parent)) at(env.parent, `writes process.env ${keyOf(env.parent)}`);
        } else if (!ts.isSpreadAssignment(env.parent) && !ts.isSpreadElement(env.parent)) at(env, 'hands process.env on');
      }
    }
    n.forEachChild(visit);
  };
  visit(sf);
  return out;
}

/** The configs that run in the bundler's process, before Metro's transform workers copy process.env (Review A N4). */
const BUNDLER_CONFIGS = ['app.config.ts', 'metro.config.js', 'babel.config.js', 'babel.config.cjs', 'babel.config.mjs', 'babel.config.ts'].map((n) => join(APP, n));

/**
 * What an EAS builder sets on top of the profile's env (Review A M3): `EAS_BUILD=true` and the platform on every build,
 * and CI. A config read behind `process.env.EAS_BUILD === 'true'` shows only with these set, so each evaluation below is
 * run with them and without them.
 */
const EAS_BUILDER_ENV: Record<string, string> = { EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'ios', CI: '1' };

/** Every variable eas.json writes in any profile, the switches and EAS's own: what one evaluation sets or clears. */
const configVariables = (eas: Eas): string[] => [...new Set([...Object.values(eas.build).flatMap((p) => Object.keys(p.env ?? {})), ...SWITCH_NAMES, 'EAS_BUILD_PROFILE', 'EXPO_PUBLIC_E2E', ...Object.keys(EAS_BUILDER_ENV)])];

type Builder = 'eas' | 'local';
/**
 * NODE_ENV as a build may see it (Review A N7, Review B note): unset, as in the Xcode phase where expo-constants'
 * getAppConfig.js writes the embedded config, and `production`, as `expo export:embed` sets it. Never vitest's `test`.
 */
type NodeEnv = 'unset' | 'production';
const NODE_ENVS: NodeEnv[] = ['unset', 'production'];

/**
 * The child that evaluates app.config.ts once and exits. It reads `{ app, source }` as JSON on stdin, loads expo/config
 * from the app, and prints the config as JSON after a marker line. `source`, when given, is evaluated in the file's
 * place (a mutant, for the positive control), never written to disk: @expo/require-utils takes a loaded module from
 * the require cache as it is.
 */
const CONFIG_CHILD = `
const Module = require('node:module');
const path = require('node:path');
const nodeEnvSeen = process.env.NODE_ENV === undefined ? null : process.env.NODE_ENV;
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const { app, source } = JSON.parse(input);
  const req = Module.createRequire(path.join(app, 'package.json'));
  const file = path.join(app, 'app.config.ts');
  if (source !== undefined) {
    const ts = req('typescript');
    const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
    const mod = { exports: {}, loaded: true, id: file, filename: file };
    new Function('module', 'exports', 'require', '__dirname', '__filename', outputText)(mod, mod.exports, Module.createRequire(file), app, file);
    req.cache[file] = mod;
  }
  const { getConfig } = req('expo/config');
  const exp = getConfig(app, { skipSDKVersionRequirement: true, isPublicConfig: false }).exp;
  process.stdout.write('\\nNX39-NODE_ENV\\n' + JSON.stringify(nodeEnvSeen) + '\\nNX39-CONFIG\\n' + JSON.stringify(exp));
});
`;

/** V8's compile cache for the children: compiled code only, keyed by each file's text, so no module state is shared. */
const COMPILE_CACHE = mkdtempSync(join(tmpdir(), 'nx39-compile-'));
/** Every config child not yet settled, so a failing run waits for the rest before it asserts or removes a folder. */
const liveChildren = new Set<Promise<string>>();
/**
 * A copy of eas.json with the seven switches taken out of every profile. The store profiles write each one as `off`
 * (BL-858, E9), so the profile as written is no longer the unset case; the matrix below evaluates this copy for unset,
 * and the profile as written as one more setting.
 */
function withoutSwitches(eas: Eas): Eas {
  const copy = JSON.parse(JSON.stringify(eas)) as Eas;
  for (const p of Object.values(copy.build)) if (p.env) for (const n of SWITCH_NAMES) delete p.env[n];
  return copy;
}

/** Wait until every config child started so far has exited, passed or failed (Review B round 8, note 1). */
async function allChildrenSettled(): Promise<void> {
  while (liveChildren.size) await Promise.allSettled([...liveChildren]);
}
afterAll(async () => {
  await allChildrenSettled();
  rmSync(COMPILE_CACHE, { recursive: true, force: true });
});

/** At most this many children at once (one per core), so the matrix below runs in parallel. */
const CHILD_SLOTS = Math.max(2, availableParallelism());
let childrenRunning = 0;
const childQueue: Array<() => void> = [];
async function inChildSlot<T>(run: () => Promise<T>): Promise<T> {
  if (childrenRunning >= CHILD_SLOTS) await new Promise<void>((go) => childQueue.push(go));
  childrenRunning++;
  try {
    return await run();
  } finally {
    childrenRunning--;
    childQueue.shift()?.();
  }
}

/**
 * app.config.ts evaluated as one EAS build of `profile` evaluates it, in a fresh Node process of its own (Review B
 * round 7: a cleared require cache does not hold an ES module, so an `.mjs` helper app.config.ts imports was read once
 * per test run; a child process reads every module, CommonJS or ES, again). The child starts from this process's env
 * with every variable an evaluation sets or clears removed (configVariables: each one eas.json writes in any profile,
 * the seven switches, EAS_BUILD_PROFILE, EXPO_PUBLIC_E2E, EAS_BUILD, EAS_BUILD_PLATFORM and CI), and NODE_ENV,
 * NODE_OPTIONS, TEST and VITEST*. On top go the profile's env (eas.json, through `extends`), EAS_BUILD_PROFILE set to
 * its name, the builder variables as an EAS builder sets them (builder `eas`) or none (`local`), NODE_ENV unset or
 * `production` (never vitest's `test`; the child reports what it saw, and a mismatch fails the run), and `extra`. Every
 * other variable passes through as this process has it (Review B round 8, note 2): vite's MODE, DEV, PROD, SSR and
 * BASE_URL, any EXPO_PUBLIC_* that is neither a switch nor in eas.json, and any other EAS_BUILD_*. No switch value from
 * this process reaches the child. Returned as JSON, so it can be compared. `source` evaluates other text in the file's
 * place (a mutant, for the positive control), never written to disk.
 */
function appConfigFor(
  eas: Eas,
  profile: string,
  extra: Record<string, string> = {},
  opts: { builder?: Builder; nodeEnv?: NodeEnv; source?: string } = {},
): Promise<string> {
  const { builder = 'local', nodeEnv = 'unset', source } = opts;
  const env: Record<string, string> = {};
  const cleared = new Set([...configVariables(eas), 'NODE_ENV', 'NODE_OPTIONS', 'TEST']);
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !cleared.has(k) && !k.startsWith('VITEST')) env[k] = v;
  Object.assign(
    env,
    (resolveProfile(eas.build, profile)?.env ?? {}) as Record<string, string>,
    { EAS_BUILD_PROFILE: profile, NODE_COMPILE_CACHE: COMPILE_CACHE },
    builder === 'eas' ? EAS_BUILDER_ENV : {},
    nodeEnv === 'production' ? { NODE_ENV: 'production' } : {},
    extra,
  );
  const evaluated = inChildSlot(
    () =>
      new Promise<string>((done, fail) => {
        const child: ChildProcessWithoutNullStreams = spawn(process.execPath, ['-e', CONFIG_CHILD], { cwd: APP, env: env as NodeJS.ProcessEnv });
        let out = '';
        let err = '';
        child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
        child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
        child.on('error', fail);
        child.on('close', (code) => {
          const at = out.lastIndexOf('\nNX39-CONFIG\n');
          const envAt = out.lastIndexOf('\nNX39-NODE_ENV\n');
          if (code !== 0 || at < 0 || envAt < 0 || envAt > at) {
            fail(new Error(`app.config.ts evaluation (${builder} ${profile} NODE_ENV=${nodeEnv}) exited ${code}: ${err.slice(-2000)}`));
            return;
          }
          // Review B round 8, H2: an `unset` child really has no NODE_ENV (not vitest's `test`), and a `production`
          // child has `production`, as app.config.ts saw it.
          const seen = JSON.parse(out.slice(envAt + '\nNX39-NODE_ENV\n'.length, at)) as string | null;
          const want = nodeEnv === 'production' ? 'production' : null;
          if (seen !== want) fail(new Error(`app.config.ts evaluation (${builder} ${profile} NODE_ENV=${nodeEnv}) saw NODE_ENV=${JSON.stringify(seen)}, not ${JSON.stringify(want)}`));
          else done(out.slice(at + '\nNX39-CONFIG\n'.length));
        });
        child.stdin.end(JSON.stringify({ app: APP, source }));
      }),
  );
  // The callers start many at once and await them in turn; once one fails, the rest are not reported again. Each is
  // tracked until it settles, so a failing run still waits for every child (allChildrenSettled).
  liveChildren.add(evaluated);
  evaluated.then(
    () => liveChildren.delete(evaluated),
    () => liveChildren.delete(evaluated),
  );
  return evaluated;
}

describe('[NX-39-R39] no config path carries a switch into a build', () => {
  it('[NX-39-R39] app.config.ts evaluates the same for preview, testflight and production with the switches unset, off or on', async () => {
    // A name scan cannot see a switch name built at config time (Review B B7: `process.env[['EXPO', 'PUBLIC',
    // 'VIDEO'].join('_')]` copied into `extra`, which ships in the embedded config). So evaluate the config itself: a
    // switch that reaches `extra`, a plugin's options or any other key changes the result, whatever its spelling.
    const eas = readEas();
    const profiles = [...new Set([...storeProfiles(eas), 'production'])].sort();
    expect(profiles).toEqual(expect.arrayContaining(['preview', 'production', 'testflight']));
    const allOn = Object.fromEntries(SWITCH_NAMES.map((n) => [n, 'on']));
    const allOff = Object.fromEntries(SWITCH_NAMES.map((n) => [n, 'off']));
    const bare = withoutSwitches(eas);
    // Review A note 2 (mutants T2, T3): the bare copy holds no switch in any profile, and the eas.json it came from is
    // left as read, so "unset" and "as written" each mean what their labels say.
    for (const [name, p] of Object.entries(bare.build)) for (const n of SWITCH_NAMES) expect(p.env?.[n], `bare ${name} ${n}`).toBeUndefined();
    expect(eas, 'withoutSwitches changed its input').toEqual(readEas());
    // On an EAS builder (EAS_BUILD, EAS_BUILD_PLATFORM and CI set) and off one (Review A M3), with NODE_ENV unset and
    // `production` (Review A N7), each evaluation in a fresh process (Review B R4).
    const runs: Array<{ label: string; unset: Promise<string>; other: Promise<string> }> = [];
    for (const builder of ['local', 'eas'] as const) {
      for (const nodeEnv of NODE_ENVS) {
        for (const profile of profiles) {
          const unset = appConfigFor(bare, profile, {}, { builder, nodeEnv });
          const at = `${builder} NODE_ENV=${nodeEnv} ${profile}`;
          // Each switch on alone, every switch off and every switch on together, and the profile as eas.json writes it:
          // a value any switch copies into the config, or a branch on any one of them, changes one of these from unset.
          for (const s of MEDIA_PHASE_SWITCHES) runs.push({ label: `${at} ${s.env}=on`, unset, other: appConfigFor(bare, profile, { [s.env]: 'on' }, { builder, nodeEnv }) });
          runs.push({ label: `${at} every switch off`, unset, other: appConfigFor(bare, profile, allOff, { builder, nodeEnv }) });
          runs.push({ label: `${at} every switch on`, unset, other: appConfigFor(bare, profile, allOn, { builder, nodeEnv }) });
          runs.push({ label: `${at} as written in eas.json`, unset, other: appConfigFor(eas, profile, {}, { builder, nodeEnv }) });
        }
      }
    }
    expect(runs.length).toBe(2 * NODE_ENVS.length * profiles.length * (MEDIA_PHASE_SWITCHES.length + 3));
    // Every child exits before the first check, so a failing run leaves no child running past the test (Review B round
    // 8, note 1: afterAll then removed the cache under live children and left it behind).
    await Promise.allSettled(runs.flatMap((r) => [r.unset, r.other]));
    for (const r of runs) {
      const [unset, other] = await Promise.all([r.unset, r.other]);
      expect(JSON.parse(unset).ios.bundleIdentifier, r.label).toMatch(/\./);
      expect(other === unset, r.label).toBe(true);
    }
    // 2 builders x 2 NODE_ENV x 3 profiles x 11 settings: 132 children, about 0.5 s each and one per core at once, so
    // about 22 s alone on 4 cores. The limit leaves room for a full run sharing those cores.
  }, 120_000);

  it('[NX-39-R39] positive control: the evaluation sees a switch copied into the config, at the top level, in the function, behind EAS_BUILD or NODE_ENV, or in a CommonJS or ES module helper', async () => {
    // The real app.config.ts with B7 applied, evaluated in the file's place (nothing is written): the check above fails.
    const eas = readEas();
    const real = readFileSync(join(APP, 'app.config.ts'), 'utf8');
    const BUILT = "process.env[['EXPO', 'PUBLIC', 'VIDEO'].join('_')]";
    const b7 = real.replace('  extra: {\n', `  extra: {\n    video: ${BUILT},\n`);
    const top = real.replace('export default (', `const VIDEO = ${BUILT};\nexport default (`).replace('  extra: {\n', '  extra: {\n    video: VIDEO,\n');
    // Review A M3: B7 behind a condition every EAS build meets.
    const easOnly = real.replace('    ...capabilityFlags(),\n', `    ...capabilityFlags(),\n    ...(process.env.EAS_BUILD === 'true' ? { video: ${BUILT} } : {}),\n`);
    // Review A N7: B7 behind NODE_ENV === 'production', which vitest's NODE_ENV=test never met.
    const prodOnly = real.replace('    ...capabilityFlags(),\n', `    ...capabilityFlags(),\n    ...(process.env.NODE_ENV === 'production' ? { video: ${BUILT} } : {}),\n`);
    for (const mutant of [b7, top, easOnly, prodOnly]) expect(mutant).not.toBe(real);
    // Unset means not written: production writes every switch as `off` (BL-858, E9), so compare against the bare copy.
    const bare = withoutSwitches(eas);
    const differs = async (source: string, builder: Builder, nodeEnv: NodeEnv = 'unset') => {
      const [off, unset] = await Promise.all([
        appConfigFor(bare, 'production', { EXPO_PUBLIC_VIDEO: 'off' }, { source, builder, nodeEnv }),
        appConfigFor(bare, 'production', {}, { source, builder, nodeEnv }),
      ]);
      return off !== unset;
    };
    const dir = mkdtempSync(join(tmpdir(), 'nx39-config-'));
    try {
      // Review B M2: a CommonJS helper app.config.ts requires reads the switch at its own top level.
      const cjs = join(dir, 'phase.js');
      writeFileSync(cjs, `module.exports.video = ${BUILT};\n`);
      const withCjs = real.replace('export default (', `const phase = require(${JSON.stringify(cjs)});\nexport default (`).replace('  extra: {\n', '  extra: {\n    phaseVideo: phase.video,\n');
      // Review B R4: an ES module helper (config/phase.mjs) that app.config.ts imports. Node loads it through
      // require(esm), whose cache no test can clear, so only a fresh process per evaluation reads it again.
      const mjs = join(dir, 'phase.mjs');
      writeFileSync(mjs, `export const video = ${BUILT};\n`);
      const withMjs = real.replace('export default (', `import { video as phaseVideoValue } from ${JSON.stringify(mjs)};\nexport default (`).replace('  extra: {\n', '  extra: {\n    mediaVideo: phaseVideoValue,\n');
      for (const mutant of [withCjs, withMjs]) expect(mutant).not.toBe(real);
      const checks: Array<[string, Promise<unknown>, unknown]> = [];
      // the real text, evaluated the same way, matches the file
      for (const builder of ['local', 'eas'] as const) {
        for (const nodeEnv of NODE_ENVS) {
          checks.push([
            `real ${builder} ${nodeEnv}`,
            Promise.all([appConfigFor(eas, 'production', {}, { source: real, builder, nodeEnv }), appConfigFor(eas, 'production', {}, { builder, nodeEnv })]).then(([a, b]) => a === b),
            true,
          ]);
        }
        for (const [name, mutant] of [['b7', b7], ['top', top], ['cjs helper', withCjs], ['mjs helper', withMjs]] as const) {
          checks.push([`${name} ${builder}`, differs(mutant, builder), true]);
        }
        // the EAS_BUILD mutant shows only on an EAS builder, and the NODE_ENV mutant only with NODE_ENV=production,
        // so the evaluation needs every one of these
        checks.push([`easOnly ${builder}`, differs(easOnly, builder), builder === 'eas']);
        for (const nodeEnv of NODE_ENVS) checks.push([`prodOnly ${builder} ${nodeEnv}`, differs(prodOnly, builder, nodeEnv), nodeEnv === 'production']);
      }
      await Promise.allSettled(checks.map(([, got]) => got));
      for (const [label, got, want] of checks) expect(await got, label).toBe(want);
    } finally {
      // the helpers in `dir` stay until every child that may load them has exited
      await allChildrenSettled();
      rmSync(dir, { recursive: true, force: true });
    }
    // 36 children, 4 at once: about 5 s alone.
  }, 60_000);

  it('[NX-39-R39] no bundler config writes process.env, so none can turn a switch on in every profile', () => {
    // metro.config.js (and app.config.ts, and a babel config if one is added) runs in the bundler's process before
    // the transform workers inline process.env, so `process.env.EXPO_PUBLIC_VIDEO = 'on'` there would flip the inlined
    // value in every profile while eas.json and G6 still show off (Review A N4). There is no babel config today (Expo's
    // default preset); one added later is read here.
    expect(existsSync(join(APP, 'metro.config.js'))).toBe(true);
    const present = BUNDLER_CONFIGS.filter((f) => existsSync(f));
    expect(present.map(repoRel)).toEqual(expect.arrayContaining(['apps/mobile/app.config.ts', 'apps/mobile/metro.config.js']));
    expect(present.flatMap(processEnvWrites)).toEqual([]);
    // and no .env file Expo loads at build time names a switch
    const dotEnv = readdirSync(APP).filter((n) => n === '.env' || n.startsWith('.env.'));
    for (const n of dotEnv) for (const s of SWITCH_NAMES) expect(readFileSync(join(APP, n), 'utf8'), `${n} ${s}`).not.toMatch(nameIn(s));
  });

  it('[NX-39-R39] positive control: a write to process.env in a bundler config is caught, and a read is not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx39-env-'));
    try {
      const file = join(dir, 'metro.config.js');
      const writes = [
        "process.env.EXPO_PUBLIC_VIDEO = 'on';\n",
        "process.env['EXPO_PUBLIC_VIDEO'] = 'on';\n",
        "process['env'][['EXPO', 'PUBLIC', 'VIDEO'].join('_')] = 'on';\n",
        "process.env.EXPO_PUBLIC_VIDEO ||= 'on';\n",
        "globalThis.process.env.EXPO_PUBLIC_VIDEO = 'on';\n",
        "Object.assign(process.env, { EXPO_PUBLIC_VIDEO: 'on' });\n",
        "const e = process.env;\ne.EXPO_PUBLIC_VIDEO = 'on';\n",
        "const p = process;\np.env.EXPO_PUBLIC_VIDEO = 'on';\n",
        "({ x: process.env.EXPO_PUBLIC_VIDEO } = { x: 'on' });\n",
        "delete process.env.EXPO_PUBLIC_PHOTOS;\n",
        "process.env = { EXPO_PUBLIC_VIDEO: 'on' };\n",
        "const { env } = require('node:process');\nenv.EXPO_PUBLIC_VIDEO = 'on';\n",
      ];
      for (const code of writes) {
        writeFileSync(file, code);
        expect(processEnvWrites(file).length, code).toBeGreaterThan(0);
      }
      writeFileSync(file, "// process.env.EXPO_PUBLIC_VIDEO = 'on';\nconst a = process.env.CI;\nconst b = { ...process.env };\nconst c = process.platform;\nconst d = x.process;\nmodule.exports = { a, b, c, d };\n");
      expect(processEnvWrites(file)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
