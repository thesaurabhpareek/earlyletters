// node --test scripts/release/phase-switch-bundle-check.test.mjs (BL-2272; NX-39-R37, NX-39-R39).
// Fast tests of the check's logic. The small bundles here copy the shape of a real `expo export:embed --platform ios
// --dev false --minify false` bundle of this app (4 Dec 2026): Metro's own require polyfill from node_modules, its
// module wrapper, and capabilities.ts and flag.ts as Babel emits them. They prove the logic, not the four routes: the
// routes, the store profiles and the positive control run on real exports of the real app in
// phase-switch-bundle-check.bundles.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { align, buildEnv, canaries, census, checkProfile, checkTexts, exportEmbed, isOn, literalValue, loadBundle, main, PHASE_SWITCHES, readerValues, readVerdict } from './phase-switch-bundle-check.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const caps = await import(pathToFileURL(join(REPO, 'apps/mobile/src/lib/capabilities.ts')).href);
const flag = await import(pathToFileURL(join(REPO, 'apps/mobile/src/lib/photos/flag.ts')).href);

const NONCE = 'abc123def';
const CANARY = canaries(NONCE);
const quiet = () => {};

const PRELUDE = `var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,process=globalThis.process||{},__METRO_GLOBAL_PREFIX__='';process.env=process.env||{};process.env.NODE_ENV=process.env.NODE_ENV||"production";
(function (global) {
${readFileSync(join(REPO, 'node_modules/metro-runtime/src/polyfills/require.js'), 'utf8')}
})(typeof globalThis !== 'undefined' ? globalThis : typeof global !== 'undefined' ? global : typeof window !== 'undefined' ? window : this);
`;
const mod = (id, body, deps = []) => `__d(function (global, require, _$$_IMPORT_DEFAULT, _$$_IMPORT_ALL, module, exports, _dependencyMap) {
  "use strict";
${body}
},${id},${JSON.stringify(deps)});
`;
const lit = (v) => (v === undefined ? 'undefined' : JSON.stringify(v));
/** capabilities.ts as Babel emits it, cut to the parts the check runs. `values` maps env to the inlined value. */
const capsModule = (values, { frozenRows = false } = {}) =>
  mod(
    10,
    `  Object.defineProperty(exports, '__esModule', { value: true });
  exports.parseServerFeatures = parseServerFeatures;
  exports.mediaPhaseBuilt = mediaPhaseBuilt;
  function parseServerFeatures(raw) {
    return (raw ?? '').trim().toLowerCase() === 'on';
  }
  var MEDIA_PHASE_SWITCHES = exports.MEDIA_PHASE_SWITCHES = Object.freeze([${PHASE_SWITCHES.map((s) => `${frozenRows ? 'Object.freeze(' : ''}{ phase: '${s.phase}', nx39: '${s.nx39}', env: '${s.env}', needs: ${s.phase === 'photos' || s.phase === 'occasions' ? 'null' : s.phase === 'momentsBackground' ? "'moments'" : "'photos'"}, pauseKeys: [] }${frozenRows ? ')' : ''}`).join(', ')}]);
  var MEDIA_PHASE_BUILD_VALUE = {
${PHASE_SWITCHES.map((s) => `    ${s.phase}: parseServerFeatures(${lit(values[s.env])})`).join(',\n')}
  };
  function mediaPhaseBuilt(phase) {
    var s = MEDIA_PHASE_SWITCHES.find(m => m.phase === phase);
    var own = MEDIA_PHASE_BUILD_VALUE[phase];
    return own && (s.needs === null || mediaPhaseBuilt(s.needs));
  }`,
  );
const flagModule = (value) =>
  mod(
    20,
    `  Object.defineProperty(exports, '__esModule', { value: true });
  var parsePhotosFlag = raw => (raw ?? '').trim().toLowerCase() === 'on';
  exports.parsePhotosFlag = parsePhotosFlag;
  var BUILD_VALUE = parsePhotosFlag(${lit(value)});
  var testOverride = null;
  var photosBuildEnabled = () => testOverride ?? BUILD_VALUE;
  exports.photosBuildEnabled = photosBuildEnabled;`,
  );
const screen = mod(30, `  var native = require(_dependencyMap[0]);\n  exports.title = 'Home';`, [40]);
const nativeOnly = mod(40, `  throw new Error('Invariant Violation: __fbBatchedBridgeConfig is not set, cannot invoke native modules');`);
const TAIL = '__r(30);\n__r(0);';

/** A bundle in which every switch has `values[env]` (or `fill`) in both readers; extra modules go before the tail. */
const bundle = (opts = {}) => {
  const { values = {}, photosFlagValue, extra = '', frozenRows } = opts;
  const fill = 'fill' in opts ? opts.fill : 'off';
  const v = Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, s.env in values ? values[s.env] : fill]));
  return PRELUDE + capsModule(v, { frozenRows }) + flagModule(photosFlagValue ?? v.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + extra + TAIL;
};
const canaryBundle = (extra = '') => bundle({ values: CANARY, extra: extra });
/** The four texts one profile's check reads, from one fixture: `extra(value)` adds modules that see `value`. */
const texts = ({ extra = () => '', target = {} } = {}) => ({
  canary: bundle({ values: CANARY, extra: extra('canary') }),
  unset: bundle({ fill: undefined, extra: extra('unset') }),
  on: bundle({ fill: 'on', extra: extra('on') }),
  target: bundle({ extra: extra('off'), ...target }),
});

test('[NX-39-R39] PHASE_SWITCHES is the app table: the same seven names, phases and NX-39 rows, in order', () => {
  assert.deepEqual(
    PHASE_SWITCHES.map((s) => [s.env, s.phase, s.nx39]),
    caps.MEDIA_PHASE_SWITCHES.map((s) => [s.env, s.phase, s.nx39]),
  );
});

test('[BL-2272] every canary reads as off in both real readers and in isOn, and differs per switch and per run', () => {
  for (const c of Object.values(CANARY)) {
    assert.equal(caps.parseServerFeatures(c), false, c);
    assert.equal(flag.parsePhotosFlag(c), false, c);
    assert.equal(isOn(c), false, c);
  }
  assert.equal(new Set(Object.values(CANARY)).size, 7);
  assert.notDeepEqual(canaries('zzz999zz'), CANARY);
  assert.throws(() => canaries('a"b'), /nonce/);
});

