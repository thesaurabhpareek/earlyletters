#!/usr/bin/env node
// Release-artifact check for the seven NX-39 phase switches (BL-2272, refines BL-858; NX-39-R37, NX-39-R39): the
// JavaScript a store profile ships carries every phase switch off.
//
//   node scripts/release/phase-switch-bundle-check.mjs --store-profiles [--control]
//   node scripts/release/phase-switch-bundle-check.mjs --profile production [--profile testflight]
//   node scripts/release/phase-switch-bundle-check.mjs --profile testflight --set EXPO_PUBLIC_SERVER_FEATURES=off \
//        --bundle <the main.jsbundle that Xcode fed to hermesc>
//   node scripts/release/phase-switch-bundle-check.mjs --changed-since <base> <head>
//   options: --root <repo root> (default: the working directory), --keep <dir> (keep the bundles there)
//
// Warning (BL-2394): --bundle runs JavaScript from the file it is given, in this process (a node:vm context is not a
// sandbox; the bundle's code can reach the host's process, env and files). Point it only at a bundle this checkout's
// own build made. Never point it at a file from anywhere else (an EAS artifact, a download, someone's attachment) on a
// machine or job that holds credentials: a laptop signed in to gh or eas, or a release job with EXPO_TOKEN.
//
// Why a bundle check: PR #2124's tests read the source, and a static scan cannot prove what the bundler emits. Its
// reviews named four ways past it: a custom Babel transformer (`transformer.babelTransformerPath` in metro.config.js),
// a local config plugin that writes code at prebuild (`withDangerousMod`), a dotenv file loaded from outside the app
// root, and a test file under src/app that Expo Router's require.context bundles with no import. A fifth was found
// while writing this check (4 Dec 2026, Expo SDK 57 here): with `CI` set, `expo export:embed` ignores
// `--reset-cache` (@expo/cli 57.0.27 exportEmbedAsync), and Metro's transform cache does not key on EXPO_PUBLIC_*
// values, so a warm cache inlines the value of an earlier build. So the exports this script makes do not trust the
// flag (BL-2393). Each one gets a new, empty TMPDIR (and TMP, TEMP), where Expo's default config puts Metro's only
// cache store (os.tmpdir()/metro-cache), and a Metro config passed through EXPO_OVERRIDE_METRO_CONFIG that checks the
// app's own config inside the export process (phase-switch-metro-cache-guard.cjs), after export:embed has set
// NODE_ENV=production and loaded the app's env files, so it sees the stores the export really uses. A caller's own
// EXPO_OVERRIDE_METRO_CONFIG is the config that check loads and checks, so it cannot skip the check. The export fails
// unless (a) that config has exactly one cache store, and that store reads only under <TMPDIR>/metro-cache, (b) the
// folder is still empty once the config has loaded and (c) Metro wrote its cache entries there, with no symlink
// anywhere in the TMPDIR; the check inside the export also aborts it on (a) or (b), and a missing or malformed verdict
// from it fails the export. Together: the only cache the export could read started empty. Only (a) catches a second
// store: (c) alone cannot, because Metro writes each result back into every store ahead of the one that hit
// (metro-cache Cache.set), so the fresh folder fills even when every read came from a second store placed after it.
// A config that adds a store (a remote HttpStore, a store only for production builds or only when an env file sets a
// value) or moves it (a fixed path) fails the check rather than pass on a cache it cannot see; a config written to
// defeat the check on purpose is beyond it (phase-switch-metro-cache-guard.cjs says how). An export never takes
// __EXPO_EAGER_BUNDLE_OPTIONS, with which export:embed copies an earlier bundle instead of building.
//
// What one profile's check does:
//   1. Exports, each `expo export:embed --platform ios --dev false --minify false` (the command and flags the Xcode
//      bundle phase runs for a Hermes Release build) with the profile's env from eas.json, except for the seven
//      switches: the canary export gives each its own canary value, which every reader parses as off; the unset
//      export leaves all seven out of the env; the all-on export sets all seven to `on`.
//   2. The target: the profile's export as it builds (the same command, the profile's own values), or the bundle
//      given with --bundle.
//   3. Same code: the target, the unset export and the all-on export must each equal the canary export with each
//      canary replaced by one literal (a string or undefined). So they differ only at the switch sites. Metro folds
//      constants in a Release transform, so a read such as `!!process.env.EXPO_PUBLIC_VIDEO` ships as `true` and
//      leaves no canary; it shows here instead, because its code changes when the value goes from written to unset.
//      A transformer that reacts to the value, a stale cache or a bundle from another tree or env shows here too.
//   4. Census, in the canary export: every switch value lands only in the two readers, apps/mobile/src/lib/
//      capabilities.ts (each of the seven exactly once) and apps/mobile/src/lib/photos/flag.ts (P0 exactly once). A
//      reader is found by running, in a Node vm, the modules that hold a canary or name a reader's exports, and
//      reading their exports. A value in any other module, or a reader without its value, fails.
//   5. Values, in the target: each literal at a switch site is off (only `on`, trimmed and lower-cased, is on), and
//      the target's own emitted readers, run in a vm, say off: every phase's own build value in capabilities.ts (the
//      `needs` of each row is cleared first, so a phase is not reported off only because the phase it needs is off)
//      and `photosBuildEnabled()` in flag.ts. The same readers, run in the all-on export, must say on for all eight
//      reads: each profile's positive control.
// --control also exports the first profile with only EXPO_PUBLIC_VIDEO=on (P3, which needs P0, so the `needs`
// probe is exercised on the real code) and requires the check to fail on it.
//
// What it cannot see: a switch read by a name built at run time (not inlined; it reads the runtime process.env, which
// holds only NODE_ENV in a Release bundle unless app code writes it); app code that writes process.env or calls a
// tests-only setter at run time; native code (Swift, Objective-C, Info.plist) that a config plugin writes; EAS
// environment variables on expo.dev, which reach an EAS build but not these exports (BL-2273); remote config (it can
// only pause). With --bundle it checks the file it is given, and nothing proves that file is what was uploaded.
//
// No secrets. Run `npm ci` at the repository root first. Exit 0 clean, 1 a switch is on or the check could not prove
// the bundle, 2 usage.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { changedSince, exportEnv, profileEnv, storeProfiles } from '../../.github/scripts/seam-guard.mjs';

