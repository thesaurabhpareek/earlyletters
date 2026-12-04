// The Metro cache check that runs inside each `expo export:embed` the phase switch bundle check makes (BL-2393; the
// header of phase-switch-bundle-check.mjs says why `--reset-cache` cannot be trusted there).
//
// exportEmbed passes Expo's CLI a one-line Metro config through EXPO_OVERRIDE_METRO_CONFIG that calls guardedConfig
// with this export's paths. The CLI loads it where it would load the app's config: in the export process, after
// export:embed has set NODE_ENV=production (and BABEL_ENV) and loaded the app's env files for that mode. So the app's
// config is evaluated in the export process, with the env the export has when it loads its Metro config, not in a
// separate probe, and the config this returns is the one the export runs with. guardedConfig loads the
// config the CLI would have loaded (@expo/metro-config loadUserConfig with the same project root, server root and
// override; `inner` is the caller's own EXPO_OVERRIDE_METRO_CONFIG, if any, so setting one cannot skip this check),
// and accepts it only when:
//   - it has exactly one cache store;
//   - asked for a key it cannot hold, that store reads files only under this export's new <TMPDIR>/metro-cache, and
//     reads at least one (a store with no files there, such as a remote HttpStore, fails);
//   - <TMPDIR>/metro-cache holds no file and no symlink once the config has loaded (so nothing warmed it first).
// It appends one JSON line (the verdict) to `verdict` either way. On a failure it throws, which aborts the export
// before Metro reads a cache; on a pass it returns the config with that one store, so a getter on cacheStores cannot
// hand Metro a different list later. exportEmbed fails closed unless the verdict file holds only passing lines with
// its token.
//
// What it cannot see: a config written to defeat it on purpose (a store that reads the fresh folder for unknown keys
// and another place for real ones, a patched store prototype, a forged verdict line next to a passing one). Those
// need a reviewed change to metro.config.js or a dependency.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { fileURLToPath } = require('node:url');

/** The fs calls a file store reads through, wrapped while the store is asked for one key. */
const READS = [
  ['promises', 'readFile'],
  ['promises', 'open'],
  [null, 'readFile'],
  [null, 'readFileSync'],
  [null, 'open'],
  [null, 'openSync'],
  [null, 'createReadStream'],
];

const pathOf = (p) => {
  if (typeof p === 'string') return p;
  if (Buffer.isBuffer(p)) return p.toString();
  if (p instanceof URL) return fileURLToPath(p);
  return `<${typeof p}>`;
};

/** Every path `store.get` reads while it looks up a random key no build ever wrote. */
async function readsOf(store) {
  const seen = [];
  const restore = [];
  for (const [ns, name] of READS) {
    const host = ns ? fs[ns] : fs;
    const original = host[name];
    host[name] = function (p, ...rest) {
      seen.push(pathOf(p));
      return original.call(this, p, ...rest);
    };
    restore.push(() => {
      host[name] = original;
    });
  }
  try {
    await store.get(randomBytes(32));
  } finally {
    for (const r of restore) r();
  }
  return seen;
}

const inside = (p, root) => {
  const rel = path.relative(root, path.resolve(p));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** Regular files and symlinks under `dir`, by lstat (a symlink is never followed); none when it does not exist. */
function tree(dir) {
  const out = { files: 0, links: [] };
  let st;
  try {
    st = fs.lstatSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return out;
    throw e;
  }
  if (st.isSymbolicLink()) out.links.push(dir);
  else if (st.isDirectory()) {
    for (const name of fs.readdirSync(dir)) {
      const sub = tree(path.join(dir, name));
      out.files += sub.files;
      out.links.push(...sub.links);
    }
  } else out.files += 1;
  return out;
}

const nameOf = (s) => (s && s.constructor && s.constructor.name) || typeof s;
const message = (e) => String((e && e.message) || e).split('\n')[0];

/** The verdict on a resolved config's cacheStores for a cache that must live in `cacheRoot` and start empty. */
async function judge(stores, cacheRoot) {
  const problems = [];
  const names = Array.isArray(stores) ? stores.map(nameOf) : null;
  if (!Array.isArray(stores)) problems.push(`its cacheStores is not a list (${typeof stores})`);
  else if (stores.length !== 1) problems.push(`it has ${stores.length} cache stores (${names.join(', ') || 'none'}), not one`);
  else if (!stores[0] || typeof stores[0].get !== 'function') problems.push('its one cache store has no get method');
  else {
    let reads = null;
    try {
      reads = await readsOf(stores[0]);
    } catch (e) {
      problems.push(`its one cache store threw when asked for a key it does not hold (${message(e)})`);
    }
    if (reads && !reads.length) problems.push(`its one cache store (${names[0]}) read no file for a key it does not hold, so it does not keep its entries in ${cacheRoot}`);
    const outside = (reads ?? []).filter((p) => !inside(p, cacheRoot));
    if (outside.length) problems.push(`its one cache store (${names[0]}) reads outside ${cacheRoot}: ${[...new Set(outside)].slice(0, 3).join(', ')}`);
  }
  const t = tree(cacheRoot);
  if (t.links.length) problems.push(`${t.links[0]} is a symlink`);
  if (t.files) problems.push(`${cacheRoot} already held ${t.files} file(s) when the export loaded its Metro config`);
  return { ok: problems.length === 0, stores: names, problems };
}

/**
 * The Metro config one export runs with. `projectRoot` is the export's cwd; `inner` is the caller's
 * EXPO_OVERRIDE_METRO_CONFIG (undefined for the app's own config); `cacheRoot` is <fresh TMPDIR>/metro-cache;
 * `verdict` is the file the verdict line is appended to; `token` ties the line to this export.
 */
function guardedConfig({ projectRoot, inner, cacheRoot, verdict, token }) {
  return (async () => {
    let record;
    let config;
    let stores;
    try {
      // The packages the export's own CLI uses: @expo/cli as `expo` resolves it from the project.
      const fromProject = createRequire(path.join(projectRoot, 'package.json'));
      const fromCli = createRequire(createRequire(fromProject.resolve('expo/package.json')).resolve('@expo/cli/package.json'));
      const { loadUserConfig } = fromCli('@expo/metro-config');
      const { getMetroServerRoot } = fromCli('@expo/config/paths');
      config = await loadUserConfig({ projectRoot, serverRoot: getMetroServerRoot(projectRoot), overrideConfigPath: inner || undefined });
      // Read once and copied, so a getter cannot show this check one list and Metro another.
      stores = Array.isArray(config.cacheStores) ? [...config.cacheStores] : config.cacheStores;
      record = await judge(stores, cacheRoot);
    } catch (e) {
      record = { ok: false, stores: null, problems: [`it did not load (${message(e)})`] };
    }
    fs.appendFileSync(verdict, `${JSON.stringify({ token, nodeEnv: process.env.NODE_ENV ?? null, ...record })}\n`);
    if (!record.ok) throw new Error(`BL-2393: the Metro config this export loaded fails the fresh cache check: ${record.problems.join('; ')}`);
    return { ...config, cacheStores: Object.freeze([stores[0]]) };
  })();
}

module.exports = { guardedConfig, judge, tree };