test('[NX-39-R39] isOn is the readers\' rule: only on, trimmed and lower-cased', () => {
  for (const v of ['on', 'On', ' ON ', '\ton\n']) {
    assert.equal(isOn(v), true, JSON.stringify(v));
    assert.equal(caps.parseServerFeatures(v), true);
  }
  for (const v of [undefined, null, '', ' ', 'off', 'OFF', 'true', '1', 'yes', 'onn', 'o n', 'enabled']) {
    assert.equal(isOn(v), false, JSON.stringify(v));
    assert.equal(caps.parseServerFeatures(v), false);
  }
});

test('[BL-2272] literalValue reads the literals Babel inlines', () => {
  assert.equal(literalValue('"off"'), 'off');
  assert.equal(literalValue('" on "'), ' on ');
  assert.equal(literalValue('"o\\u006e"'), 'on');
  assert.equal(literalValue('undefined'), undefined);
  assert.equal(literalValue('void 0'), undefined);
});

test('[BL-2272] align: the target may differ from the canary export only by one literal at each switch site', () => {
  const c = `a(${lit(CANARY.EXPO_PUBLIC_PHOTOS)});b(${lit(CANARY.EXPO_PUBLIC_VIDEO)});end`;
  const ok = align(c, 'a("off");b(undefined);end', CANARY);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.sites.map((s) => [s.env, s.literal]), [['EXPO_PUBLIC_PHOTOS', '"off"'], ['EXPO_PUBLIC_VIDEO', 'undefined']]);
  assert.deepEqual(align(c, 'a("on");b("off");end', CANARY).sites.map((s) => s.literal), ['"on"', '"off"']);
  const code = align(c, 'a("off");c("off");end', CANARY);
  assert.equal(code.ok, false);
  assert.equal(code.at, 9);
  assert.equal(align(c, 'a("off");b("off");end;extra', CANARY).ok, false, 'trailing text');
  assert.equal(align(c, 'a("off");b("off");en', CANARY).ok, false, 'short');
  assert.equal(align(c, 'a(!0);b("off");end', CANARY).ok, false, 'a non-literal at a site');
  assert.equal(align(c, 'a("off" + "");b("off");end', CANARY).ok, false, 'an expression after the literal');
});

test('[BL-2272] a bundle shaped like the real export loads without running the app, and its readers run', () => {
  const b = loadBundle(bundle());
  assert.deepEqual([...b.factories.keys()], [10, 20, 40, 30]);
  assert.equal(b.require(10).mediaPhaseBuilt('photos'), false);
  assert.equal(b.require(20).photosBuildEnabled(), false);
  assert.throws(() => b.require(30), /fbBatchedBridgeConfig/);
  assert.throws(() => loadBundle('var x = 1;'), /not a Metro bundle/);
});

test('[BL-2272] the shaped store bundle passes: eight sites, both readers, all off, unset and all-on move only the sites', () => {
  const r = checkTexts(texts(), CANARY, 'shaped');
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /every phase switch is off\. 8 switch sites, all in capabilities\.ts \(module 10\) and lib\/photos\/flag\.ts \(module 20\)/);
  assert.match(r.lines.join('\n'), /Positive control: all 8 reads say on in the all-on export/);
  const unset = checkTexts({ ...texts(), target: bundle({ fill: undefined }) }, CANARY, 'profile writes none');
  assert.equal(unset.ok, true, unset.lines.join('\n'));
});

test('[BL-2272] any one switch on fails, by its literal and by the emitted reader run in a vm', () => {
  for (const s of PHASE_SWITCHES) {
    const r = checkTexts({ ...texts(), target: bundle({ values: { [s.env]: ' On ' } }) }, CANARY, 'one on');
    assert.equal(r.ok, false, s.env);
    const text = r.lines.join('\n');
    assert.match(text, new RegExp(`${s.env} is on in the emitted code`), s.env);
    assert.match(text, new RegExp(`${s.env} is on: the emitted capabilities\\.ts says so when run`), `${s.env}: the needs probe must show the phase's own value`);
  }
  const p0 = checkTexts({ ...texts(), target: bundle({ values: { EXPO_PUBLIC_PHOTOS: 'on' } }) }, CANARY, 'p0');
  assert.match(p0.lines.join('\n'), /EXPO_PUBLIC_PHOTOS is on: the emitted lib\/photos\/flag\.ts says so when run/);
});

test('[BL-2272] a switch value in a third module fails the census, even when every value is off', () => {
  const extra = (v) => mod(50, `  exports.videoOn = parse(${lit(v)});`);
  const r = checkTexts({ canary: canaryBundle(extra(CANARY.EXPO_PUBLIC_VIDEO)), target: bundle({ extra: extra('off') }) }, CANARY, 'third');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /module 50 holds EXPO_PUBLIC_VIDEO but is neither phase switch reader/);
});

test('[BL-2272] a reader that lost its inlined value fails the census (a transformer or plugin replaced the read)', () => {
  const values = { ...CANARY, EXPO_PUBLIC_OCCASIONS: 'on' };
  const c = PRELUDE + capsModule(values) + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary: c, target: bundle({ values: { EXPO_PUBLIC_OCCASIONS: 'on' } }) }, CANARY, 'replaced');
  assert.equal(r.ok, false);
  const text = r.lines.join('\n');
  assert.match(text, /capabilities\.ts \(module 10\) must hold each switch value exactly once; .* so EXPO_PUBLIC_OCCASIONS is not read from the build env there/);
  assert.match(text, /EXPO_PUBLIC_OCCASIONS is on: the emitted capabilities\.ts says so when run/);
});

test('[BL-2272] a value outside every module, or a missing reader, fails', () => {
  const outside = PRELUDE.replace('process.env.NODE_ENV=', `process.env.EXPO_PUBLIC_VIDEO=${lit(CANARY.EXPO_PUBLIC_VIDEO)};process.env.NODE_ENV=`);
  const c = outside + capsModule(CANARY) + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const t = PRELUDE.replace('process.env.NODE_ENV=', 'process.env.EXPO_PUBLIC_VIDEO="off";process.env.NODE_ENV=') + bundle().slice(PRELUDE.length);
  assert.match(checkTexts({ canary: c, target: t }, CANARY, 'outside').lines.join('\n'), /EXPO_PUBLIC_VIDEO: 1 of its 2 inlined values sit outside any module/);
  const noFlag = PRELUDE + capsModule(CANARY) + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary: noFlag, target: PRELUDE + capsModule(Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, 'off']))) + nativeOnly + screen + TAIL }, CANARY, 'no flag');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /expected one lib\/photos\/flag\.ts module \(exports photosBuildEnabled and parsePhotosFlag\), found 0/);
});