/**
 * The seven switches, in the order of NX-39 section 3 (apps/mobile/src/lib/capabilities.ts, MEDIA_PHASE_SWITCHES).
 * Kept here as well as there, so a change to the app's table cannot also change what this check looks for; the test
 * fails when the two lists differ.
 */
export const PHASE_SWITCHES = Object.freeze([
  Object.freeze({ env: 'EXPO_PUBLIC_PHOTOS', phase: 'photos', nx39: 'P0' }),
  Object.freeze({ env: 'EXPO_PUBLIC_MEDIA_METADATA', phase: 'mediaMetadata', nx39: 'P1' }),
  Object.freeze({ env: 'EXPO_PUBLIC_LIBRARY_CHOOSER', phase: 'libraryChooser', nx39: 'P2a' }),
  Object.freeze({ env: 'EXPO_PUBLIC_PHOTO_MOMENTS', phase: 'moments', nx39: 'P2b' }),
  Object.freeze({ env: 'EXPO_PUBLIC_MOMENTS_BACKGROUND', phase: 'momentsBackground', nx39: 'P2c' }),
  Object.freeze({ env: 'EXPO_PUBLIC_VIDEO', phase: 'video', nx39: 'P3' }),
  Object.freeze({ env: 'EXPO_PUBLIC_OCCASIONS', phase: 'occasions', nx39: 'P4a' }),
]);

/** The switch --control turns on alone. P3 needs P0, so the run proves the `needs` probe on the real emitted code. */
export const CONTROL_SWITCH = 'EXPO_PUBLIC_VIDEO';

/**
 * --changed-since skips the exports only when every changed file is under docs/ (BL-2394). It does not reuse
 * seam-guard's BUNDLE_PATHS: metro.config.js, a Babel config or app.config.ts can read any file in the tree, so a list
 * of paths cannot say which files reach a bundle. A loader merged first and a root-level env file it reads (say
 * config/phases.env) changed later would skip the exports under such a list.
 */
export const SKIP_ONLY_PATHS = [/^docs\//];

const EAS_JSON = 'apps/mobile/eas.json';

/** The same rule as parseServerFeatures and parsePhotosFlag: `on`, trimmed and lower-cased, is on; anything else is off. */
export const isOn = (value) => typeof value === 'string' && value.trim().toLowerCase() === 'on';

/**
 * One canary per switch, unique to this run. Each starts with `off-` and is parsed as off by both readers, so the
 * canary export behaves like a store build; the nonce keeps it from matching any text already in the bundle.
 */
export function canaries(nonce) {
  if (!/^[a-z0-9]{6,}$/.test(nonce)) throw new Error('the canary nonce must be 6 or more lower-case letters or digits');
  return Object.fromEntries(PHASE_SWITCHES.map((s, i) => [s.env, `off-bl2272-${nonce}-${i}`]));
}

/** A JavaScript literal Babel can inline for an env value: a double-quoted string, or undefined for an unset name. */
const LITERAL = /"(?:[^"\\\n]|\\.)*"|undefined|void 0/y;

/** The value a literal from LITERAL stands for: the string, or undefined. */
export function literalValue(literal) {
  if (literal === 'undefined' || literal === 'void 0') return undefined;
  return JSON.parse(literal);
}

