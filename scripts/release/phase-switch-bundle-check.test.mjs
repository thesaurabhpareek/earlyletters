// node --test scripts/release/phase-switch-bundle-check.test.mjs (BL-2272; NX-39-R37, NX-39-R39).
// Fast tests of the check's logic. The small bundles here copy the shape of a real `expo export:embed --platform ios
// --dev false --minify false` bundle of this app (4 Dec 2026): Metro's own require polyfill from node_modules, its
// module wrapper, and capabilities.ts and flag.ts as Babel emits them. They prove the logic, not the four routes: the
// routes, the store profiles and the positive control run on real exports of the real app in
// phase-switch-bundle-check.bundles.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { align, canaries, census, checkTexts, CHECK_PATHS, isOn, literalValue, loadBundle, main, PHASE_SWITCHES, readerValues } from './phase-switch-bundle-check.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const caps = await import(join(REPO, 'apps/mobile/src/lib/capabilities.ts'));
const flag = await import(join(REPO, 'apps/mobile/src/lib/photos/flag.ts'));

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
const bundle = ({ fill = 'off', values = {}, photosFlagValue, extra = '', frozenRows } = {}) => {
  const v = Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, s.env in values ? values[s.env] : fill]));
  return PRELUDE + capsModule(v, { frozenRows }) + flagModule(photosFlagValue ?? v.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + extra + TAIL;
};
const canaryBundle = (extra = '') => bundle({ values: CANARY, extra: extra });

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

test('[BL-2272] the shaped store bundle passes: eight sites, both readers, all off', () => {
  const r = checkTexts(canaryBundle(), bundle(), CANARY, 'shaped');
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /every phase switch is off\. 8 switch sites, all in capabilities\.ts \(module 10\) and lib\/photos\/flag\.ts \(module 20\)/);
  const unset = checkTexts(canaryBundle(), bundle({ fill: undefined }), CANARY, 'unset');
  assert.equal(unset.ok, true, unset.lines.join('\n'));
});

test('[BL-2272] any one switch on fails, by its literal and by the emitted reader run in a vm', () => {
  for (const s of PHASE_SWITCHES) {
    const r = checkTexts(canaryBundle(), bundle({ values: { [s.env]: ' On ' } }), CANARY, 'one on');
    assert.equal(r.ok, false, s.env);
    const text = r.lines.join('\n');
    assert.match(text, new RegExp(`${s.env} is on in the emitted code`), s.env);
    assert.match(text, new RegExp(`${s.env} is on: the emitted capabilities\\.ts says so when run`), `${s.env}: the needs probe must show the phase's own value`);
  }
  const p0 = checkTexts(canaryBundle(), bundle({ values: { EXPO_PUBLIC_PHOTOS: 'on' } }), CANARY, 'p0');
  assert.match(p0.lines.join('\n'), /EXPO_PUBLIC_PHOTOS is on: the emitted lib\/photos\/flag\.ts says so when run/);
});

test('[BL-2272] a switch value in a third module fails the census, even when every value is off', () => {
  const extra = (v) => mod(50, `  exports.videoOn = !!${lit(v)};`);
  const r = checkTexts(canaryBundle(extra(CANARY.EXPO_PUBLIC_VIDEO)), bundle({ extra: extra('off') }), CANARY, 'third');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /module 50 holds EXPO_PUBLIC_VIDEO but is neither phase switch reader/);
});

test('[BL-2272] a reader that lost its inlined value fails the census (a transformer or plugin replaced the read)', () => {
  const values = { ...CANARY, EXPO_PUBLIC_OCCASIONS: 'on' };
  const c = PRELUDE + capsModule(values) + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const r = checkTexts(c, bundle({ values: { EXPO_PUBLIC_OCCASIONS: 'on' } }), CANARY, 'replaced');
  assert.equal(r.ok, false);
  const text = r.lines.join('\n');
  assert.match(text, /capabilities\.ts \(module 10\) must hold each switch value exactly once; .* so EXPO_PUBLIC_OCCASIONS is read somewhere/);
  assert.match(text, /EXPO_PUBLIC_OCCASIONS is on: the emitted capabilities\.ts says so when run/);
});

test('[BL-2272] a value outside every module, or a missing reader, fails', () => {
  const outside = PRELUDE.replace('process.env.NODE_ENV=', `process.env.EXPO_PUBLIC_VIDEO=${lit(CANARY.EXPO_PUBLIC_VIDEO)};process.env.NODE_ENV=`);
  const c = outside + capsModule(CANARY) + flagModule(CANARY.EXPO_PUBLIC_PHOTOS) + nativeOnly + screen + TAIL;
  const t = PRELUDE.replace('process.env.NODE_ENV=', 'process.env.EXPO_PUBLIC_VIDEO="off";process.env.NODE_ENV=') + bundle().slice(PRELUDE.length);
  assert.match(checkTexts(c, t, CANARY, 'outside').lines.join('\n'), /EXPO_PUBLIC_VIDEO: 1 of its 2 inlined values sit outside any module/);
  const noFlag = PRELUDE + capsModule(CANARY) + nativeOnly + screen + TAIL;
  const r = checkTexts(noFlag, PRELUDE + capsModule(Object.fromEntries(PHASE_SWITCHES.map((s) => [s.env, 'off']))) + nativeOnly + screen + TAIL, CANARY, 'no flag');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /expected one lib\/photos\/flag\.ts module holding EXPO_PUBLIC_PHOTOS, found 0/);
});

test('[BL-2272] code that differs anywhere but a switch site fails, so the census describes the target', () => {
  const r = checkTexts(canaryBundle(), bundle().replace("exports.title = 'Home'", "exports.title = 'Away'"), CANARY, 'drift');
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /is not the canary export with one literal at each switch site; it differs at byte \d+/);
});

test('[BL-2272] frozen rows make the needs probe fail closed instead of reading a needs-masked value', () => {
  const t = bundle({ frozenRows: true });
  const { readers } = census(canaryBundle(), CANARY);
  const r = readerValues(t, readers);
  assert.match(r.problems.join('\n'), /could not read each phase's own value/);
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

test('[BL-2272] --changed-since runs the exports for app, package and check paths, and when git cannot answer', async () => {
  const fake = (files, status = 0) => () => ({ status, stdout: files.join('\n'), stderr: 'bad revision' });
  const decide = async (files, status) => {
    const log = [];
    assert.equal(await main(['--changed-since', 'a1', 'b2'], { root: REPO, log: (s) => log.push(s), run: fake(files, status) }), 0);
    return log.at(-1);
  };
  assert.equal(await decide(['docs/x.md', 'supabase/tests/a.mjs']), 'run=false');
  assert.equal(await decide(['apps/mobile/metro.config.js']), 'run=true');
  assert.equal(await decide(['packages/core/src/x.ts']), 'run=true');
  assert.equal(await decide(['scripts/release/phase-switch-bundle-check.mjs']), 'run=true');
  assert.equal(await decide([], 128), 'run=true');
  assert.ok(CHECK_PATHS.some((re) => re.test('scripts/release/phase-switch-bundle-check.bundles.test.mjs')));
});