test('[BL-2272] code that differs anywhere but a switch site fails, so the census describes the target', () => {
  const r = checkTexts({ canary: canaryBundle(), target: bundle().replace("exports.title = 'Home'", "exports.title = 'Away'") }, CANARY, 'drift');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /is not the canary export with one literal at each switch site; it differs at byte \d+ \(module 30, at "exports\.title = 'Away';"\)/);
});

test('[BL-2272] frozen rows make the needs probe fail closed instead of reading a needs-masked value', () => {
  const t = bundle({ frozenRows: true });
  const { readers } = census(canaryBundle(), CANARY);
  const r = readerValues(t, readers);
  assert.match(r.problems.join('\n'), /could not read each phase's own value/);
});

test('[BL-2272] a folded read (the canary leaves no trace) fails because its code moves when the switches are unset', () => {
  // What Metro emits for `export const videoOn = !!process.env.EXPO_PUBLIC_VIDEO;` in a Release transform: the value
  // is inlined, then constantFoldingPlugin folds it, so "off" and a canary both ship as true and unset as false.
  const folded = (value) => mod(50, `  var videoOn = ${value === 'unset' ? 'false' : 'true'};\n  exports.videoOn = videoOn;`);
  const r = checkTexts(texts({ extra: folded }), CANARY, 'folded');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /with every phase switch left out of the env, the code changes outside the switch sites, at byte \d+ \(module 50, at "var videoOn = false;"\)/);
  assert.doesNotMatch(r.lines.join('\n'), /holds EXPO_PUBLIC_VIDEO/, 'the census alone cannot see it');
  // A read that folds the same for unset and off but differs for on (`=== 'on'`) shows in the all-on export.
  const strict = (value) => mod(50, `  var videoOn = ${value === 'on' ? 'true' : 'false'};`);
  assert.match(checkTexts(texts({ extra: strict }), CANARY, 'strict').lines.join('\n'), /with every phase switch on, the code changes outside the switch sites/);
});

test('[BL-2272] a reader that lost its canary is still found by its exports and run, so its value is reported', () => {
  const c = PRELUDE + capsModule(CANARY) + flagModule('on') + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary: c, target: bundle({ photosFlagValue: 'on' }) }, CANARY, 'flag rewritten');
  const text = r.lines.join('\n');
  assert.match(text, /lib\/photos\/flag\.ts \(module 20\) must hold EXPO_PUBLIC_PHOTOS exactly once and no other switch; it holds no switch value/);
  assert.match(text, /EXPO_PUBLIC_PHOTOS is on: the emitted lib\/photos\/flag\.ts says so when run/);
});

test('[BL-2272] the positive control fails when the all-on export does not read as on (a check that cannot see on proves nothing)', () => {
  const blind = { ...texts(), on: bundle({ fill: 'on', photosFlagValue: 'off' }) };
  const r = checkTexts(blind, CANARY, 'blind');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /positive control: with every phase switch on, the emitted readers say on for 7 of 8 reads/);
});

test('[BL-2272] usage: --set refuses a phase switch, --bundle takes one profile, unknown flags are usage errors', async () => {
  const log = [];
  const say = (s) => log.push(s);
  assert.equal(await main(['--profile', 'production', '--set', 'EXPO_PUBLIC_VIDEO=off'], { root: REPO, log: say }), 2);
  assert.match(log.join('\n'), /--set cannot set a phase switch/);
  assert.equal(await main(['--store-profiles', '--bundle', '/nowhere/main.jsbundle'], { root: REPO, log: say }), 2);
  assert.equal(await main(['--profile', 'production', '--bundle', '/x', '--control'], { root: REPO, log: say }), 2);
  assert.equal(await main(['--profile'], { root: REPO, log: say }), 2);
  assert.equal(await main(['--wat'], { root: REPO, log: say }), 2);
  assert.equal(await main([], { root: REPO, log: say }), 2);
  assert.equal(await main(['--profile', 'nope'], { root: REPO, log: quiet }), 2);
});

test('[BL-2272] [BL-2394] --changed-since skips the exports only when every changed file is under docs/, and runs them when git cannot answer', async () => {
  const fake = (files, status = 0) => () => ({ status, stdout: files.join('\n'), stderr: 'bad revision' });
  const decide = async (files, status) => {
    const log = [];
    assert.equal(await main(['--changed-since', 'a1', 'b2'], { root: REPO, log: (s) => log.push(s), run: fake(files, status) }), 0);
    return log.at(-1);
  };
  assert.equal(await decide(['docs/x.md', 'docs/ops/proposed/y.md']), 'run=false');
  assert.equal(await decide([]), 'run=false', 'an empty diff changes no bundle');
  for (const f of [
    'apps/mobile/metro.config.js',
    'apps/mobile/babel.config.js',
    'apps/mobile/app.config.ts',
    'packages/core/src/x.ts',
    'scripts/release/phase-switch-bundle-check.mjs',
    'scripts/release/phase-switch-metro-cache-guard.cjs',
    // Root-level files a merged loader can read (Review A 2, Review B 4): none is in seam-guard's BUNDLE_PATHS.
    'config/phases.env',
    '.env',
    '.env.production',
    'babel.config.js',
    'metro.config.js',
    'app.config.ts',
    'supabase/tests/a.mjs',
  ]) {
    assert.equal(await decide([f]), 'run=true', f);
    assert.equal(await decide(['docs/x.md', f]), 'run=true', `docs/x.md and ${f}`);
  }
  assert.equal(await decide([], 128), 'run=true');
});