/**
 * Step 3. Walks `target` along `canaryText`, cut at each quoted canary: every piece between canaries must match
 * byte for byte, and each canary site must hold one literal. Returns { ok: true, sites: [{ env, literal, at }] } or
 * { ok: false, at, expected, found } at the first byte that differs.
 */
export function align(canaryText, target, canaryOf) {
  const byValue = new Map(Object.entries(canaryOf).map(([env, c]) => [c, env]));
  const cut = new RegExp(`"(${[...byValue.keys()].map((c) => c.replace(/[-]/g, '\\-')).join('|')})"`, 'g');
  const sites = [];
  let from = 0;
  let at = 0;
  // Matches canaryText[from, end) at target[at]; on a difference, returns where it starts in each text.
  const piece = (end) => {
    const want = canaryText.slice(from, end);
    if (target.startsWith(want, at)) {
      at += want.length;
      return null;
    }
    let i = 0;
    while (i < want.length && want[i] === target[at + i]) i++;
    return { ok: false, at: at + i, expected: excerpt(canaryText, from + i), found: excerpt(target, at + i) };
  };
  for (const m of canaryText.matchAll(cut)) {
    const differs = piece(m.index);
    if (differs) return differs;
    LITERAL.lastIndex = at;
    const lit = LITERAL.exec(target);
    if (!lit) return { ok: false, at, expected: `one literal where the canary export has "${m[1]}"`, found: excerpt(target, at) };
    sites.push({ env: byValue.get(m[1]), literal: lit[0], at });
    at += lit[0].length;
    from = m.index + m[0].length;
  }
  const differs = piece(canaryText.length);
  if (differs) return differs;
  if (at !== target.length) return { ok: false, at, expected: 'the end of the bundle', found: excerpt(target, at) };
  return { ok: true, sites };
}

const excerpt = (text, at) => JSON.stringify(text.slice(Math.max(0, at - 40), at + 80));

/**
 * Loads a Metro bundle into a fresh vm context without starting the app: `__d` is wrapped to record each module's
 * factory, and the bundle's own `__r(...)` calls at the end do nothing while it loads, so no module runs until
 * `require(id)` is called. Returns { factories: Map<id, source>, require }.
 */
export function loadBundle(text, filename = 'main.jsbundle') {
  const context = {};
  const factories = new Map();
  let define;
  let metroRequire;
  let loading = true;
  Object.defineProperty(context, '__d', {
    configurable: true,
    get: () => (factory, id, ...rest) => {
      factories.set(id, String(factory));
      return define(factory, id, ...rest);
    },
    set: (fn) => {
      define = fn;
    },
  });
  Object.defineProperty(context, '__r', {
    configurable: true,
    get: () => (loading ? () => undefined : metroRequire),
    set: (fn) => {
      metroRequire = fn;
    },
  });
  vm.createContext(context);
  vm.runInContext(text, context, { filename, timeout: 60_000 });
  loading = false;
  if (typeof define !== 'function' || typeof metroRequire !== 'function' || factories.size === 0) {
    throw new Error(`${filename} is not a Metro bundle this check can read (no __d and __r); Hermes bytecode is not text`);
  }
  return { factories, require: (id) => metroRequire(id) };
}

/** Which reader a module's exports make it, or null. */
function readerKind(exports) {
  if (exports && Array.isArray(exports.MEDIA_PHASE_SWITCHES) && typeof exports.mediaPhaseBuilt === 'function') return 'capabilities';
  if (exports && typeof exports.photosBuildEnabled === 'function' && typeof exports.parsePhotosFlag === 'function') return 'photosFlag';
  return null;
}

/** Runs one module; a module that throws (most app modules need native code) is no reader. */
function tryRequire(bundle, id) {
  try {
    return { exports: bundle.require(id), error: null };
  } catch (e) {
    return { exports: null, error: String(e?.message ?? e).split('\n')[0] };
  }
}

const count = (text, needle) => {
  let n = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) n++;
  return n;
};

/** Modules whose source names a reader's exports: the readers, and the modules that import them. */
const READER_HINT = /\bMEDIA_PHASE_SWITCHES\b|\bphotosBuildEnabled\b/;

/**
 * Step 4, on the canary export. Returns { problems: string[], readers: { capabilities, photosFlag } } where each
 * reader is a module id. The readers are found by their exports, whether or not they hold a canary (a plugin that
 * rewrote a read leaves the reader without one). Every quoted canary must sit in a module, and only in a reader:
 * capabilities.ts holds each of the seven once, flag.ts holds P0's once.
 */
