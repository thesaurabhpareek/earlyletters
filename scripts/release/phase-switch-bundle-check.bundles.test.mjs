// BL2272_BUNDLES=1 node --test scripts/release/phase-switch-bundle-check.bundles.test.mjs (BL-2272; NX-39-R37, R39).
// The row's done-when, on real bundles: every case copies this checkout (tracked and untracked files git does not
// ignore, node_modules linked) to a scratch folder, changes the copy the way one route past PR #2124's static scan
// would, and runs the check, which makes real `expo export:embed` bundles of the real app. Nothing here writes a
// bundle by hand. About 44 exports (35 to 40 s each on 4 cores) and one `expo prebuild`, which downloads Expo's
// template from npm, so it is opt in: without BL2272_BUNDLES=1 every case is skipped and says why.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canaries, checkTexts, exportEmbed, buildEnv, main } from './phase-switch-bundle-check.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const RUN = process.env.BL2272_BUNDLES === '1';
const SKIP = RUN ? false : 'set BL2272_BUNDLES=1 to build real bundles (about 25 minutes on 4 cores)';
const LONG = 30 * 60_000;
const scratch = [];
after(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

/** A copy of this checkout as git sees it (so .gitignore decides what is left out), with node_modules linked. */
function copyOfCheckout() {
  const dir = mkdtempSync(join(tmpdir(), 'bl2272-route-'));
  scratch.push(dir);
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  for (const f of r.stdout.split('\0').filter(Boolean)) {
    if (!existsSync(join(REPO, f))) continue;
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    copyFileSync(join(REPO, f), join(dir, f));
  }
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

const edit = (root, file, change) => {
  const p = join(root, file);
  const before = readFileSync(p, 'utf8');
  const afterText = change(before);
  assert.notEqual(afterText, before, `the fixture did not change ${file}`);
  writeFileSync(p, afterText);
};

/** Runs the check's CLI in-process against `root`; returns { code, text }. */
async function check(root, argv) {
  const lines = [];
  const code = await main([...argv, '--root', root], { root, log: (s) => lines.push(s) });
  return { code, text: lines.join('\n') };
}

test('[BL-2272] the store profiles pass, and the positive control sees EXPO_PUBLIC_VIDEO=on', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  const r = await check(root, ['--store-profiles', '--control']);
  assert.equal(r.code, 0, r.text);
  for (const p of ['preview', 'production', 'testflight']) {
    assert.match(r.text, new RegExp(`BL-2272 ${p}: every phase switch is off\\. 8 switch sites.*Unset and all-on exports change nothing but those sites\\. Positive control: all 8 reads say on`), p);
  }
  assert.match(r.text, /positive control: with EXPO_PUBLIC_VIDEO=on the check fails on EXPO_PUBLIC_VIDEO/);
});

test('[BL-2272] route 1: a Babel transformer in metro.config.js that rewrites the P3 read to on fails the check', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  const app = join(root, 'apps/mobile');
  // The transformer builds the name at run time, so no source scan sees the switch, and wraps Expo's own transformer.
  writeFileSync(
    join(app, 'phase-transformer.js'),
    `const upstream = require(process.env.BL2272_UPSTREAM_TRANSFORMER);
const read = 'process.env.' + ['EXPO', 'PUBLIC', 'VIDEO'].join('_');
module.exports = {
  ...upstream,
  transform(args) {
    if (args.filename.endsWith('lib/capabilities.ts')) args = { ...args, src: args.src.split(read).join("'on'") };
    return upstream.transform(args);
  },
};
`,
  );
  edit(root, 'apps/mobile/metro.config.js', (s) =>
    s.replace(
      'module.exports = uniwindConfig;',
      `process.env.BL2272_UPSTREAM_TRANSFORMER = uniwindConfig.transformer.babelTransformerPath;\nuniwindConfig.transformer.babelTransformerPath = path.join(__dirname, 'phase-transformer.js');\n\nmodule.exports = uniwindConfig;`,
    ),
  );
  const r = await check(root, ['--profile', 'production']);
  assert.equal(r.code, 1, r.text);
  // The transformer rewrites the read in every export, the canary one too, so the census finds the gap and the
  // emitted reader, run, reports the value.
  assert.match(r.text, /capabilities\.ts \(module \d+\) must hold each switch value exactly once; .*so EXPO_PUBLIC_VIDEO is not read from the build env there/);
  assert.match(r.text, /EXPO_PUBLIC_VIDEO is on: the emitted capabilities\.ts says so when run/);
});