// BL-2393: with CI set, export:embed drops --reset-cache, and Metro's transform cache ignores EXPO_PUBLIC_* values, so
// a warm cache ships an earlier build's value. fakeMetro is Metro with exactly that flaw: its one cache store is
// <TMPDIR>/metro-cache (or wherever `cacheIn` says), keyed without the value, and the bundle carries the cached
// value. For the Metro config it either trusts the check inside the export (`config: 'stub'` writes a passing verdict
// line, or the one `verdict` names) or runs it for real (`config: 'real'`): a node process that does what export:embed
// does before Metro starts (setNodeEnv('production'), loadEnvFiles, loadUserConfig with the CLI's own
// EXPO_OVERRIDE_METRO_CONFIG), then writes one entry through every store it got, as Metro's Cache.set does on a miss.
// The real-bundle file reproduces the flaw on the real app and checks the same guarantee there.
const scratch = [];
process.on('exit', () => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});
const tmp = (name) => {
  const d = mkdtempSync(join(tmpdir(), `bl2393-${name}-`));
  scratch.push(d);
  return d;
};
/** What export:embed does before Metro starts, then a write through every store; `exportEnv` false skips the first two steps. */
const exportStart = (exportEnv = true) => `const { createRequire } = require('node:module');
const path = require('node:path');
const projectRoot = process.cwd();
const fromProject = createRequire(path.join(projectRoot, 'package.json'));
const cli = createRequire(createRequire(fromProject.resolve('expo/package.json')).resolve('@expo/cli/package.json'));
const { setNodeEnv, loadEnvFiles } = cli('@expo/cli/build/src/utils/nodeEnv');
const { env } = cli('@expo/cli/build/src/utils/env');
const { loadUserConfig } = cli('@expo/metro-config');
const { getMetroServerRoot } = cli('@expo/config/paths');
${exportEnv ? "setNodeEnv('production');\nloadEnvFiles(projectRoot);" : ''}
loadUserConfig({ projectRoot, serverRoot: getMetroServerRoot(projectRoot), overrideConfigPath: env.EXPO_OVERRIDE_METRO_CONFIG ?? undefined })
  .then(async (c) => {
    for (const s of c.cacheStores) await s.set(Buffer.alloc(32, 7), { video: process.env.EXPO_PUBLIC_VIDEO ?? null });
    console.log(JSON.stringify({ stores: c.cacheStores.length }));
  })
  .catch((e) => { console.error(String((e && e.message) || e)); process.exit(1); });`;
/** The parameters exportEmbed baked into the one-line config it passes the export. */
const guardParams = (env) => JSON.parse(/guardedConfig\((.*)\);\s*$/.exec(readFileSync(env.EXPO_OVERRIDE_METRO_CONFIG, 'utf8'))[1]);
const fakeMetro = ({ config = 'stub', verdict = 'ok', cacheIn = (env) => join(env.TMPDIR, 'metro-cache'), litter = false, link = null, calls = [] } = {}) =>
  (cmd, args, opts) => {
    calls.push({ cmd, env: opts.env });
    if (config === 'real') {
      const r = spawnSync(process.execPath, ['-e', exportStart()], { cwd: opts.cwd, env: opts.env, encoding: 'utf8' });
      if (r.status !== 0) return { status: 1, stdout: r.stdout, stderr: r.stderr };
    } else if (verdict !== 'none') {
      const p = guardParams(opts.env);
      const line = verdict === 'ok' ? { token: p.token, nodeEnv: 'production', ok: true, stores: ['FileStore'], problems: [] } : { token: p.token, nodeEnv: 'production', ok: false, stores: ['FileStore', 'HttpStore'], problems: ['it has 2 cache stores (FileStore, HttpStore), not one'] };
      writeFileSync(p.verdict, `${JSON.stringify(line)}\n`, { flag: 'a' });
      if (verdict !== 'ok') return { status: 1, stdout: '', stderr: 'BL-2393: the Metro config this export loaded fails the fresh cache check' };
    }
    // litter: what a real export also writes into TMPDIR besides Metro's cache (Review A, note 2).
    if (litter) {
      mkdirSync(join(opts.env.TMPDIR, 'node-compile-cache'), { recursive: true });
      writeFileSync(join(opts.env.TMPDIR, 'metro-file-map-ios-0'), 'map');
      writeFileSync(join(opts.env.TMPDIR, 'node-compile-cache', 'entry'), 'v8');
    }
    if (link) symlinkSync(link, join(opts.env.TMPDIR, 'metro-cache'));
    const entry = join(cacheIn(opts.env), 'capabilities');
    if (!existsSync(entry)) {
      mkdirSync(dirname(entry), { recursive: true });
      writeFileSync(entry, String(opts.env.EXPO_PUBLIC_VIDEO));
    }
    writeFileSync(args[args.indexOf('--bundle-output') + 1], `__d(function () { video: parseServerFeatures(${JSON.stringify(readFileSync(entry, 'utf8'))}); }, 1, []);`);
    return { status: 0, stdout: '', stderr: '' };
  };
const warmEnv = (warm, value) => {
  const { NODE_ENV: _unset, ...env } = process.env;
  return { ...env, CI: '1', TMPDIR: warm, EXPO_PUBLIC_VIDEO: value };
};

test('[BL-2393] fakeMetro has the flaw: two exports on one TMPDIR with CI set, and the second ships the first value', () => {
  const warm = tmp('warm');
  const run = fakeMetro({ verdict: 'none' });
  const at = (name, value) => {
    const out = join(warm, name);
    run('npx', ['--bundle-output', out], { env: warmEnv(warm, value) });
    return readFileSync(out, 'utf8');
  };
  at('a.jsbundle', 'on');
  assert.match(at('b.jsbundle', 'off'), /parseServerFeatures\("on"\)/);
});

test('[BL-2393] each export gets a new empty Metro cache, so a warm TMPDIR with CI set cannot ship an earlier value', () => {
  const warm = tmp('warm');
  const out = tmp('out');
  const calls = [];
  const run = fakeMetro({ calls });
  const a = exportEmbed(REPO, warmEnv(warm, 'on'), join(out, 'a'), run);
  const b = exportEmbed(REPO, warmEnv(warm, 'off'), join(out, 'b'), run);
  assert.equal(a.status, 'ok', a.reason);
  assert.equal(b.status, 'ok', b.reason);
  assert.match(a.text, /parseServerFeatures\("on"\)/);
  assert.match(b.text, /parseServerFeatures\("off"\)/, 'the second export inlined its own value, not the cached one');
  assert.deepEqual(readdirSync(warm), [], 'nothing reached the shared TMPDIR');
  assert.equal(calls.length, 2);
  const dirs = calls.map((c) => c.env.TMPDIR);
  assert.notEqual(dirs[0], dirs[1]);
  for (const c of calls) {
    assert.equal(c.cmd, 'npx');
    assert.notEqual(c.env.TMPDIR, warm);
    assert.equal(c.env.TMP, c.env.TMPDIR);
    assert.equal(c.env.TEMP, c.env.TMPDIR);
    assert.equal(c.env.CI, '1', 'CI stays set, as on a runner: the check does not rely on --reset-cache');
    assert.equal(existsSync(c.env.TMPDIR), false, 'each fresh cache is removed after its export');
    assert.equal(existsSync(c.env.EXPO_OVERRIDE_METRO_CONFIG), false, 'and so is its guard config');
  }
  assert.equal(a.cacheEntries, 1);
});