export function census(canaryText, canaryOf, bundle = loadBundle(canaryText, 'canary export')) {
  const problems = [];
  const readers = { capabilities: [], photosFlag: [] };
  const holders = new Map();
  for (const [env, c] of Object.entries(canaryOf)) {
    const quoted = `"${c}"`;
    const total = count(canaryText, quoted);
    let inModules = 0;
    for (const [id, source] of bundle.factories) {
      const n = count(source, quoted);
      if (!n) continue;
      inModules += n;
      if (!holders.has(id)) holders.set(id, {});
      holders.get(id)[env] = n;
    }
    if (inModules !== total) problems.push(`${env}: ${total - inModules} of its ${total} inlined values sit outside any module (the bundle prelude or a polyfill), where no reader can own them`);
  }
  const candidates = new Set(holders.keys());
  for (const [id, source] of bundle.factories) if (READER_HINT.test(source)) candidates.add(id);
  for (const id of candidates) {
    const held = holders.get(id) ?? {};
    const { exports, error } = tryRequire(bundle, id);
    const kind = readerKind(exports);
    if (kind) readers[kind].push(id);
    const names = Object.entries(held).map(([env, n]) => (n === 1 ? env : `${env} x${n}`)).join(', ') || 'no switch value';
    if (kind === 'capabilities') {
      const missing = PHASE_SWITCHES.map((s) => s.env).filter((env) => held[env] !== 1);
      if (missing.length) problems.push(`capabilities.ts (module ${id}) must hold each switch value exactly once; it holds ${names}, so ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not read from the build env there (a transformer, plugin or env loader changed the read)`);
    } else if (kind === 'photosFlag') {
      if (Object.keys(held).join() !== 'EXPO_PUBLIC_PHOTOS' || held.EXPO_PUBLIC_PHOTOS !== 1) problems.push(`lib/photos/flag.ts (module ${id}) must hold EXPO_PUBLIC_PHOTOS exactly once and no other switch; it holds ${names}`);
    } else if (holders.has(id)) {
      problems.push(`module ${id} holds ${names} but is neither phase switch reader (capabilities.ts, lib/photos/flag.ts)${error ? `; running it threw: ${error}` : ''}. A switch read outside the readers is a switch nobody checks. It starts: ${firstLine(bundle.factories.get(id))}`);
    }
  }
  if (readers.capabilities.length !== 1) problems.push(`expected one capabilities.ts module (exports MEDIA_PHASE_SWITCHES and mediaPhaseBuilt), found ${readers.capabilities.length}`);
  if (readers.photosFlag.length !== 1) problems.push(`expected one lib/photos/flag.ts module (exports photosBuildEnabled and parsePhotosFlag), found ${readers.photosFlag.length}`);
  return { problems, readers: { capabilities: readers.capabilities[0], photosFlag: readers.photosFlag[0] } };
}

/** The first line of a module body worth showing (not the wrapper, "use strict" or an export helper). */
function firstLine(source = '') {
  const line = source
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .find((l) => l && l !== '"use strict";' && !l.startsWith('Object.defineProperty(exports') && !/^(value|enumerable|get|return|\}|\{)/.test(l));
  return JSON.stringify((line ?? '').slice(0, 160));
}

/** The Metro module around a byte of a bundle: its id and the line there, for a finding a person can follow. */
export function moduleAt(text, at) {
  const start = text.lastIndexOf('__d(function', at);
  const end = /\},\s*(\d+)\s*,\s*\[/g;
  end.lastIndex = Math.max(at, start);
  const m = start === -1 ? null : end.exec(text);
  const lineStart = text.lastIndexOf('\n', at) + 1;
  const lineEnd = text.indexOf('\n', at);
  return { id: m ? Number(m[1]) : null, line: text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim().slice(0, 160) };
}

/**
 * Step 5, on the target, run in its own vm. For capabilities.ts: the emitted table must list the seven switches, and
 * each phase's own build value is read. `mediaPhaseBuilt` also folds in the phase it needs, so the rows' `needs`
 * are cleared first (the rows are plain objects; only the array is frozen); if that ever fails the check fails rather
 * than read a needs-masked value. For flag.ts: `photosBuildEnabled()`.
 */
export function readerValues(target, readers, name = 'target bundle') {
  const bundle = loadBundle(target, name);
  const values = [];
  const problems = [];
  const caps = tryRequire(bundle, readers.capabilities);
  if (readerKind(caps.exports) !== 'capabilities') {
    problems.push(`module ${readers.capabilities} in the ${name} is not capabilities.ts${caps.error ? ` (${caps.error})` : ''}`);
  } else {
    const rows = caps.exports.MEDIA_PHASE_SWITCHES;
    const emitted = rows.map((r) => r?.env).join(',');
    if (emitted !== PHASE_SWITCHES.map((s) => s.env).join(',')) problems.push(`the emitted MEDIA_PHASE_SWITCHES lists ${emitted}, not the seven this check knows; update PHASE_SWITCHES and the app in one reviewed change`);
    else {
      try {
        for (const r of rows) Object.defineProperty(r, 'needs', { value: null });
        for (const s of PHASE_SWITCHES) values.push({ env: s.env, where: 'capabilities.ts', on: caps.exports.mediaPhaseBuilt(s.phase) === true });
      } catch (e) {
        problems.push(`could not read each phase's own value from the emitted capabilities.ts (${String(e?.message ?? e)})`);
      }
    }
  }
  const flag = tryRequire(bundle, readers.photosFlag);
  if (readerKind(flag.exports) !== 'photosFlag') problems.push(`module ${readers.photosFlag} in the ${name} is not lib/photos/flag.ts${flag.error ? ` (${flag.error})` : ''}`);
  else values.push({ env: 'EXPO_PUBLIC_PHOTOS', where: 'lib/photos/flag.ts', on: flag.exports.photosBuildEnabled() === true });
  return { values, problems };
}