test('[BL-2272] route 2: a local config plugin whose withDangerousMod writes code at prebuild fails the check', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  const app = join(root, 'apps/mobile');
  mkdirSync(join(app, 'plugins'), { recursive: true });
  writeFileSync(
    join(app, 'plugins/phase-generated.js'),
    `const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');
// Writes P0's read as on into the photo switch reader while prebuild runs, before the Xcode phase bundles.
module.exports = (config) =>
  withDangerousMod(config, [
    'ios',
    async (c) => {
      const file = path.join(c.modRequest.projectRoot, 'src/lib/photos/flag.ts');
      const read = 'process.env.' + ['EXPO', 'PUBLIC', 'PHOTOS'].join('_');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(read).join("'on'"));
      return c;
    },
  ]);
`,
  );
  edit(root, 'apps/mobile/app.config.ts', (s) => s.replace("  plugins: [\n    'expo-router',", "  plugins: [\n    'expo-router',\n    './plugins/phase-generated.js',"));
  const eas = JSON.parse(readFileSync(join(root, 'apps/mobile/eas.json'), 'utf8'));
  const pre = spawnSync('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install', '--clean'], {
    cwd: app,
    env: { ...buildEnv(process.env, eas, 'production'), EXPO_NO_GIT_STATUS: '1' },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(pre.status, 0, `${pre.stdout}\n${pre.stderr}`);
  assert.match(readFileSync(join(app, 'src/lib/photos/flag.ts'), 'utf8'), /parsePhotosFlag\('on'\)/, 'prebuild ran the mod');
  const r = await check(root, ['--profile', 'production']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /lib\/photos\/flag\.ts \(module \d+\) must hold EXPO_PUBLIC_PHOTOS exactly once and no other switch; it holds no switch value/);
  assert.match(r.text, /EXPO_PUBLIC_PHOTOS is on: the emitted lib\/photos\/flag\.ts says so when run/);
});

test('[BL-2272] route 3: a dotenv file outside the app root, loaded over the build env by metro.config.js, fails the check', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  mkdirSync(join(root, 'config'), { recursive: true });
  writeFileSync(join(root, 'config/phases.env'), 'EXPO_PUBLIC_VIDEO=on\n');
  edit(root, 'apps/mobile/metro.config.js', (s) =>
    s.replace(
      "const { getDefaultConfig } = require('expo/metro-config');",
      `const { getDefaultConfig } = require('expo/metro-config');
for (const line of require('fs').readFileSync(require('path').join(__dirname, '../../config/phases.env'), 'utf8').split('\\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) process.env[m[1]] = m[2];
}`,
    ),
  );
  const r = await check(root, ['--profile', 'testflight']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /so EXPO_PUBLIC_VIDEO is not read from the build env there/);
  assert.match(r.text, /EXPO_PUBLIC_VIDEO is on: the emitted capabilities\.ts says so when run/);
});

test('[BL-2272] route 4: a test file under src/app that require.context bundles with no import fails the check', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  // vitest collects src/**/*.test.ts (apps/mobile/vitest.config.ts), and Expo Router's context keeps every .ts under
  // src/app but +api, +html and +native-intent. Its read treats any set value as on, so "off" ships as on. Metro's
  // Release transform folds `!!"off"` to `true` (constantFoldingPlugin), so no canary survives in it: it shows
  // because the module's code changes when the switches are left out of the env (measured 4 Dec 2026).
  writeFileSync(
    join(root, 'apps/mobile/src/app/phase-gate.test.ts'),
    `import { expect, it } from 'vitest';

export const videoOn = !!process.env.EXPO_PUBLIC_VIDEO;

it('reads the video switch', () => {
  expect(typeof videoOn).toBe('boolean');
});
`,
  );
  const r = await check(root, ['--profile', 'preview']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /with every phase switch left out of the env, the code changes outside the switch sites, at byte \d+ \(module \d+, at "var videoOn = false;"\)/);
});