test('[BL-2393] an export whose Metro cache is not in its new TMPDIR fails, even when the export wrote other files there', () => {
  for (const litter of [false, true]) {
    const elsewhere = tmp('persistent');
    const r = exportEmbed(REPO, warmEnv(tmp('warm'), 'off'), join(tmp('out'), 'a'), fakeMetro({ litter, cacheIn: () => join(elsewhere, 'metro-cache') }));
    assert.equal(r.status, 'failed', `litter ${litter}`);
    assert.match(r.reason, /could not prove a fresh Metro cache: Metro wrote no cache entry under this export's new TMPDIR .* may hold an earlier build's EXPO_PUBLIC_\* values/);
  }
});

test('[BL-2393] a symlink in the new TMPDIR fails the export: its cache entries may be somewhere else', () => {
  const elsewhere = tmp('persistent');
  const r = exportEmbed(REPO, warmEnv(tmp('warm'), 'off'), join(tmp('out'), 'a'), fakeMetro({ link: elsewhere }));
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /could not prove a fresh Metro cache: .*metro-cache in this export's new TMPDIR is a symlink/);
  assert.ok(existsSync(join(elsewhere, 'capabilities')), 'the entry went through the link');
});

test('[BL-2393] an export that did not run the check inside it, or whose check failed, fails with that reason', () => {
  const none = exportEmbed(REPO, warmEnv(tmp('warm'), 'off'), join(tmp('out'), 'a'), fakeMetro({ verdict: 'none' }));
  assert.equal(none.status, 'failed');
  assert.match(none.reason, /could not prove a fresh Metro cache: the export did not run the Metro cache check inside it \(no verdict at .*\)/);
  const failed = exportEmbed(REPO, warmEnv(tmp('warm'), 'off'), join(tmp('out'), 'a'), fakeMetro({ verdict: 'fail' }));
  assert.equal(failed.status, 'failed');
  assert.match(failed.reason, /checked inside the export \(NODE_ENV=production, the app's env files loaded\): it has 2 cache stores \(FileStore, HttpStore\), not one/);
  const eas = JSON.parse(readFileSync(join(REPO, 'apps/mobile/eas.json'), 'utf8'));
  const r = checkProfile({ root: REPO, eas, profile: 'production', nonce: NONCE, run: fakeMetro({ verdict: 'fail' }) });
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^::error::BL-2272 production: the canary export could not prove a fresh Metro cache: the app's Metro config, checked inside the export .*2 cache stores/);
});

test('[BL-2393] readVerdict fails closed on a missing, empty, malformed, foreign or failing verdict', () => {
  const dir = tmp('verdict');
  const good = { token: 't0', nodeEnv: 'production', ok: true, stores: ['FileStore'], problems: [] };
  const cases = [
    [null, /no verdict at/],
    ['', /wrote an empty verdict/],
    ['{"token":"t0","ok":tru\n', /not JSON/],
    [`${JSON.stringify({ ...good, token: 'other' })}\n`, /not from this export's Metro cache check/],
    [`${JSON.stringify(good)}\n${JSON.stringify({ ...good, ok: false, problems: ['it did not load (boom)'] })}\n`, /it did not load \(boom\)/],
    [`${JSON.stringify({ ...good, stores: ['FileStore', 'FileStore'] })}\n`, /it did not say ok/],
    [`${JSON.stringify({ ...good, problems: ['x'] })}\n`, /: x, so this export could read/],
    [`${JSON.stringify({ ...good, ok: 'true' })}\n`, /it did not say ok/],
  ];
  cases.forEach(([text, reason], i) => {
    const p = join(dir, `v${i}.jsonl`);
    if (text !== null) writeFileSync(p, text);
    const v = readVerdict(p, 't0');
    assert.equal(v.ok, false, `case ${i}`);
    assert.match(v.reason, reason, `case ${i}`);
  });
  writeFileSync(join(dir, 'ok.jsonl'), `${JSON.stringify(good)}\n${JSON.stringify(good)}\n`);
  assert.deepEqual(readVerdict(join(dir, 'ok.jsonl'), 't0'), { ok: true, loads: 2 });
});

/** A scratch app (apps/mobile with node_modules linked) whose metro.config.js is `metroConfig`. Returns its root. */
const scratchApp = (metroConfig, files = {}) => {
  const root = tmp('app');
  const app = join(root, 'apps/mobile');
  mkdirSync(app, { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(app, 'node_modules'));
  writeFileSync(join(app, 'package.json'), '{ "name": "bl2393-scratch", "main": "./index.js" }\n');
  writeFileSync(join(app, 'index.js'), '');
  writeFileSync(join(app, 'metro.config.js'), metroConfig);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(app, name), text);
  return root;
};
const withSecondStore = (when, rootExpression) => `const { getDefaultConfig } = require('expo/metro-config');
const { FileStore } = require('metro-cache');
const config = getDefaultConfig(__dirname);
if (${when}) config.cacheStores = [...config.cacheStores, new FileStore({ root: ${rootExpression} })];
module.exports = config;
`;
/** How many stores the config has when loaded with NODE_ENV unset and no env file: what #2431's first probe saw. */
const storesOutsideExport = (cwd, env = {}) => {
  const { NODE_ENV: _unset, ...base } = process.env;
  const r = spawnSync(process.execPath, ['-e', exportStart(false)], { cwd, env: { ...base, ...env, TMPDIR: tmp('outside') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1)).stores;
};
const realExport = (root, env = {}) => exportEmbed(root, { ...warmEnv(tmp('warm'), 'off'), ...env }, join(tmp('out'), 'a'), fakeMetro({ config: 'real' }));

test("[BL-2393] the app's real Metro config, checked inside the export, passes and keeps its entries in the new TMPDIR", () => {
  const r = realExport(REPO);
  assert.equal(r.status, 'ok', r.reason);
  assert.equal(r.cacheEntries, 2, 'the export-start entry and the fake build entry, both in the fresh folder');
});

test('[BL-2393] a Metro config that adds a second store only when NODE_ENV is production fails inside the export', () => {
  const second = tmp('second');
  const root = scratchApp(withSecondStore("process.env.NODE_ENV === 'production'", JSON.stringify(second)));
  assert.equal(storesOutsideExport(join(root, 'apps/mobile')), 1, 'outside the export, with NODE_ENV unset, the config shows one store');
  const r = realExport(root);
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /checked inside the export \(NODE_ENV=production, the app's env files loaded\): it has 2 cache stores \(BinaryFileStore, FileStore\), not one/);
  assert.deepEqual(readdirSync(second), [], 'the export stopped before Metro wrote to the second store');
});

test('[BL-2393] a Metro config that adds a second store only when .env.production sets a value fails inside the export', () => {
  const second = tmp('second');
  const root = scratchApp(withSecondStore('process.env.BL2393_SECOND_CACHE', 'process.env.BL2393_SECOND_CACHE'), { '.env.production': `BL2393_SECOND_CACHE=${second}\n` });
  assert.equal(storesOutsideExport(join(root, 'apps/mobile'), { NODE_ENV: 'production' }), 1, 'without the env files loaded, the config shows one store even in production');
  const r = realExport(root);
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /checked inside the export .*: it has 2 cache stores \(BinaryFileStore, FileStore\), not one/);
  assert.deepEqual(readdirSync(second), []);
});

test("[BL-2393] a caller's EXPO_OVERRIDE_METRO_CONFIG is the config the check loads and checks, so it cannot skip the check", () => {
  // Review B's reproduction, fast: an override that loads the app's config and adds a persistent second store in
  // production builds only.
  const second = tmp('second');
  const dir = tmp('override');
  const marker = join(dir, 'loaded');
  writeFileSync(join(dir, 'two.js'), `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'two\\n');
const { FileStore } = require(require.resolve('metro-cache', { paths: [${JSON.stringify(join(REPO, 'apps/mobile'))}] }));
const config = require(${JSON.stringify(join(REPO, 'apps/mobile/metro.config.js'))});
module.exports = process.env.NODE_ENV === 'production' ? { ...config, cacheStores: [...config.cacheStores, new FileStore({ root: ${JSON.stringify(second)} })] } : config;
`);
  writeFileSync(join(dir, 'one.js'), `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'one\\n');
module.exports = require(${JSON.stringify(join(REPO, 'apps/mobile/metro.config.js'))});
`);
  const two = realExport(REPO, { EXPO_OVERRIDE_METRO_CONFIG: join(dir, 'two.js') });
  assert.equal(two.status, 'failed');
  assert.match(two.reason, /it has 2 cache stores \(FileStore, FileStore\), not one/);
  assert.deepEqual(readdirSync(second), []);
  const one = realExport(REPO, { EXPO_OVERRIDE_METRO_CONFIG: ` ${join(dir, 'one.js')} ` });
  assert.equal(one.status, 'ok', one.reason);
  assert.equal(readFileSync(marker, 'utf8'), 'two\none\n', "the caller's override was loaded, inside the check, in place of the app's config");
});

test('[BL-2393] a store moved out of the new TMPDIR, a store that keeps no files there, a config that warms the cache or one that does not load fails inside the export', () => {
  const fixed = tmp('fixed');
  for (const [body, reason] of [
    [`config.cacheStores = [new (require('metro-cache').FileStore)({ root: ${JSON.stringify(fixed)} })];`, /its one cache store \(FileStore\) reads outside .*metro-cache: /],
    ['config.cacheStores = [new (class HttpStore { async get() { return null; } async set() {} })()];', /its one cache store \(HttpStore\) read no file for a key it does not hold/],
    ["require('node:fs').mkdirSync(require('node:path').join(require('node:os').tmpdir(), 'metro-cache', 'aa'), { recursive: true }); require('node:fs').writeFileSync(require('node:path').join(require('node:os').tmpdir(), 'metro-cache', 'aa', 'warm'), 'x');", /metro-cache already held 1 file\(s\) when the export loaded its Metro config/],
    ["throw new Error('no config here');", /it did not load \(no config here\)/],
  ]) {
    const r = realExport(scratchApp(`const { getDefaultConfig } = require('expo/metro-config');\nconst config = getDefaultConfig(__dirname);\n${body}\nmodule.exports = config;\n`));
    assert.equal(r.status, 'failed', String(reason));
    assert.match(r.reason, reason);
  }
  assert.deepEqual(readdirSync(fixed), []);
});

test('[BL-2393] an export never takes __EXPO_EAGER_BUNDLE_OPTIONS, with which export:embed copies an earlier bundle', () => {
  const eas = JSON.parse(readFileSync(join(REPO, 'apps/mobile/eas.json'), 'utf8'));
  const env = buildEnv({ PATH: '/bin', __EXPO_EAGER_BUNDLE_OPTIONS: '{"key":"x"}', NODE_ENV: 'development' }, eas, 'production');
  assert.equal('__EXPO_EAGER_BUNDLE_OPTIONS' in env, false);
  assert.equal('NODE_ENV' in env, false);
  assert.equal(env.CI, '1');
  // exportEmbed drops it too, for a caller that does not go through buildEnv.
  const calls = [];
  const r = exportEmbed(REPO, { ...warmEnv(tmp('warm'), 'off'), __EXPO_EAGER_BUNDLE_OPTIONS: '{"key":"x"}' }, join(tmp('out'), 'a'), fakeMetro({ calls }));
  assert.equal(r.status, 'ok', r.reason);
  assert.equal('__EXPO_EAGER_BUNDLE_OPTIONS' in calls[0].env, false);
});

// BL-2394 (e): the four branches of the census and the unset and all-on comparisons that Review A's mutants showed no
// test covered. Each fixture is off everywhere in the target, so only the branch under test can fail it.
const withId = (module, from, to) => module.replace(`},${from},[]);`, `},${to},[]);`);

test('[BL-2394] capabilities.ts holding one switch value twice fails the census', () => {
  const twice = capsModule(CANARY).replace('  function mediaPhaseBuilt(phase) {', `  var again = parseServerFeatures(${lit(CANARY.EXPO_PUBLIC_VIDEO)});\n  function mediaPhaseBuilt(phase) {`);
  const canary = PRELUDE + twice + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const offTwice = capsModule(Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, 'off']))).replace('  function mediaPhaseBuilt(phase) {', '  var again = parseServerFeatures("off");\n  function mediaPhaseBuilt(phase) {');
  const target = PRELUDE + offTwice + flagModule('off') + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary, target }, CANARY, 'twice');
  assert.equal(r.ok, false, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /capabilities\.ts \(module 10\) must hold each switch value exactly once; it holds .*EXPO_PUBLIC_VIDEO x2.*, so EXPO_PUBLIC_VIDEO is not read from the build env there/);
});