/**
 * Steps 3 to 5 on bundle texts: `canary` and `target` always; `unset` (every switch left out of the env) and `on`
 * (every switch on) when given. Metro folds constants in a Release transform (constantFoldingPlugin), so a read such
 * as `!!process.env.EXPO_PUBLIC_VIDEO` ships as `true` and leaves no canary to find; it does change when the value
 * goes from written to unset, and the two extra exports catch any read whose code moves with the value outside the
 * switch sites. The `on` export is also each profile's positive control: the check must see all seven on in it.
 * Returns { ok, lines } with one line per finding.
 */
export function checkTexts({ canary, target, unset, on }, canaryOf, label) {
  const lines = [];
  const fail = (s) => lines.push(`::error::BL-2272 ${label}: ${s}`);
  let canaryBundle;
  try {
    canaryBundle = loadBundle(canary, 'canary export');
  } catch (e) {
    fail(String(e.message ?? e));
    return { ok: false, lines };
  }
  const { problems, readers } = census(canary, canaryOf, canaryBundle);
  for (const p of problems) fail(p);
  const where = (text, at) => {
    const m = moduleAt(text, at);
    return `module ${m.id ?? '(none)'}, at ${JSON.stringify(m.line)}`;
  };
  const aligned = align(canary, target, canaryOf);
  if (!aligned.ok) {
    fail(`the bundle is not the canary export with one literal at each switch site; it differs at byte ${aligned.at} (${where(target, aligned.at)}): expected ${aligned.expected}, found ${aligned.found}. Something besides the switch values changed the code (a transformer or plugin that reacts to the value, a stale Metro cache, another tree or env).`);
  } else {
    for (const s of aligned.sites) {
      let value;
      try {
        value = literalValue(s.literal);
      } catch {
        // An escape JSON does not have (\x6f, octal, \u{...}): fail closed with a finding, not a stack trace (BL-2394).
        fail(`${s.env} holds ${s.literal} at byte ${s.at} (${where(target, s.at)}), a string this check cannot read (an escape JSON does not have), so it is not proven off`);
        continue;
      }
      if (isOn(value)) fail(`${s.env} is on in the emitted code (${s.literal} at byte ${s.at}, ${where(target, s.at)})`);
    }
  }
  for (const [name, text, want] of [['unset', unset, 'undefined'], ['on', on, '"on"']]) {
    if (text === undefined) continue;
    const a = align(canary, text, canaryOf);
    if (!a.ok) fail(`with every phase switch ${name === 'on' ? 'on' : 'left out of the env'}, the code changes outside the switch sites, at byte ${a.at} (${where(text, a.at)}): expected ${a.expected}, found ${a.found}. Code there reads a switch in a way Metro folds away (for example !!process.env.NAME, which ships "off" as true), or reads it outside the two readers.`);
    else if (a.sites.some((s) => s.literal !== want)) fail(`with every phase switch ${name}, a switch site holds ${[...new Set(a.sites.map((s) => s.literal))].join(', ')}, not only ${want}: the build env does not reach every read`);
  }
  let read = { values: [], problems: [] };
  if (readers.capabilities !== undefined && readers.photosFlag !== undefined) {
    try {
      read = readerValues(target, readers);
    } catch (e) {
      read = { values: [], problems: [String(e.message ?? e)] };
    }
    for (const p of read.problems) fail(p);
    for (const v of read.values) if (v.on) fail(`${v.env} is on: the emitted ${v.where} says so when run`);
    if (on !== undefined) {
      let control;
      try {
        control = readerValues(on, readers, 'all-on export');
      } catch (e) {
        control = { values: [], problems: [String(e.message ?? e)] };
      }
      const seen = control.values.filter((v) => v.on).length;
      if (control.problems.length || seen !== 8) fail(`positive control: with every phase switch on, the emitted readers say on for ${seen} of 8 reads${control.problems.length ? ` (${control.problems.join('; ')})` : ''}, so an all-off result proves nothing`);
    }
  }
  if (!lines.length) {
    lines.push(`BL-2272 ${label}: every phase switch is off. ${aligned.sites.length} switch sites, all in capabilities.ts (module ${readers.capabilities}) and lib/photos/flag.ts (module ${readers.photosFlag}); literals ${[...new Set(aligned.sites.map((s) => s.literal))].join(', ')}; the emitted readers say off for all ${read.values.length} reads.${unset !== undefined ? ' Unset and all-on exports change nothing but those sites.' : ''}${on !== undefined ? ' Positive control: all 8 reads say on in the all-on export.' : ''}`);
  }
  return { ok: !lines.some((l) => l.startsWith('::error::')), lines };
}