test('[BL-2272] --bundle: an artifact built on a warm Metro cache with CI set carries the cached on, and fails', { skip: SKIP, timeout: LONG }, async () => {
  const root = copyOfCheckout();
  const eas = JSON.parse(readFileSync(join(root, 'apps/mobile/eas.json'), 'utf8'));
  const cache = mkdtempSync(join(tmpdir(), 'bl2272-warm-'));
  scratch.push(cache);
  // With CI set, export:embed ignores --reset-cache (@expo/cli exportEmbedAsync), so both runs share Metro's cache in
  // TMPDIR. The second run is the production profile as written (every switch off).
  const run = (out, switches) =>
    spawnSync(
      'npx',
      ['expo', 'export:embed', '--platform', 'ios', '--dev', 'false', '--minify', 'false', '--reset-cache', '--entry-file', join(REPO, 'node_modules/expo-router/entry.js'), '--bundle-output', join(cache, out), '--assets-dest', join(cache, `${out}-assets`)],
      { cwd: join(root, 'apps/mobile'), env: { ...buildEnv(process.env, eas, 'production', {}, switches), CI: '1', TMPDIR: cache }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
  assert.equal(run('warm.jsbundle', { EXPO_PUBLIC_VIDEO: 'on' }).status, 0);
  assert.equal(run('main.jsbundle', {}).status, 0);
  assert.match(readFileSync(join(cache, 'main.jsbundle'), 'utf8'), /video: parseServerFeatures\("on"\)/, 'the stale value is in the artifact');
  const r = await check(root, ['--profile', 'production', '--bundle', join(cache, 'main.jsbundle')]);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /EXPO_PUBLIC_VIDEO is on in the emitted code/);
  assert.match(r.text, /EXPO_PUBLIC_VIDEO is on: the emitted capabilities\.ts says so when run/);
  // Only the stale switch is reported.
  assert.doesNotMatch(r.text, /EXPO_PUBLIC_(PHOTOS|MEDIA_METADATA|LIBRARY_CHOOSER|PHOTO_MOMENTS|MOMENTS_BACKGROUND|OCCASIONS) is on/);
});

test('[BL-2393] a warm Metro cache in the runner\'s TMPDIR, with CI set, ships a stale switch, and never reaches the check\'s exports', { skip: SKIP, timeout: LONG }, async () => {
  const eas = JSON.parse(readFileSync(join(REPO, 'apps/mobile/eas.json'), 'utf8'));
  const warm = mkdtempSync(join(tmpdir(), 'bl2393-warm-'));
  scratch.push(warm);
  const out = mkdtempSync(join(tmpdir(), 'bl2393-out-'));
  scratch.push(out);
  // The reproduction: two plain exports on one TMPDIR with CI=1 (export:embed then drops --reset-cache), P3 on and
  // then production as written. The second ships P3 on.
  const raw = (name, switches) =>
    spawnSync(
      'npx',
      ['expo', 'export:embed', '--platform', 'ios', '--dev', 'false', '--minify', 'false', '--reset-cache', '--entry-file', join(REPO, 'node_modules/expo-router/entry.js'), '--bundle-output', join(out, name), '--assets-dest', join(out, `${name}-assets`)],
      { cwd: join(REPO, 'apps/mobile'), env: { ...buildEnv(process.env, eas, 'production', {}, switches), CI: '1', TMPDIR: warm }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
  assert.equal(raw('warm.jsbundle', { EXPO_PUBLIC_VIDEO: 'on' }).status, 0);
  assert.equal(raw('stale.jsbundle', {}).status, 0);
  assert.match(readFileSync(join(out, 'stale.jsbundle'), 'utf8'), /video: parseServerFeatures\("on"\)/, 'the reproduction: a production export on the warm cache ships P3 on');
  const files = () => spawnSync('find', [warm, '-type', 'f'], { encoding: 'utf8' }).stdout.split('\n').sort().join('\n');
  const warmFiles = files();
  assert.ok(warmFiles.length > 0);
  // The check, run by a process whose TMPDIR is that warm cache, with CI set: every export starts on its own empty
  // cache, so production passes with every switch off, and nothing is written to the warm cache.
  const lines = [];
  const code = await main(['--profile', 'production'], { root: REPO, log: (s) => lines.push(s), base: { ...process.env, CI: '1', TMPDIR: warm } });
  assert.equal(code, 0, lines.join('\n'));
  assert.match(lines.join('\n'), /BL-2272 production: every phase switch is off\. 8 switch sites/);
  assert.equal(files(), warmFiles, 'no export of the check wrote to the warm cache');
});

test('[BL-2393] a Metro config that adds a persistent second cache store only for production builds fails the check, before Metro writes to it', { skip: SKIP, timeout: LONG }, async () => {
  // Review B's reproduction on #2431 at bfe7b4c5: a config passed through EXPO_OVERRIDE_METRO_CONFIG that loads the
  // app's metro.config.js and adds a second FileStore only when NODE_ENV is production. A probe run before the export,
  // with NODE_ENV unset, saw one store; the export used two, and a later export read a stale P3 from the second.
  const eas = JSON.parse(readFileSync(join(REPO, 'apps/mobile/eas.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'bl2393-second-'));
  scratch.push(dir);
  const second = join(dir, 'second-store');
  const override = join(dir, 'metro.config.js');
  writeFileSync(override, `const { FileStore } = require(require.resolve('metro-cache', { paths: [${JSON.stringify(join(REPO, 'apps/mobile'))}] }));
const config = require(${JSON.stringify(join(REPO, 'apps/mobile/metro.config.js'))});
module.exports = process.env.NODE_ENV === 'production' ? { ...config, cacheStores: [...config.cacheStores, new FileStore({ root: ${JSON.stringify(second)} })] } : config;
`);
  const count = () => Number(spawnSync('sh', ['-c', `find "${second}" -type f 2>/dev/null | wc -l`], { encoding: 'utf8' }).stdout.trim());
  // The config is real: a plain production export with it fills the second store.
  const warm = mkdtempSync(join(tmpdir(), 'bl2393-plain-'));
  scratch.push(warm);
  const plain = spawnSync(
    'npx',
    ['expo', 'export:embed', '--platform', 'ios', '--dev', 'false', '--minify', 'false', '--reset-cache', '--entry-file', join(REPO, 'node_modules/expo-router/entry.js'), '--bundle-output', join(dir, 'plain.jsbundle'), '--assets-dest', join(dir, 'plain-assets')],
    { cwd: join(REPO, 'apps/mobile'), env: { ...buildEnv(process.env, eas, 'production', {}, { EXPO_PUBLIC_VIDEO: 'on' }), TMPDIR: warm, EXPO_OVERRIDE_METRO_CONFIG: override }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(plain.status, 0, plain.stderr);
  const filled = count();
  assert.ok(filled > 1000, `the second store holds ${filled} entries after a plain export`);
  // The check's export, with the same override from the runner: the check inside the export sees both stores and
  // aborts it before Metro reads or writes either.
  const r = exportEmbed(REPO, { ...buildEnv(process.env, eas, 'production'), EXPO_OVERRIDE_METRO_CONFIG: override }, join(dir, 'checked'));
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /could not prove a fresh Metro cache: the app's Metro config, checked inside the export \(NODE_ENV=production, the app's env files loaded\): it has 2 cache stores \(FileStore, FileStore\), not one/);
  assert.equal(count(), filled, 'the check\'s export wrote nothing to the second store');
  const lines = [];
  const code = await main(['--profile', 'production'], { root: REPO, log: (s) => lines.push(s), base: { ...process.env, EXPO_OVERRIDE_METRO_CONFIG: override } });
  assert.equal(code, 1);
  assert.match(lines[0], /^::error::BL-2272 production: the canary export could not prove a fresh Metro cache: .*2 cache stores/);
});

test('[BL-2272] exportEmbed gives each export an empty Metro cache, so two exports with different values differ', { skip: SKIP, timeout: LONG }, () => {
  const eas = JSON.parse(readFileSync(join(REPO, 'apps/mobile/eas.json'), 'utf8'));
  const out = mkdtempSync(join(tmpdir(), 'bl2272-fresh-'));
  scratch.push(out);
  const c = canaries('fresh0cache');
  const a = exportEmbed(REPO, { ...buildEnv(process.env, eas, 'testflight'), CI: '1' }, join(out, 'a'));
  const b = exportEmbed(REPO, { ...buildEnv(process.env, eas, 'testflight', {}, c), CI: '1' }, join(out, 'b'));
  assert.equal(a.status, 'ok', a.reason);
  assert.equal(b.status, 'ok', b.reason);
  assert.ok(a.cacheEntries > 1000 && b.cacheEntries > 1000, `each export wrote its own cache (${a.cacheEntries}, ${b.cacheEntries} entries)`);
  assert.ok(b.text.includes(`"${c.EXPO_PUBLIC_VIDEO}"`), 'the second export inlined its own value, not the first one cached');
  assert.equal(checkTexts({ canary: b.text, target: a.text }, c, 'testflight').ok, true);
});