test('[BL-2394] two capabilities-shaped modules fail the census, even when each holds every value once', () => {
  const off = Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, 'off']));
  const canary = PRELUDE + capsModule(CANARY) + withId(capsModule(CANARY), 10, 11) + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const target = PRELUDE + capsModule(off) + withId(capsModule(off), 10, 11) + flagModule('off') + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary, target }, CANARY, 'two');
  assert.equal(r.ok, false, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /expected one capabilities\.ts module \(exports MEDIA_PHASE_SWITCHES and mediaPhaseBuilt\), found 2/);
});

test('[BL-2394] lib/photos/flag.ts holding a second switch value fails the census', () => {
  const flagAlso = (photos, video) => flagModule(photos).replace('  var testOverride = null;', `  var videoToo = parsePhotosFlag(${lit(video)});\n  var testOverride = null;`);
  const canary = PRELUDE + capsModule(CANARY) + flagAlso(CANARY.EXPO_PUBLIC_PHOTOS, CANARY.EXPO_PUBLIC_VIDEO) + nativeOnly + screen + TAIL;
  const target = PRELUDE + capsModule(Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, 'off']))) + flagAlso('off', 'off') + nativeOnly + screen + TAIL;
  const r = checkTexts({ canary, target }, CANARY, 'flag holds two');
  assert.equal(r.ok, false, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /lib\/photos\/flag\.ts \(module 20\) must hold EXPO_PUBLIC_PHOTOS exactly once and no other switch; it holds EXPO_PUBLIC_PHOTOS, EXPO_PUBLIC_VIDEO/);
});