/** The app's entry file, resolved the way the Xcode phase does (package.json `main`, through node resolution). */
export function entryFile(root) {
  const appPkg = join(root, 'apps/mobile/package.json');
  const main = JSON.parse(readFileSync(appPkg, 'utf8')).main ?? 'index.js';
  return createRequire(appPkg).resolve(main.startsWith('.') ? join(root, 'apps/mobile', main) : main);
}

/** The Metro cache check that runs inside each export (BL-2393): phase-switch-metro-cache-guard.cjs. */
export const CACHE_GUARD = fileURLToPath(new URL('./phase-switch-metro-cache-guard.cjs', import.meta.url));
const { tree } = createRequire(import.meta.url)(CACHE_GUARD);

/**
 * The verdict the check inside an export wrote to `path`: { ok: true, loads } when the file holds one or more lines,
 * each JSON with this export's `token` and ok true; otherwise { ok: false, reason }. A missing, empty or malformed
 * file fails: the check did not run, or not as written.
 */
export function readVerdict(path, token) {
  if (!existsSync(path)) return { ok: false, reason: `the export did not run the Metro cache check inside it (no verdict at ${path}), so the cache stores it used are unknown` };
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  if (!lines.length) return { ok: false, reason: `the Metro cache check inside the export wrote an empty verdict (${path})` };
  for (const line of lines) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      return { ok: false, reason: `the Metro cache check inside the export wrote a verdict line that is not JSON (${path})` };
    }
    if (!v || typeof v !== 'object' || v.token !== token) return { ok: false, reason: `a verdict line in ${path} is not from this export's Metro cache check` };
    if (v.ok !== true || !Array.isArray(v.stores) || v.stores.length !== 1 || !Array.isArray(v.problems) || v.problems.length) {
      const problems = Array.isArray(v.problems) && v.problems.length ? v.problems.join('; ') : 'it did not say ok';
      return { ok: false, reason: `the app's Metro config, checked inside the export (NODE_ENV=${v.nodeEnv ?? 'unset'}, the app's env files loaded): ${problems}, so this export could read a cache it did not start empty` };
    }
  }
  return { ok: true, loads: lines.length };
}

/**
 * One `expo export:embed`, as the Xcode bundle phase runs it for a Hermes Release build (react-native-xcode.sh passes
 * --minify false when Hermes compiles the bundle), into `out`, on a Metro cache this export proves it started empty
 * (BL-2393; the header says why `--reset-cache` cannot be trusted and what (a), (b) and (c) are): TMPDIR, TMP and
 * TEMP are a new empty folder; EXPO_OVERRIDE_METRO_CONFIG is a one-line config in a second new folder that runs
 * CACHE_GUARD on the config the export would otherwise load (the caller's EXPO_OVERRIDE_METRO_CONFIG, or the app's),
 * which checks (a) and (b) inside the export and writes its verdict there; after the export, the verdict must pass
 * and (c) must hold. Any of them failing is a failed export. Never passes __EXPO_EAGER_BUNDLE_OPTIONS on, whoever calls
 * it. Returns { status: 'ok', text, cacheEntries } or { status: 'failed', exit, output, reason }.
 */