test('[BL-2394] a switch site the build env does not reach fails in the unset and all-on exports', () => {
  // The unset export ships "off" at P3 (a loader wrote a default): off, so nothing but this comparison sees it.
  const unset = checkTexts({ ...texts(), unset: bundle({ fill: undefined, values: { EXPO_PUBLIC_VIDEO: 'off' } }) }, CANARY, 'unset reached');
  assert.equal(unset.ok, false, unset.lines.join('\n'));
  assert.match(unset.lines.join('\n'), /with every phase switch unset, a switch site holds undefined, "off", not only undefined: the build env does not reach every read/);
  const on = checkTexts({ ...texts(), on: bundle({ fill: 'on', values: { EXPO_PUBLIC_OCCASIONS: ' on' } }) }, CANARY, 'on reached');
  assert.equal(on.ok, false, on.lines.join('\n'));
  assert.match(on.lines.join('\n'), /with every phase switch on, a switch site holds "on", " on", not only "on"/);
});

// BL-2394 (f, g): a fake Metro that inlines the env it is given into the shaped bundle, so main() runs end to end with
// no real export: it writes a passing verdict for the Metro cache check inside the export (BL-2393) and a cache entry
// where TMPDIR says.
const shapedMetro = (calls = []) => (cmd, args, opts) => {
  calls.push({ cmd, args, env: opts.env });
  const p = guardParams(opts.env);
  writeFileSync(p.verdict, `${JSON.stringify({ token: p.token, nodeEnv: 'production', ok: true, stores: ['FileStore'], problems: [] })}\n`, { flag: 'a' });
  mkdirSync(join(opts.env.TMPDIR, 'metro-cache'), { recursive: true });
  writeFileSync(join(opts.env.TMPDIR, 'metro-cache', 'entry'), 'x');
  writeFileSync(args[args.indexOf('--bundle-output') + 1], bundle({ fill: undefined, values: Object.fromEntries(PHASE_SWITCHES.filter((s) => s.env in opts.env).map((s) => [s.env, opts.env[s.env]])) }));
  return { status: 0, stdout: '', stderr: '' };
};

test('[BL-2394] a site literal with a \\x escape is a finding with exit 1, not a stack trace', async () => {
  const file = join(tmp('xesc'), 'main.jsbundle');
  // The escaped literal reads as "on"; JSON.parse cannot read it.
  writeFileSync(file, bundle({ values: { EXPO_PUBLIC_VIDEO: 'XESC' } }).replace('"XESC"', '"\\x6fn"'));
  const log = [];
  const code = await main(['--profile', 'production', '--bundle', file], { root: REPO, log: (l) => log.push(l), run: shapedMetro(), nonce: NONCE });
  assert.equal(code, 1, log.join('\n'));
  const text = log.join('\n');
  assert.match(text, /EXPO_PUBLIC_VIDEO holds "\\x6fn" at byte \d+ \(module 10, .*\), a string this check cannot read \(an escape JSON does not have\), so it is not proven off/);
  assert.match(text, /EXPO_PUBLIC_VIDEO is on: the emitted capabilities\.ts says so when run/);
  assert.doesNotMatch(text, /SyntaxError|\n\s+at /);
});

test('[BL-2394] exports run expo with npx --no-install, so a missing expo fails closed instead of coming from npm', async () => {
  const calls = [];
  const code = await main(['--profile', 'production'], { root: REPO, log: quiet, run: shapedMetro(calls), nonce: NONCE });
  assert.equal(code, 0);
  const exports = calls.filter((c) => c.cmd === 'npx');
  assert.equal(exports.length, 4);
  for (const c of exports) assert.deepEqual(c.args.slice(0, 3), ['--no-install', 'expo', 'export:embed']);
});