export function exportEmbed(root, env, out, run = spawnSync) {
  mkdirSync(out, { recursive: true });
  const fresh = mkdtempSync(join(tmpdir(), 'bl2272-metro-'));
  const guard = mkdtempSync(join(tmpdir(), 'bl2393-guard-'));
  const cwd = join(root, 'apps/mobile');
  const cacheRoot = join(fresh, 'metro-cache');
  const verdict = join(guard, 'verdict.jsonl');
  const token = randomBytes(8).toString('hex');
  // The CLI reads EXPO_OVERRIDE_METRO_CONFIG trimmed, and resolves a relative path from the export's cwd; so does the
  // guard, which runs there.
  const inner = (env.EXPO_OVERRIDE_METRO_CONFIG ?? '').trim() || undefined;
  const config = join(guard, 'metro.config.cjs');
  writeFileSync(config, `module.exports = require(${JSON.stringify(CACHE_GUARD)}).guardedConfig(${JSON.stringify({ projectRoot: cwd, inner, cacheRoot, verdict, token })});\n`);
  const { __EXPO_EAGER_BUNDLE_OPTIONS: _eager, ...kept } = env;
  const runEnv = { ...kept, TMPDIR: fresh, TMP: fresh, TEMP: fresh, EXPO_OVERRIDE_METRO_CONFIG: config };
  const cacheFailure = (reason, output = '', exit = null) => ({ status: 'failed', exit, output, reason: `could not prove a fresh Metro cache: ${reason}` });
  try {
    const bundle = join(out, 'main.jsbundle');
    const r = run(
      'npx',
      // --no-install: fail closed if expo is missing from node_modules, rather than fetch whatever npm serves (BL-2394).
      ['--no-install', 'expo', 'export:embed', '--platform', 'ios', '--dev', 'false', '--minify', 'false', '--reset-cache', '--entry-file', entryFile(root), '--bundle-output', bundle, '--assets-dest', join(out, 'assets')],
      { cwd, env: runEnv, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    const output = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    // The verdict first: an export the guard aborted fails with the guard's reason, not only its exit code.
    const v = readVerdict(verdict, token);
    if (!v.ok) return cacheFailure(v.reason, output, r.status);
    if (r.status !== 0 || !existsSync(bundle)) return { status: 'failed', exit: r.status, output };
    const t = tree(fresh);
    if (t.links.length) return cacheFailure(`${t.links[0]} in this export's new TMPDIR is a symlink, so its cache entries may be somewhere else`, output, r.status);
    const cacheEntries = tree(cacheRoot).files;
    if (!cacheEntries) return cacheFailure(`Metro wrote no cache entry under this export's new TMPDIR (${cacheRoot}), so its cache store is somewhere else and may hold an earlier build's EXPO_PUBLIC_* values`, output, r.status);
    return { status: 'ok', text: readFileSync(bundle, 'utf8'), cacheEntries };
  } finally {
    rmSync(fresh, { recursive: true, force: true });
    rmSync(guard, { recursive: true, force: true });
  }
}

/**
 * The env one export gets: the runner's without any EXPO_PUBLIC_* (seam-guard's exportEnv, which also sets CI), then
 * the profile's, then --set values, then `switches` (canaries, on, or null to leave a name out). NODE_ENV and
 * __EXPO_EAGER_BUNDLE_OPTIONS are dropped.
 */
export function buildEnv(base, eas, profile, sets = {}, switches = {}) {
  // NODE_ENV is left unset, as in the Xcode phase; export:embed sets production itself. __EXPO_EAGER_BUNDLE_OPTIONS
  // (set by `npx expo run`) makes export:embed copy an earlier bundle instead of building one (BL-2393).
  const { NODE_ENV: _unset, __EXPO_EAGER_BUNDLE_OPTIONS: _eager, ...rest } = { ...exportEnv(base, { ...profileEnv(eas, profile), ...sets }, false), ...switches };
  for (const [k, v] of Object.entries(rest)) if (v === null) delete rest[k];
  return rest;
}

const lastLines = (s, n = 30) => s.split('\n').filter(Boolean).slice(-n).join('\n');

/**
 * One profile: the canary, unset and all-on exports, then the target (a fresh export, or `bundlePath`), then
 * checkTexts. `switches` forces switch values into the target only (the --control run). Returns { ok, lines }.
 */
export function checkProfile({ root, eas, profile, sets = {}, bundlePath = null, switches = {}, keep = null, nonce, run = spawnSync, base = process.env }) {
  const forced = Object.entries(switches).map(([k, v]) => `${k}=${v}`).join(' ');
  const label = `${profile}${forced ? ` with ${forced}` : ''}${bundlePath ? ` (${bundlePath})` : ''}`;
  const canaryOf = canaries(nonce);
  const work = keep ? join(keep, `${profile}${forced ? '-control' : ''}`) : mkdtempSync(join(tmpdir(), 'bl2272-'));
  const every = (v) => Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, v]));
  try {
    const texts = {};
    const plan = [
      ['canary', canaryOf],
      ...(forced ? [] : [['unset', every(null)], ['on', every('on')]]),
      ...(bundlePath ? [] : [['target', switches]]),
    ];
    for (const [name, values] of plan) {
      const r = exportEmbed(root, buildEnv(base, eas, profile, sets, values), join(work, name), run);
      if (r.status !== 'ok') return { ok: false, lines: [`::error::BL-2272 ${label}: the ${name} export ${r.reason ?? `failed (exit ${r.exit})`}, so nothing was checked.`, lastLines(r.output ?? '')] };
      texts[name] = r.text;
    }
    if (bundlePath) {
      if (!existsSync(bundlePath)) return { ok: false, lines: [`::error::BL-2272 ${label}: no bundle at ${bundlePath}.`] };
      const text = readFileSync(bundlePath, 'utf8');
      if (!text.includes('__d(')) return { ok: false, lines: [`::error::BL-2272 ${label}: ${bundlePath} is not Metro JavaScript (Hermes bytecode?). Point --bundle at the main.jsbundle that react-native-xcode.sh writes to CONFIGURATION_BUILD_DIR before hermesc, not the one in the .app.`] };
      texts.target = text;
    }
    return checkTexts(texts, canaryOf, label);
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
}

const USAGE =
  'usage: node scripts/release/phase-switch-bundle-check.mjs (--profile <name> ... | --store-profiles) [--set KEY=VALUE ...] [--bundle <main.jsbundle>] [--control] [--root <dir>] [--keep <dir>] | --changed-since <base> <head>';

export async function main(argv, { root = process.cwd(), log = (s) => console.log(s), run = spawnSync, base = process.env, nonce } = {}) {
  if (argv[0] === '--changed-since') {
    if (argv.length !== 3 || argv[1].startsWith('--') || argv[2].startsWith('--')) {
      log(USAGE);
      return 2;
    }
    const { files, reason } = changedSince(argv[1], argv[2], run, root);
    if (files === null) {
      log(`BL-2272: ${reason}; the exports run.`);
      log('run=true');
      return 0;
    }
    const hits = files.filter((f) => !SKIP_ONLY_PATHS.some((re) => re.test(f)));
    log(hits.length ? `BL-2272: ${hits.length} of ${files.length} changed files are outside docs/, and any of them can reach a store bundle through a config that reads it; the exports run.` : `BL-2272: all ${files.length} changed files are under docs/; the exports are skipped.`);
    log(`run=${hits.length ? 'true' : 'false'}`);
    return 0;
  }
  const profiles = [];
  const sets = {};
  let bundlePath = null;
  let control = false;
  let keep = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : null);
    if (a === '--profile') {
      const p = next();
      if (!p) return (log(USAGE), 2);
      profiles.push(p);
    } else if (a === '--store-profiles') profiles.push('\0store');
    else if (a === '--set') {
      const kv = next();
      const m = kv && /^(EXPO_PUBLIC_[A-Z0-9_]+)=(.*)$/.exec(kv);
      if (!m) return (log(`--set takes EXPO_PUBLIC_NAME=value. ${USAGE}`), 2);
      if (PHASE_SWITCHES.some((s) => s.env === m[1])) return (log(`--set cannot set a phase switch (${m[1]}); the check reads them from eas.json. Use --control to prove it sees one on.`), 2);
      sets[m[1]] = m[2];
    } else if (a === '--bundle') {
      bundlePath = next();
      if (!bundlePath) return (log(USAGE), 2);
      bundlePath = resolve(bundlePath);
    } else if (a === '--control') control = true;
    else if (a === '--root') {
      const r = next();
      if (!r) return (log(USAGE), 2);
      root = resolve(r);
    } else if (a === '--keep') {
      keep = next();
      if (!keep) return (log(USAGE), 2);
      keep = resolve(keep);
    } else return (log(USAGE), 2);
  }
  const eas = JSON.parse(readFileSync(join(root, EAS_JSON), 'utf8'));
  const names = [...new Set(profiles.flatMap((p) => (p === '\0store' ? storeProfiles(eas) : [p])))];
  if (!names.length) return (log(USAGE), 2);
  if (bundlePath && names.length !== 1) return (log('--bundle checks one file against one profile: give exactly one --profile.'), 2);
  if (bundlePath && control) return (log('--control makes its own export; run it without --bundle.'), 2);
  for (const p of names) if (!eas.build?.[p]) return (log(`::error::BL-2272: no build profile "${p}" in ${EAS_JSON}.`), 2);
  if (!existsSync(join(root, 'node_modules'))) return (log('Run npm ci at the repository root first.'), 2);
  const runNonce = nonce ?? Math.random().toString(36).slice(2, 12).padEnd(6, '0');
  let ok = true;
  for (const profile of names) {
    const r = checkProfile({ root, eas, profile, sets, bundlePath, keep, nonce: runNonce, run, base });
    for (const l of r.lines) log(l);
    ok = r.ok && ok;
  }
  if (control) {
    const r = checkProfile({ root, eas, profile: names[0], sets, switches: { [CONTROL_SWITCH]: 'on' }, keep, nonce: runNonce, run, base });
    const sawIt = !r.ok && r.lines.some((l) => l.includes(`${CONTROL_SWITCH} is on`));
    log(sawIt ? `BL-2272 positive control: with ${CONTROL_SWITCH}=on the check fails on ${CONTROL_SWITCH}, so it can see a switch on.` : `::error::BL-2272 positive control: with ${CONTROL_SWITCH}=on in ${names[0]} the check did not report ${CONTROL_SWITCH} on, so a clean result proves nothing.`);
    if (!sawIt) for (const l of r.lines) log(l);
    ok = sawIt && ok;
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