// The two workflow proposals (docs/ops/proposed/phase-switch-bundle-check.md) are patches, so
// scripts/ci/proposed-patch-applies.test.mjs already fails when they stop applying. These tests read what the ci.yml
// patch adds, paste it at its point in memory with size-gate's proposal pasted too, and check the job, so a paste that
// breaks BL-2130's order (seam-guard, size-gate, required) or drops a property goes red here first.
const { parse: parseYaml } = await import('yaml');
const PROPOSED = join(REPO, 'docs/ops/proposed/workflows');
const added = (patch) =>
  readFileSync(join(PROPOSED, patch), 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
const ciWith = ({ sizeGate }) => {
  let ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
  ci = ci.replace('\n  seam-guard:\n', `\n${added('phase-switch-bundle-ci.patch').join('\n')}\n  seam-guard:\n`);
  if (sizeGate) ci = ci.replace('\n  required:\n', `\n${readFileSync(join(PROPOSED, 'size-gate-step.yml'), 'utf8').replace(/\n+$/, '')}\n\n  required:\n`);
  return parseYaml(ci).jobs;
};

test('[BL-2272] the ci.yml proposal: one job before seam-guard, advisory, on the heavy lane, and BL-2130 order still holds', () => {
  for (const sizeGate of [false, true]) {
    const jobs = ciWith({ sizeGate });
    const names = Object.keys(jobs);
    assert.equal(names.indexOf('seam-guard'), names.indexOf('phase-switch-bundle') + 1, `sizeGate=${sizeGate}`);
    if (sizeGate) {
      assert.equal(names.indexOf('size-gate'), names.indexOf('seam-guard') + 1);
      assert.equal(names.indexOf('required'), names.indexOf('size-gate') + 1);
    }
    const job = jobs['phase-switch-bundle'];
    assert.equal(job.needs, 'install');
    assert.equal(job.if, "needs.install.outputs.heavy == 'true'");
    assert.ok(![].concat(jobs.required.needs).includes('phase-switch-bundle'), 'advisory until Karma adds it to required');
    const uses = job.steps.map((s) => s.uses).filter(Boolean);
    for (const u of uses) assert.match(u, /^(\.\/\S+|[\w.-]+\/[\w.-]+@[0-9a-f]{40})$/);
    assert.equal(job.steps.find((s) => s.uses?.startsWith('actions/checkout@'))?.with?.['persist-credentials'], false);
    for (const s of job.steps) if (s.run) assert.doesNotMatch(s.run, /\$\{\{/);
    const runs = job.steps.map((s) => s.run ?? '').join('\n');
    assert.match(runs, /node --test scripts\/release\/phase-switch-bundle-check\.test\.mjs/);
    assert.match(runs, /phase-switch-bundle-check\.mjs --store-profiles$/m);
    assert.equal(job.steps.at(-1).if, "steps.changed.outputs.run == 'true'");
  }
});

test('[BL-2272] the ios-compile proposal checks the JavaScript hermesc compiled, against the env that job builds with', () => {
  const step = added('phase-switch-bundle-ios-compile.patch').join('\n');
  assert.match(step, /Release-iphonesimulator\/main\.jsbundle/);
  assert.match(step, /--profile testflight --set EXPO_PUBLIC_SERVER_FEATURES=off --bundle "\$js"/);
  const ios = readFileSync(join(REPO, '.github/workflows/ios-compile.yml'), 'utf8');
  assert.match(ios, /build\.testflight\.env/, 'ios-compile builds from the testflight profile');
  assert.match(ios, /env\.EXPO_PUBLIC_SERVER_FEATURES = "off";/, 'with server features off');
  assert.match(ios, /log="\$RUNNER_TEMP\/xcodebuild-release\.log"/, 'the build step writes the log the new step dates the bundle by');
});

// BL-2394 (b, c): the ios-compile step has a timeout, and refuses a main.jsbundle older than this build. The step's
// shell runs here with a stand-in for macOS's BSD stat (`-f %B` birth time, `-f %m` mtime, read from side files) and
// for node, so the date check is run, not only read. That BSD stat behaves so on the macOS runner is not verified here.
test('[BL-2394] the ios-compile step has a timeout and fails closed on a main.jsbundle older than this build', () => {
  const [step] = parseYaml(added('phase-switch-bundle-ios-compile.patch').join('\n'));
  assert.equal(step['timeout-minutes'], 15);
  const runStep = (files) => {
    const temp = tmp('ios');
    const bin = join(temp, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'stat'), '#!/bin/sh\n[ "$1" = -f ] || exit 64\ncase "$2" in %B) cat "$3.birth" ;; %m) cat "$3.mtime" ;; *) exit 64 ;; esac\n', { mode: 0o755 });
    writeFileSync(join(bin, 'node'), '#!/bin/sh\necho "check ran: $*"\n', { mode: 0o755 });
    const products = join(temp, 'DerivedData/Build/Products/Release-iphonesimulator');
    mkdirSync(products, { recursive: true });
    const js = join(products, 'main.jsbundle');
    const log = join(temp, 'xcodebuild-release.log');
    if (files.js) {
      writeFileSync(js, '__d(function () {}, 0, []);');
      writeFileSync(`${js}.mtime`, `${files.js}\n`);
    }
    if (files.log !== undefined) {
      writeFileSync(log, 'build log');
      writeFileSync(`${log}.birth`, `${files.log}\n`);
    }
    return spawnSync('bash', ['-c', step.run], { env: { PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: temp }, encoding: 'utf8' });
  };
  const fresh = runStep({ js: 1700000600, log: 1700000000 });
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /check ran: scripts\/release\/phase-switch-bundle-check\.mjs --profile testflight/);
  for (const [files, error] of [
    [{ js: 1690000000, log: 1700000000 }, /was written at 1690000000, before this build started at 1700000000: a restored file/],
    [{ js: 1700000000, log: 1700000000 }, /before this build started/],
    [{ js: 1700000600, log: 0 }, /no birth time for .*xcodebuild-release\.log/],
    [{ js: 1700000600 }, /no xcodebuild log at/],
    [{ log: 1700000000 }, /no JavaScript bundle at/],
  ]) {
    const r = runStep(files);
    assert.equal(r.status, 1, JSON.stringify(files));
    assert.match(r.stdout, error);
    assert.doesNotMatch(r.stdout, /check ran/);
  }
});
