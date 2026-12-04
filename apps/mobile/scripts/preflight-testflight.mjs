#!/usr/bin/env node
/**
 * Preflight for the two alpha TestFlight builds (D-106; docs/release/TESTFLIGHT.md):
 *
 *   alpha build 1, profile `testflight`: server features OFF (no accounts, nothing leaves the phone)
 *   alpha build 2, profile `preview`:    server features ON against the staging Supabase project
 *
 *   npm run preflight:testflight -w @scribe/mobile                     # build 1 (profile testflight)
 *   npm run preflight:alpha -w @scribe/mobile                          # build 2 (profile preview)
 *   npm run preflight:alpha -w @scribe/mobile -- --skip-prebuild       # skip the native-project check (about a minute)
 *
 * Checks everything that can be checked without an Apple or Expo account, the way that eas.json profile
 * will build it. It does not build, does not touch the network and needs no secrets. Project values
 * (the staging URL and anon key) live in EAS environment variables, which this script cannot see; export
 * them in your shell before running it and it checks their shape (never the service key). It ends with
 * the founder steps from docs/release/TESTFLIGHT.md that are still open for this build, by name.
 *
 * Exit code: 1 if any FAIL, otherwise 0. WARN never fails the run: it means "the build will work, but
 * read the consequence first". UNVERIFIED means a check could not run here (it is not a pass).
 *
 * Levels: PASS, WARN, FAIL, UNVERIFIED, then the App Review notes (facts to tell the reviewer, not problems),
 * then the open founder steps.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envFileProblemsAt } from './env-file-guard.mjs';
import { createReport, expo as expoIn, extraPermissions, forbiddenNativeProblems, packManifestPublished, parseJsonOut, plistUsageProblems, privacyManifestDeclared, purposeStringProblem, REQUIRED_PLIST_USAGE, secretKind, signingKeys } from './preflight-lib.mjs';
import { G6_CARD_FLAGS, STORE_FLAGS, storeFlagMessage, storeFlagProblems, storeProfiles } from '../../../scripts/release/store-flags.mjs';

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(MOBILE, '..', '..');
const require = createRequire(join(MOBILE, 'package.json'));
const SKIP_PREBUILD = process.argv.includes('--skip-prebuild');
const profileArg = process.argv.indexOf('--profile');
const PROFILE = profileArg > -1 ? String(process.argv[profileArg + 1] ?? '') : 'testflight';

/**
 * The two alpha builds (D-106). `server` is what the profile must say today; the R-17 flip changes testflight.
 * `google` is whether the build offers Google sign-in: neither does (docs/release/ENVIRONMENTS.md, "Not in the
 * alpha: Apple and email only"), and neither the privacy manifest nor S17's worksheet has Google's rows (4c).
 */
const ALPHA = {
  testflight: { build: 'alpha build 1', server: false, google: false },
  preview: { build: 'alpha build 2', server: true, google: false },
};
if (!Object.hasOwn(ALPHA, PROFILE)) {
  console.error(`--profile must be testflight (alpha build 1) or preview (alpha build 2); got ${JSON.stringify(PROFILE)}.`);
  process.exit(1);
}
const SPEC = ALPHA[PROFILE];

const { results, pass, warn, fail, unverified, check } = createReport();
const notes = [];
/**
 * Founder steps (docs/release/TESTFLIGHT.md, same numbers and names). Each is `open` (seen missing here),
 * `check` (this script cannot see it: confirm it yourself) or `done` (seen done here).
 */
const STEPS = {
  1: 'Step 1. Apple Developer Program enrolment (FT-01)',
  2: 'Step 2. App Store Connect: the .preview App ID, the app record, testers and the API key (FT-07, FT-08)',
  3: 'Step 3. Expo account, the project id and EXPO_TOKEN (FT-17, BL-339)',
  4: 'Step 4. Words from speech: pack signing keys and the R2 bucket early-letters-packs at packs.earlyletters.app (FT-16, D-097)',
  5: 'Step 5. Build 1: preflight, build, submit, testers',
  6: 'Step 6. Supabase staging project and its schema (FT-10)',
  7: 'Step 7. Supabase Auth on staging, with Resend SMTP for sign-in email (FT-12, FT-13)',
  8: 'Step 8. Sign in with Apple: Team ID, key and the Supabase Apple provider (FT-07, FT-12)',
  9: 'Step 9. EAS environment variables for the preview environment',
  10: 'Step 10. Website: the AASA file and /auth/confirm live (Vercel APPLE_TEAM_ID, IOS_BUNDLE_ID)',
  11: 'Step 11. Build 2: preflight --profile preview, build, submit, the family group only',
  12: 'Step 12. Staging function secrets: the purge worker and the Resend key (FT-11)',
};
const founder = new Map();
const step = (n, state, why) => {
  const prev = founder.get(n);
  // open beats check beats done: one missing thing keeps the step open.
  const rank = { done: 0, check: 1, open: 2 };
  if (!prev || rank[state] > rank[prev.state]) founder.set(n, { state, why });
};
const read = (p) => readFileSync(p, 'utf8');

/** Runs the Expo CLI found in this repo's node_modules (preflight-lib.mjs). */
const expo = (args, cwd, env) => expoIn(MOBILE, args, cwd, env);

/** Every `<key>NAME</key>` in a plist, in order (enough for the checks below; not a plist parser). */
const plistKeys = (text) => [...text.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
const plistValue = (text, key) => new RegExp(`<key>${key}</key>\\s*<(true|false)\\s*/>`).exec(text)?.[1] ?? null;

/** Expo's own plist parser, the one its PrivacyInfo mod writes the file with (expo, then @expo/config-plugins). */
function expoPlist() {
  const fromExpo = createRequire(require.resolve('expo/config-plugins'));
  const plist = createRequire(fromExpo.resolve('@expo/config-plugins'))('@expo/plist');
  return plist.default ?? plist;
}

/** A privacy manifest in a fixed order (entries by key, reasons and purposes sorted), so two compare as JSON. */
function canonicalManifest(m) {
  const sorted = (a) => (Array.isArray(a) ? a.map(String).sort() : null);
  const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return {
    tracking: m?.NSPrivacyTracking ?? null,
    domains: sorted(m?.NSPrivacyTrackingDomains ?? []),
    reasons: (m?.NSPrivacyAccessedAPITypes ?? [])
      .map((t) => ({ key: String(t?.NSPrivacyAccessedAPIType), reasons: sorted(t?.NSPrivacyAccessedAPITypeReasons) }))
      .sort(byKey),
    collected: (m?.NSPrivacyCollectedDataTypes ?? [])
      .map((c) => ({
        key: String(c?.NSPrivacyCollectedDataType),
        linked: c?.NSPrivacyCollectedDataTypeLinked ?? null,
        tracking: c?.NSPrivacyCollectedDataTypeTracking ?? null,
        purposes: sorted(c?.NSPrivacyCollectedDataTypePurposes),
      }))
      .sort(byKey),
  };
}

/** Each way the generated manifest differs from the config, as a short phrase; empty when they are the same. */
function manifestDifferences(generated, config) {
  const g = canonicalManifest(generated);
  const c = canonicalManifest(config);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = [];
  if (!same(g.tracking, c.tracking)) out.push(`NSPrivacyTracking is ${g.tracking} (config: ${c.tracking})`);
  if (!same(g.domains, c.domains)) out.push(`NSPrivacyTrackingDomains is ${JSON.stringify(g.domains)} (config: ${JSON.stringify(c.domains)})`);
  for (const [part, label] of [['reasons', 'required-reason category'], ['collected', 'collected type']]) {
    for (const key of [...new Set([...g[part], ...c[part]].map((e) => e.key))].sort()) {
      const fields = (list) => list.filter((e) => e.key === key).map(({ key: _, ...rest }) => rest);
      const [ge, ce] = [fields(g[part]), fields(c[part])];
      const name = key.replace(/^NSPrivacy(AccessedAPICategory|CollectedDataType)/, '');
      if (same(ge, ce)) continue;
      if (!ge.length) out.push(`${label} ${name} is missing`);
      else if (!ce.length) out.push(`${label} ${name} is not in the config`);
      else out.push(`${label} ${name} is ${JSON.stringify(ge)} (config: ${JSON.stringify(ce)})`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 1. eas.json: the profile
const easText = read(join(MOBILE, 'eas.json'));
const eas = JSON.parse(easText);
const prof = eas.build?.[PROFILE];
check(Boolean(prof), `eas.json has a "${PROFILE}" build profile (${SPEC.build})`, `eas.json has no "${PROFILE}" build profile.`);
const profEnv = prof?.env ?? {};
const SERVER_ON = String(profEnv.EXPO_PUBLIC_SERVER_FEATURES ?? '').trim().toLowerCase() === 'on';
if (prof) {
  check(prof.distribution === 'store', `${PROFILE} profile: distribution "store" (the only kind TestFlight accepts)`, `${PROFILE} profile distribution is ${JSON.stringify(prof.distribution)}; it must be "store".`);
  check(profEnv.EXPO_PUBLIC_APP_ENV === 'preview', `${PROFILE} profile: EXPO_PUBLIC_APP_ENV=preview (so the .preview bundle id is used)`, `${PROFILE} profile EXPO_PUBLIC_APP_ENV is ${JSON.stringify(profEnv.EXPO_PUBLIC_APP_ENV)}; it must be "preview" or the permanent production id would be spent.`);
  const sf = profEnv.EXPO_PUBLIC_SERVER_FEATURES;
  if (PROFILE === 'preview') {
    check(sf === 'on', 'preview profile: EXPO_PUBLIC_SERVER_FEATURES=on (alpha build 2: sign-in, sync and co-parent against staging)', `preview profile EXPO_PUBLIC_SERVER_FEATURES is ${JSON.stringify(sf)}; the preview profile is the alpha with servers and must say "on" (D-106).`);
  } else if (sf === 'off') {
    pass('testflight profile: EXPO_PUBLIC_SERVER_FEATURES=off (alpha build 1: no Supabase, sign-in, sync or co-parent)');
  } else if (sf === 'on') {
    warn('testflight profile has EXPO_PUBLIC_SERVER_FEATURES=on: that is the R-17 flip. Build it only after the R-17 security gate has passed (T16) and the founder approved the flip; until then nobody outside the family signs in (D-100).');
  } else {
    fail(`testflight profile EXPO_PUBLIC_SERVER_FEATURES is ${JSON.stringify(sf)}; write "off" (or "on" after the R-17 gate), never leave it to a default.`);
  }
  // D-111 item 4: the alpha transcribes English only, so both alpha builds offer English alone in the picker.
  check(
    profEnv.EXPO_PUBLIC_ENGLISH_ONLY === 'on',
    `${PROFILE} profile: EXPO_PUBLIC_ENGLISH_ONLY=on (the language picker offers English only, D-111 item 4)`,
    `${PROFILE} profile EXPO_PUBLIC_ENGLISH_ONLY is ${JSON.stringify(profEnv.EXPO_PUBLIC_ENGLISH_ONLY)}; both alpha builds must say "on" (D-111 item 4: the alpha transcribes English only), or the picker offers all seven languages.`,
  );
  // D-125 item 2: the spoken-language list says English alone too, so the two switches agree in both alpha builds.
  check(
    (profEnv.EXPO_PUBLIC_SPOKEN_LANGUAGES ?? '').trim().toLowerCase() === 'en',
    `${PROFILE} profile: EXPO_PUBLIC_SPOKEN_LANGUAGES=en (the alpha hears English only, D-111 item 4)`,
    `${PROFILE} profile EXPO_PUBLIC_SPOKEN_LANGUAGES is ${JSON.stringify(profEnv.EXPO_PUBLIC_SPOKEN_LANGUAGES)}; both alpha builds must say "en" (D-111 item 4, D-125 item 2).`,
  );
  for (const [flag, what] of [
    ['EXPO_PUBLIC_BACKUP', 'recording backup (T27, after the restore drill)'],
    ['EXPO_PUBLIC_STATUS_REPORT', 'the subscription status report (when WP-F14-15 ships)'],
  ]) {
    const v = profEnv[flag];
    if (v === 'off') pass(`${PROFILE} profile: ${flag}=off (build flag; ${what})`);
    else if (v === 'on') warn(`${PROFILE} profile: ${flag}=on. This build flag turns on ${what}; it needs that feature merged, its kill switch consumer, and the founder's approval.`);
    else fail(`${PROFILE} profile: ${flag} is ${JSON.stringify(v)}; write "off" explicitly (F19-REQ-025).`);
  }
  // The Delete account row (founder, 30 Oct 2026): hidden in both alpha builds unless EXPO_PUBLIC_ACCOUNT_DELETION is on. It comes
  // from the EAS "preview" environment (TESTFLIGHT.md step 9), so the profile leaves it unwritten; the preflight reports the state
  // and never FAILs on it. It sees eas.json and this shell, not expo.dev, so it says so (UNVERIFIED) where the row could be drawn.
  {
    const written = profEnv.EXPO_PUBLIC_ACCOUNT_DELETION;
    const seen = written ?? process.env.EXPO_PUBLIC_ACCOUNT_DELETION;
    const deletionOn = String(seen ?? '').trim().toLowerCase() === 'on';
    if (written !== undefined) warn(`${PROFILE} profile writes EXPO_PUBLIC_ACCOUNT_DELETION=${JSON.stringify(written)} in eas.json. Leave it out of the alpha profiles: the value belongs in the EAS "preview" environment (TESTFLIGHT.md step 9), so it can change after the freeze without touching eas.json.`);
    if (!deletionOn) pass('Delete account row: hidden (EXPO_PUBLIC_ACCOUNT_DELETION is not on)');
    else if (!SERVER_ON) pass('Delete account row: hidden (this build has server features off, so it has no account to delete; EXPO_PUBLIC_ACCOUNT_DELETION=on changes nothing here)');
    else warn('Delete account row: shown (EXPO_PUBLIC_ACCOUNT_DELETION=on in the profile or this shell). Switch it on only when the purge worker runs on staging (TESTFLIGHT.md step 12) and the sole-parent drill has passed (DEVICE_TEST_PLAN S1-35, S2-13, AL-07.6a).');
    if (SERVER_ON) unverified(`the EAS "${prof.environment ?? PROFILE}" environment on expo.dev may hold EXPO_PUBLIC_ACCOUNT_DELETION (this script cannot read it): with it set to on, build 2 draws the Delete account row; unset or off, it does not. Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof.environment ?? PROFILE}\` in apps/mobile.`);
  }
  check(prof.autoIncrement === true && eas.cli?.appVersionSource === 'remote', 'build number: EAS owns it (appVersionSource remote, autoIncrement true)', 'Build numbers are not auto-incremented by EAS: a second upload would be rejected as a duplicate build number.');
}
{
  const onProfiles = Object.entries(eas.build ?? {}).filter(([, p]) => p.env?.EXPO_PUBLIC_SERVER_FEATURES === 'on').map(([n]) => n);
  // Build 12 (founder, 8 Nov 2026): the production profile is servers on, against scribe-prod, so "never production" is gone. What this
  // script still holds is the pairing the store build's honesty rests on: servers on in production only with the store environment
  // (EXPO_PUBLIC_APP_ENV=production, so the alpha-only co-parent flow stays hidden: lib/family/entry.logic.ts, lib/billing/alpha.ts) and
  // backup, status report and analytics off. The full production list is `npm run preflight:production`. Servers off in production is
  // the kill path and passes. The switch itself is also guarded by test/config.test.ts and packages/content/test/claims-capabilities.test.ts.
  const productionEnv = eas.build?.production?.env ?? {};
  const productionOn = onProfiles.includes('production');
  const stillOff = ['EXPO_PUBLIC_BACKUP', 'EXPO_PUBLIC_STATUS_REPORT', 'EXPO_PUBLIC_ANALYTICS'].filter((k) => String(productionEnv[k] ?? '').trim().toLowerCase() === 'on');
  check(
    !productionOn || (productionEnv.EXPO_PUBLIC_APP_ENV === 'production' && stillOff.length === 0),
    productionOn
      ? `production profile has server features on with EXPO_PUBLIC_APP_ENV=production and backup, status report and analytics off (server features on in: ${onProfiles.join(', ')})`
      : `production profile has server features off (the kill path; server features on in: ${onProfiles.join(', ') || 'none'})`,
    `The production profile has server features on but ${productionEnv.EXPO_PUBLIC_APP_ENV === 'production' ? '' : `EXPO_PUBLIC_APP_ENV is ${JSON.stringify(productionEnv.EXPO_PUBLIC_APP_ENV)} (it must be "production", or the store build would show alpha-only co-parent surfaces); `}${stillOff.length ? `${stillOff.join(', ')} ${stillOff.length > 1 ? 'are' : 'is'} on (they stay off in the store build)` : ''}. Run \`npm run preflight:production\` for the full list.`,
  );
  const unwritten = Object.entries(eas.build ?? {}).filter(([, p]) => !['on', 'off'].includes(p.env?.EXPO_PUBLIC_SERVER_FEATURES)).map(([n]) => n);
  check(unwritten.length === 0, 'every eas.json profile writes EXPO_PUBLIC_SERVER_FEATURES as on or off', `eas.json profile(s) without an explicit on or off: ${unwritten.join(', ')}.`);
}
{
  // B-9 (apps/mobile/e2e/TESTID_REQUESTS.md section 4): the e2e seams belong to the e2e simulator profile only.
  const store = Object.entries(eas.build ?? {}).filter(([, p]) => (p.distribution ?? 'store') === 'store' && p.ios?.simulator !== true).map(([n]) => n);
  const carrying = store.filter((n) => eas.build[n].env?.EXPO_PUBLIC_E2E !== undefined);
  check(carrying.length === 0, `no store profile sets EXPO_PUBLIC_E2E (store profiles: ${store.join(', ')})`, `EXPO_PUBLIC_E2E is set in store profile(s) ${carrying.join(', ')}: e2e seams never go in a build that can be uploaded (B-9). Remove it there; only the e2e simulator profile carries it.`);
  const shell = process.env.EXPO_PUBLIC_E2E;
  check(shell === undefined || shell.trim() === '', 'EXPO_PUBLIC_E2E is not set in this shell', `EXPO_PUBLIC_E2E is set in this shell (${JSON.stringify(shell)}), and a local build reads the shell: unset it before building ${PROFILE} (B-9; apps/mobile/e2e/README.md section 9 sets it only for the simulator build).`);
  unverified(`the EAS "${prof?.environment ?? PROFILE}" environment on expo.dev holds no EXPO_PUBLIC_E2E (this script cannot read it); if it does, app.config.ts refuses the EAS build (B-9). Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof?.environment ?? PROFILE}\` in apps/mobile (it needs the project id, step 3).`);
}
{
  // BL-958 (flag rows of NS-01 and NS-02; gate G6): the photo and Find flags stay off in every store profile, production
  // included, until the table in scripts/release/store-flags.mjs allows a profile. Every alpha build checks all of them.
  const problems = storeFlagProblems(eas);
  const names = STORE_FLAGS.map((f) => f.env).join(', ');
  if (problems.length) for (const p of problems) fail(storeFlagMessage(p));
  else pass(`${names} off in every store profile (${storeProfiles(eas).join(', ')}; BL-958)`);
  // BL-2273: the hosted environment can turn on any card or phase flag of gate G6, not only the table's rows. When a
  // card's Rollout turns one on in preview and testflight (allowedOn), that PR rewords this line for those flags.
  unverified(`the EAS "${prof?.environment ?? PROFILE}" environment on expo.dev holds none of ${G6_CARD_FLAGS.join(', ')} set to anything but off (this script cannot read it; a value there turns the feature on in this build). Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof?.environment ?? PROFILE}\` in apps/mobile (it needs an Expo sign-in).`);
}
check(Boolean(eas.submit?.[PROFILE]), `eas.json has a "${PROFILE}" submit profile`, `eas.json has no "${PROFILE}" submit profile (\`eas submit --profile ${PROFILE}\` needs it).`);
{
  const ascAppId = eas.submit?.[PROFILE]?.ios?.ascAppId;
  if (ascAppId && /^\d+$/.test(String(ascAppId))) pass(`${PROFILE} submit profile names the App Store Connect app (ios.ascAppId ${ascAppId})`);
  else if (ascAppId) fail(`${PROFILE} submit profile ios.ascAppId is ${JSON.stringify(ascAppId)}; it is the numeric Apple ID of the app record (App Store Connect > the app > App Information).`);
  else {
    warn(`${PROFILE} submit profile has no ios.ascAppId. \`eas submit\` from your computer asks for the app interactively; the GitHub workflow (--non-interactive --auto-submit) needs ios.ascAppId, the numeric Apple ID from App Store Connect > the app > App Information, and an App Store Connect API key stored on EAS (unverified: check \`eas submit --help\` and the EAS submit docs). Not a secret: send it after step 2 and it goes in eas.json.`);
    step(2, 'check', `send the .preview app record's Apple ID (App Information) for ios.ascAppId in the "${PROFILE}" submit profile, so the GitHub workflow can submit`);
  }
}
check(!/(KEY|SECRET|TOKEN|PASSWORD|DSN)"\s*:/i.test(easText), 'eas.json holds no secret-looking names', 'eas.json holds a value named like a secret: project keys belong in EAS environment variables, never in this file.');
check(!/supabase\.co|sb_publishable_|sb_secret_|eyJ[A-Za-z0-9_-]{10,}/.test(easText), 'eas.json holds no Supabase URL or key (they come from the EAS environment)', 'eas.json holds a Supabase URL or key. Remove it: the staging URL and anon key are EAS environment variables (TESTFLIGHT.md step 9), never committed.');

// ---------------------------------------------------------------- 2. app config, evaluated as the profile builds it
const buildEnv = { ...profEnv };
for (const k of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'EXPO_PUBLIC_POSTHOG_KEY']) buildEnv[k] = '';
const pub = expo(['config', '--type', 'public', '--json'], MOBILE, buildEnv);
const cfg = parseJsonOut(pub);
if (cfg) pass('`expo config --type public` evaluates');
else fail(`\`expo config --type public\` failed: ${(pub.stderr || pub.stdout || '').trim().split('\n').slice(-3).join(' | ')}`);
// `public` hides ios.config; `prebuild` shows the config as the native project will see it.
const full = parseJsonOut(expo(['config', '--type', 'prebuild', '--json'], MOBILE, buildEnv));
// The permanent production id, to prove the testflight id is exactly that plus ".preview".
const prod = parseJsonOut(expo(['config', '--type', 'public', '--json'], MOBILE, { ...buildEnv, EXPO_PUBLIC_APP_ENV: 'production' }));

let brandScheme = null;
try {
  brandScheme = /scheme[^'"\n]*['"]([a-z][a-z0-9+.-]*)['"]/i.exec(read(join(REPO, 'packages/brand/index.ts')))?.[1] ?? null;
} catch {
  /* reported below */
}
if (cfg) {
  const id = cfg.ios?.bundleIdentifier ?? '';
  check(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+){2,}$/.test(id) && !/example/.test(id), `bundle id ${id}`, `Bundle id "${id}" is not a valid reverse-domain id, or still holds a placeholder (publisher.domain in packages/brand).`);
  check(Boolean(prod?.ios?.bundleIdentifier) && id === `${prod.ios.bundleIdentifier}.preview`, `bundle id is the production id plus ".preview" (${prod?.ios?.bundleIdentifier}), so the permanent id is not spent`, `Bundle id "${id}" is not "<production id>.preview" (production is "${prod?.ios?.bundleIdentifier}").`);
  check(Boolean(brandScheme) && cfg.scheme === brandScheme, `URL scheme "${cfg.scheme}" matches packages/brand`, `URL scheme "${cfg.scheme}" does not match packages/brand ("${brandScheme}").`);
  check(typeof cfg.name === 'string' && cfg.name.length > 1 && cfg.slug === 'scribe', `app name "${cfg.name}", slug "${cfg.slug}"`, `Unexpected app name "${cfg.name}" or slug "${cfg.slug}".`);
  check(
    cfg.extra?.appEnv === 'preview' && cfg.extra?.serverFeatures === SERVER_ON,
    `config extra: appEnv preview, serverFeatures ${SERVER_ON}`,
    `config extra says appEnv=${cfg.extra?.appEnv}, serverFeatures=${cfg.extra?.serverFeatures}; expected preview and ${SERVER_ON}.`,
  );
  check(
    cfg.extra?.backup === (SERVER_ON && profEnv.EXPO_PUBLIC_BACKUP === 'on') && cfg.extra?.statusReport === (SERVER_ON && profEnv.EXPO_PUBLIC_STATUS_REPORT === 'on'),
    `config extra: backup ${cfg.extra?.backup}, statusReport ${cfg.extra?.statusReport} (build flags need the server switch too)`,
    `config extra says backup=${cfg.extra?.backup}, statusReport=${cfg.extra?.statusReport}, which does not follow the profile's switches.`,
  );

  // Permissions (LEGAL-REQ-007): the microphone, notifications (no Info.plist key) and Face ID for the app lock; nothing else.
  const pluginOptions = (name) => (cfg.plugins ?? []).find((p) => Array.isArray(p) && p[0] === name)?.[1] ?? {};
  const audio = pluginOptions('expo-audio');
  const mic = String(audio.microphonePermission ?? '');
  check(purposeStringProblem(mic) === null, `microphone purpose string: "${mic}"`, `Microphone purpose string is missing, default or holds a placeholder (got "${mic}").`);
  check(audio.enableBackgroundRecording === false && audio.enableBackgroundPlayback === false, 'no background audio modes (LEGAL-REQ-011)', 'Background audio is on: it must stay off (LEGAL-REQ-011).');
  // App lock (F1): without this option the plugin writes its own default ("Allow $(PRODUCT_NAME) to use Face ID").
  const faceId = String(pluginOptions('expo-local-authentication').faceIDPermission ?? '');
  check(purposeStringProblem(faceId) === null, `Face ID purpose string (app lock): "${faceId}"`, `Face ID purpose string is missing, the library default or holds a placeholder (got "${faceId}"). It comes from src/lib/permission-copy.ts faceId (LEGAL-REQ-007, F17 Q3).`);
  const asked = JSON.stringify([cfg.ios?.infoPlist ?? {}, cfg.plugins ?? []]);
  const extraPerms = extraPermissions(asked);
  check(extraPerms.length === 0, 'config asks for no permission besides the microphone, notifications and Face ID (app lock)', `Config names other permissions: ${extraPerms.join(', ')}. Every unused permission is a question App Review will ask.`);

  // Privacy manifest declared.
  const pm = cfg.ios?.privacyManifests;
  check(privacyManifestDeclared(pm), `privacy manifest declared (tracking false, ${pm?.NSPrivacyAccessedAPITypes?.length ?? 0} required-reason categories)`, 'No privacy manifest in the config (ios.privacyManifests), or tracking is not false.');
  // Collected data follows the build's switches (BL-349; src/lib/privacy-manifest.ts; S17 worksheet 3.2 and 3.4).
  const collected = (pm?.NSPrivacyCollectedDataTypes ?? []).map((c) => String(c.NSPrivacyCollectedDataType).replace('NSPrivacyCollectedDataType', ''));
  if (SERVER_ON)
    check(collected.length > 0, `privacy manifest declares the data this build keeps on our servers: ${collected.join(', ')} (App Store Connect's App Privacy answers must say the same)`, 'The privacy manifest declares no collected data, but this build signs in and syncs (BL-349; S17 App Privacy worksheet 3.2).');
  else
    check(collected.length === 0, 'privacy manifest declares no collected data (server features off: nothing we keep leaves the phone)', `The privacy manifest declares collected data (${collected.join(', ')}) in a build with server features off.`);
  warn("Apple's processing email after upload is the final check of the required-reason declarations (ITMS-91053; go/no-go B1-10). Read it: expo-sqlite's fstatfs rests on the DiskSpace category (E174.1), and the dynamic frameworks (hermes, React Native's prebuilt core, Expo's precompiled modules) are checked by Apple, not here.");

  // Export compliance.
  if (full) check(full.ios?.config?.usesNonExemptEncryption === false, 'ios.config.usesNonExemptEncryption is false (no export-compliance question at upload)', 'ios.config.usesNonExemptEncryption is not false: App Store Connect will ask the export-compliance question on every upload.');
  else fail('Could not read the prebuild config to check usesNonExemptEncryption.');

  // EAS project link (the founder's Expo account owns the id; it is not a secret).
  if (cfg.extra?.eas?.projectId) {
    pass(`EAS project id is in the config (${cfg.extra.eas.projectId})`);
    step(3, 'done', `extra.eas.projectId is ${cfg.extra.eas.projectId}`);
  } else {
    warn('No extra.eas.projectId in app.config.ts yet: founder step 3, listed as MISSING below. app.config.ts is a dynamic config, so eas-cli cannot write the id into it, and every `eas build`, from GitHub or from your own computer, stops until step 3\'s PR adds it (eas-cli 24.10.0, getProjectIdAsync.js: "the EAS project ID can\'t automatically be added"). The founder sends the id that expo.dev or `eas init` shows; it goes into `extra` in a small PR.');
    step(3, 'open', 'no extra.eas.projectId in app.config.ts: create the project (expo.dev, or `eas init` on your own computer) and send the id; EXPO_TOKEN only for builds from GitHub, as a secret of the GitHub Environment testflight');
  }

  // Version and build number.
  check(/^\d+\.\d+\.\d+$/.test(cfg.version ?? ''), `version ${cfg.version} (source: app.config.ts)`, `Version "${cfg.version}" is not x.y.z.`);
  const pkgVersion = JSON.parse(read(join(MOBILE, 'package.json'))).version;
  if (pkgVersion !== cfg.version) warn(`apps/mobile/package.json says ${pkgVersion} but app.config.ts says ${cfg.version}; the app config is what ships.`);
  check(cfg.ios?.buildNumber === undefined, 'build number: not set in app.config.ts (EAS remote counter is the single source; the first build is 1 unless you set it with `eas build:version:set`)', `ios.buildNumber is set in app.config.ts (${cfg.ios?.buildNumber}); with appVersionSource "remote" this is ignored or conflicts. Remove it.`);

  // Icons.
  checkIcons(cfg);
}

function pngInfo(file) {
  const b = readFileSync(file);
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] };
}
function checkIcons(c) {
  const light = c.ios?.icon?.light ?? c.icon;
  const paths = { icon: c.icon, 'ios light': light, 'ios dark': c.ios?.icon?.dark, 'ios tinted': c.ios?.icon?.tinted };
  for (const [what, rel] of Object.entries(paths)) {
    const file = rel && join(MOBILE, rel);
    if (!file || !existsSync(file)) {
      fail(`App icon (${what}) file "${rel}" does not exist.`);
      continue;
    }
    const info = pngInfo(file);
    if (!info || info.w !== 1024 || info.h !== 1024) fail(`App icon (${what}) ${rel} is not a 1024 x 1024 PNG.`);
    else if (what === 'icon' || what === 'ios light') {
      if (info.colorType === 6 || info.colorType === 4) fail(`App icon (${what}) ${rel} has an alpha channel; App Store Connect rejects icons with transparency.`);
      else pass(`App icon (${what}) ${rel}: 1024 x 1024, opaque`);
    } else pass(`App icon (${what}) ${rel}: 1024 x 1024`);
  }
  const scaffold = ['assets/images/icon.png', 'assets/images/adaptive-icon.png', 'assets/images/splash-icon.png'].filter((p) => existsSync(join(MOBILE, p)));
  if (scaffold.length) warn(`Expo scaffold icon file(s) still in the tree: ${scaffold.join(', ')}. Fine for TestFlight; remove before the store.`);
  else pass('no Expo scaffold icon files left (the icons are the approved brand set from packages/brand)');
  if (!/assets\/brand\//.test(c.icon ?? '')) warn(`app icon ${c.icon} is not from assets/brand: it may be a scaffold or placeholder icon.`);
}

// ---------------------------------------------------------------- 3. brand placeholders
try {
  const brand = read(join(REPO, 'packages/brand/index.ts'));
  check(!/example\.(com|org)/.test(brand), 'packages/brand holds no example.com placeholder', 'packages/brand still holds an example.com placeholder.');
} catch {
  fail('packages/brand/index.ts could not be read.');
}

// ---------------------------------------------------------------- 4. env files: nothing server-ish baked in
{
  const envFiles = readdirSync(MOBILE).filter((f) => f.startsWith('.env'));
  // scripts/env-file-guard.mjs: only values that are harmless if baked into any build; EXPO_PUBLIC_ACCOUNT_DELETION never, in any file.
  const bad = envFiles.flatMap((f) => envFileProblemsAt(MOBILE, f));
  check(bad.length === 0, `apps/mobile/.env* files hold only APP_ENV, SERVER_FEATURES=off and ANALYTICS=off (${envFiles.join(', ') || 'none'})`, `apps/mobile/.env* holds other values (${bad.join(', ')}). They would be baked into the bundle.${bad.some((b) => b.endsWith('EXPO_PUBLIC_ACCOUNT_DELETION')) ? ' EXPO_PUBLIC_ACCOUNT_DELETION is never set in a .env file: the alpha profiles leave it unset so the EAS "preview" environment decides (TESTFLIGHT.md step 9); a drill passes it to Metro in the shell.' : ''}`);
  const supa = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'EXPO_PUBLIC_POSTHOG_KEY'].filter((k) => profEnv[k] !== undefined);
  check(supa.length === 0, `${PROFILE} profile names no Supabase or analytics key in eas.json (project values come from the EAS environment)`, `${PROFILE} profile sets ${supa.join(', ')} in eas.json. Remove them: they belong in EAS environment variables (TESTFLIGHT.md step 9).`);
  check(String(profEnv.EXPO_PUBLIC_ANALYTICS ?? '').trim() === 'off', `${PROFILE} profile sets EXPO_PUBLIC_ANALYTICS=off (no analytics in either alpha build, D-088)`, `${PROFILE} profile must set EXPO_PUBLIC_ANALYTICS to "off".`);
}

// ---------------------------------------------------------------- 4a. no secret key in any EXPO_PUBLIC_ value (every profile)
// Every EXPO_PUBLIC_ value the code names is inlined into the bundle whatever the server switch says, and both alpha
// profiles read the same EAS "preview" environment. So a secret exported here fails build 1 as well as build 2.
// secretKind (preflight-lib.mjs): 'secret key' or 'service_role key' when a value is one of Supabase's server keys.
{
  const leaked = Object.entries(process.env)
    .filter(([k]) => k.startsWith('EXPO_PUBLIC_'))
    .map(([k, v]) => [k, secretKind(String(v ?? '').trim())])
    .filter(([, kind]) => kind)
    .map(([k, kind]) => `${k} holds a ${kind}`);
  check(
    leaked.length === 0,
    'no EXPO_PUBLIC_ variable in this shell holds a Supabase secret or service_role key',
    `${leaked.join('; ')}. A server key must never be in the app or in EAS build variables (both alpha profiles read the EAS "preview" environment): delete it there now, rotate it in Supabase (Project Settings > API Keys), and use the publishable (anon) key instead.`,
  );
  if (leaked.length) step(9, 'open', leaked.join('; '));
}

// ---------------------------------------------------------------- 4b. the staging project values
// Build 2 always; build 1 too when the values are exported here, because it reads the same EAS environment.
if (SERVER_ON || process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
  // EAS cloud builds read these from the EAS "preview" environment, which this script cannot see. If you export
  // the same values in your shell first, their shape is checked here; nothing is sent anywhere.
  const url = String(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = String(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  const howToSee = 'Run `npx eas-cli@24.10.0 env:list --environment preview --include-sensitive` in apps/mobile to see them (it needs the project id, step 3; without --include-sensitive it shows the names only), or export the two values in this shell and run the preflight again.';
  if (!url && !key) {
    unverified(`EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are not in this shell, so they could not be checked. A preview build without them in the EAS "preview" environment has the switch on but no project: the sign-in sheet says sign-in is not available in this build. ${howToSee}`);
    step(9, 'check', 'the staging URL and anon key must be EAS environment variables in "preview"; not visible here');
  } else {
    let ok = true;
    if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)) {
      ok = false;
      fail(`EXPO_PUBLIC_SUPABASE_URL ${url ? `"${url}"` : 'is empty'}: expected the staging Project URL, https://<20-character ref>.supabase.co, with no path.`);
    }
    // The publishable key, or the legacy anon JWT. A secret or service_role key already failed in 4a.
    let role = null;
    if (/^eyJ/.test(key)) {
      try {
        role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8')).role ?? null;
      } catch {
        role = 'unreadable';
      }
    }
    if (secretKind(key)) {
      ok = false;
    } else if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key) && role !== 'anon') {
      ok = false;
      fail(`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY does not look like a publishable key (sb_publishable_...) or the legacy anon key${key ? '' : ' (it is empty)'}.`);
    }
    if (ok) pass(`Supabase values in this shell look right: ${url} and a publishable key (checked for shape only; the EAS "preview" environment must hold the same)`);
    step(9, ok ? 'check' : 'open', ok ? 'the values in this shell look right; confirm the EAS "preview" environment holds the same' : 'the values in this shell are wrong (see FAIL above)');
  }
}
if (SERVER_ON) {
  const otp = String(process.env.EXPO_PUBLIC_EMAIL_OTP_LENGTH ?? '').trim();
  unverified(`Email code length: the app targets ${otp || '8 (EXPO_PUBLIC_EMAIL_OTP_LENGTH unset)'} digits and also accepts 6 (CR-189); read Supabase Auth > Email > "Email OTP length" on staging and record it dated, it should be 6 until the console flip and 8 after.`);
  step(7, 'check', `Auth settings, SMTP and templates on staging; OTP length ${otp || '8'}`);

  // Invite links must carry the token in the fragment (B-NFR-002): https://<site>/j#t=<token>. An app that still
  // writes /i/<token> sends every invite opened outside the app to the website with the token in the path, and the
  // website no longer serves /i (#144). fix/invite-link-fragment moves the app; build 2 waits for it.
  let inviteSource = '';
  try {
    inviteSource = read(join(MOBILE, 'src/lib/family/invite-link.logic.ts'));
  } catch {
    /* reported below */
  }
  check(
    /\$\{INVITE_PATH\}#t=\$\{token\}/.test(inviteSource) && !/INVITE_PATH_PREFIX\s*=\s*'\/i\/'/.test(inviteSource),
    'invite links are /j#t=<token>: the token is in the fragment and never reaches the website (B-NFR-002)',
    'The app still writes invite links as /i/<token>, with the token in the path where the website and its logs see it, and the website no longer serves /i. Merge fix/invite-link-fragment into develop, then develop into this branch, before building with server features on.',
  );
}

// ---------------------------------------------------------------- 4c. Google sign-in: offered by neither alpha build
// A build offers Google once it has the client ids: with EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID app.config.ts adds the
// plugin and its URL scheme, and with EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID as well the sign-in sheet shows the button
// (src/lib/auth/google.ts). The GoogleSignIn pod is autolinked into every build either way, so its own
// PrivacyInfo.xcprivacy (Google's data types, some for Analytics) is in the app even though nothing calls it.
// A build that offers Google needs those types in this app's manifest and in S17's worksheet first; neither has
// them, so a client id in a profile that does not offer Google fails (BL-349 review B on #211, G1).
if (!SPEC.google) {
  const isSet = (v) => String(v ?? '').trim() !== '';
  const found = ['EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID'].flatMap((k) => [
    ...(isSet(profEnv[k]) ? [`${k} in the eas.json ${PROFILE} profile`] : []),
    ...(isSet(process.env[k]) ? [`${k} in this shell (a local build reads it)`] : []),
  ]);
  check(
    found.length === 0,
    `no Google client id in the ${PROFILE} profile or this shell (${SPEC.build} does not offer Google sign-in)`,
    `${found.join('; ')}. ${SPEC.build} does not offer Google sign-in, and the privacy manifest (src/lib/privacy-manifest.ts) and S17's App Privacy worksheet have none of Google's data types. Remove it: Google's types go into the manifest and the worksheet first, and offering Google is the founder's call after S17 signs off.`,
  );
  unverified(`the EAS "${prof?.environment ?? PROFILE}" environment on expo.dev holds no EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID or EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID (this script cannot read it); if it does, the EAS build carries Google sign-in that the privacy manifest does not declare. Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof?.environment ?? PROFILE}\` in apps/mobile (it needs the project id, step 3).`);
}

// ---------------------------------------------------------------- 5. language packs and the speech model host
/** True when the signing key or the published manifest is missing, so recordings would get no words (D-115). */
let packMissing = false;
{
  const fromEas = String(profEnv.EXPO_PUBLIC_DOCS_BASE_URL ?? '').trim();
  const fromShell = String(process.env.EXPO_PUBLIC_DOCS_BASE_URL ?? '').trim();
  const value = fromEas || fromShell;
  // Same rule as docsBaseFor in src/lib/remote/base.logic.ts: an https origin, no path, no trailing slash.
  const valid = /^https:\/\/[^\s/]+$/.test(value.replace(/\/+$/, ''));
  let keySet = false;
  let keysUsable = false;
  /** Why step 4 is still open: the key, the manifest, or both (the founder-step summary names each one). */
  const stepFourMissing = [];
  let keyIds = [];
  try {
    ({ keySet, keyIds } = signingKeys(read(join(REPO, 'packages/api/src/keys.ts'))));
  } catch {
    /* treated as not set */
  }
  const consequence =
    'The build then has NO pack manifest address, so the speech model and every language pack can never download. Recordings are still kept on the phone, but the words are never written down (Review stays on "Writing down what you said", Book cards say words are waiting). Typed letters are unaffected.';
  const runbook = 'Host and keys, step by step: docs/ops/PACKS_HOSTING.md.';
  // D-115: the signed English pack release is a build 1 prerequisite, so a missing key or manifest fails both alpha builds.
  const d115 = 'D-115 (docs/DECISIONS.md) makes the signed English pack release a build 1 prerequisite, and build 2 follows build 1: the app loads its speech model only from the signed pack manifest, so without it this build cannot transcribe.';
  if (value && valid && fromEas) pass(`EXPO_PUBLIC_DOCS_BASE_URL is ${value.replace(/\/+$/, '')} (eas.json ${PROFILE} profile)`);
  else if (value && valid) warn(`EXPO_PUBLIC_DOCS_BASE_URL is set only in this shell (${value}); EAS cloud builds do not read your shell. Put it in the ${PROFILE} profile or an EAS "preview" environment variable. ${consequence} ${runbook}`);
  else if (value) warn(`EXPO_PUBLIC_DOCS_BASE_URL "${value}" is not an https origin without a path, so src/lib/remote/base.logic.ts ignores it. ${consequence} ${runbook}`);
  else warn(`EXPO_PUBLIC_DOCS_BASE_URL is not set in the ${PROFILE} profile. It may be set as a plain-text EAS "preview" environment variable, which this script cannot see: check the Expo dashboard. If it is not set anywhere: ${consequence} ${runbook}`);
  if (!keySet) {
    fail(
      `packages/api/src/keys.ts has no trusted signing key (TRUSTED_SIGNING_KEYS is empty; run \`node scripts/packs/keygen.mjs\`, then \`node scripts/packs/keygen.mjs --backup\`, and paste both public lines). Even with a host set, the app fails closed: it installs no signed pack, so the speech model still cannot download. A speech-to-words test needs BOTH the host and the key in the build. ${d115} ${runbook}`,
    );
    stepFourMissing.push('packages/api/src/keys.ts has no public signing key (run `node scripts/packs/keygen.mjs`, then `node scripts/packs/keygen.mjs --backup`, and paste both public lines)');
  } else {
    // The app and publish.ts take the first key with a given id, so a second key under the same id is never used (F19-REQ-002: two keys).
    const repeated = [...new Set(keyIds.filter((id, i) => keyIds.indexOf(id) !== i))];
    keysUsable = repeated.length === 0;
    if (repeated.length) {
      fail(`packages/api/src/keys.ts lists key id ${repeated.join(', ')} more than once; only the first is ever used, so the other key fails when it is needed. Give the backup its own id: \`node scripts/packs/keygen.mjs --backup\`.`);
      // The summary at the end says FAIL as well, not CHECK, even when a manifest is published.
      stepFourMissing.push(`FAIL above: packages/api/src/keys.ts lists key id ${repeated.join(', ')} more than once (give the backup its own id: \`node scripts/packs/keygen.mjs --backup\`)`);
    } else if (keyIds.length < 2) warn(`packages/api/src/keys.ts trusts ${keyIds.length || 'one'} signing key; F19-REQ-002 asks for two, a primary and a cold backup (\`node scripts/packs/keygen.mjs --backup\`). With one, losing it stops every new document until an app release.`);
    else pass(`${keyIds.length} pack signing keys in packages/api/src/keys.ts, each with its own id`);
  }
  // A host and a key are not enough: the signed manifest must have been published (scripts/packs/publish.ts) and uploaded.
  let manifestPublished = false;
  try {
    manifestPublished = packManifestPublished(read(join(REPO, 'supabase/functions/config/published.ts')));
  } catch {
    /* treated as not published */
  }
  if (!manifestPublished) {
    fail(`No signed pack manifest has been published yet (supabase/functions/config/published.ts PACK_MANIFEST is null). Run \`npx tsx scripts/packs/publish.ts release --key-file ~/.config/early-letters/signing.env --models upstream\`, then load r2.env and run \`upload\` (docs/ops/PACKS_HOSTING.md steps 5 to 7), or the host answers 404 and nothing downloads. ${d115}`);
    stepFourMissing.push('no signed pack manifest published to packs.earlyletters.app yet (R2 bucket, then `npx tsx scripts/packs/publish.ts release --key-file <signing.env> --models upstream` and `upload`, PACKS_HOSTING steps 6 and 7)');
  } else {
    unverified('A signed pack manifest is in the repo. This script does not go online: open <docs base>/functions/v1/config/v1/packs in a browser and check it returns the same JSON before building, or run `npx tsx scripts/packs/publish.ts verify`.');
    if (keySet) step(4, 'check', 'a manifest is in the repo; check the R2 bucket serves it');
  }
  packMissing = !keySet || !manifestPublished;
  if (stepFourMissing.length) step(4, 'open', stepFourMissing.join('; and '));
  // Only when the key check passed: a repeated key id already FAILed above.
  if (keysUsable && manifestPublished) pass('D-115: a trusted signing key and a published pack manifest are in the repo (the signed English pack release is a build 1 prerequisite; whether the host serves it is the UNVERIFIED line)');
}

// ---------------------------------------------------------------- 6. no real family data (CLAUDE.md privacy rule)
{
  const contentDir = join(REPO, 'packages/content');
  let vitest;
  try {
    vitest = require.resolve('vitest/vitest.mjs', { paths: [contentDir, REPO] });
  } catch {
    vitest = null;
  }
  if (!vitest) unverified('Real-family-data guard not run: vitest is not installed (run `npm install`).');
  else {
    const r = spawnSync(process.execPath, [vitest, 'run', 'test/no-real-family-data.test.ts'], { cwd: contentDir, encoding: 'utf8' });
    check(r.status === 0, 'no-real-family-data guard passes (packages/content/test/no-real-family-data.test.ts)', 'The no-real-family-data guard FAILS: real family details are in the tree. Run it and remove them (CLAUDE.md privacy rules).');
  }
}

// ---------------------------------------------------------------- 7. the native iOS project generates (temp copy, repo untouched)
let ios = null;
if (SKIP_PREBUILD) {
  unverified('`expo prebuild --platform ios --no-install` was skipped (--skip-prebuild). It is not proven that the native project generates.');
} else if (cfg) {
  // A sibling of apps/mobile, so ../../packages and the hoisted node_modules resolve as in the real tree.
  const tmp = mkdtempSync(join(MOBILE, '..', '.preflight-prebuild-'));
  try {
    const skip = new Set(['node_modules', 'ios', 'android', '.expo', 'e2e', 'e2e-web', 'web-preview', 'test']);
    cpSync(MOBILE, tmp, { recursive: true, filter: (src) => !skip.has(src.slice(MOBILE.length + 1).split('/')[0]) });
    const r = expo(['prebuild', '--platform', 'ios', '--no-install', '--clean'], tmp, buildEnv);
    const iosDir = join(tmp, 'ios');
    const appDir = existsSync(iosDir) ? readdirSync(iosDir).find((d) => existsSync(join(iosDir, d, 'Info.plist'))) : null;
    if (r.status !== 0 || !appDir) {
      fail(`\`expo prebuild --platform ios --no-install\` failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim().split('\n').slice(-4).join(' | ')}`);
    } else {
      pass('`expo prebuild --platform ios --no-install` generates the native project (in a temp copy; compiling and signing are NOT proven, only EAS can do that)');
      const read2 = (f) => (existsSync(join(iosDir, appDir, f)) ? read(join(iosDir, appDir, f)) : null);
      ios = {
        plist: read2('Info.plist') ?? '',
        entitlements: read2(`${appDir}.entitlements`) ?? '',
        privacy: read2('PrivacyInfo.xcprivacy'),
        podfile: existsSync(join(iosDir, 'Podfile')),
        podProps: existsSync(join(iosDir, 'Podfile.properties.json')) ? read(join(iosDir, 'Podfile.properties.json')) : '',
        pbxproj: readdirSync(iosDir).filter((d) => d.endsWith('.xcodeproj')).map((d) => read(join(iosDir, d, 'project.pbxproj'))).join('\n'),
      };
    }
  } catch (e) {
    fail(`prebuild check could not run: ${e.message}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (ios) {
  let usage = plistKeys(ios.plist).filter((k) => /^NS.*UsageDescription$/.test(k));
  // expo-dev-client writes NSLocalNetworkUsageDescription for the dev launcher and adds a build phase that deletes it
  // from every non-Debug build. Accept it only when that phase is in the generated project.
  if (usage.includes('NSLocalNetworkUsageDescription') && /Strip Local Network Keys for Release/.test(ios.pbxproj)) {
    usage = usage.filter((k) => k !== 'NSLocalNetworkUsageDescription');
    notes.push('The generated Info.plist holds NSLocalNetworkUsageDescription (and a Bonjour entry) from expo-dev-client. A build phase ("Strip Local Network Keys for Release") removes them from the Release app that TestFlight gets; the phase is present, but the stripped result is UNVERIFIED until the first build is inspected. If App Review or a tester ever sees a local-network prompt, remove expo-dev-client from the testflight build.');
  }
  const usageProblems = plistUsageProblems(usage);
  check(
    usageProblems.missing.length === 0 && usageProblems.extra.length === 0,
    `generated Info.plist asks for the microphone and Face ID only (${REQUIRED_PLIST_USAGE.join(', ')}; the dev-client local-network key is stripped from Release)`,
    `Generated Info.plist has usage strings: ${usage.join(', ') || 'none'}. Expected exactly ${REQUIRED_PLIST_USAGE.join(' and ')} (missing: ${usageProblems.missing.join(', ') || 'none'}; extra: ${usageProblems.extra.join(', ') || 'none'}).`,
  );
  // BL-864 (NX-39-R4, R51): no background mode, task identifier, location key, photo-add key, extension target or app group.
  // The photo-library key needs its flag and content string; no store profile turns the flag on (BL-958), so none is allowed here.
  const forbidden = forbiddenNativeProblems({ plist: ios.plist, entitlements: ios.entitlements, pbxproj: ios.pbxproj });
  for (const p of forbidden) fail(`Generated native project: ${p.text}`);
  if (!forbidden.length) pass('generated native project: no background mode, location key, photo-add key, extension target, app group or CoreLocation (BL-864)');
  check(plistValue(ios.plist, 'ITSAppUsesNonExemptEncryption') === 'false', 'generated Info.plist: ITSAppUsesNonExemptEncryption = false', 'Generated Info.plist lacks ITSAppUsesNonExemptEncryption=false.');
  check(ios.privacy !== null && /NSPrivacyTracking<\/key>\s*<false\/>/.test(ios.privacy), 'generated PrivacyInfo.xcprivacy present, tracking false', 'Generated native project has no PrivacyInfo.xcprivacy, or tracking is not false.');
  if (ios.privacy !== null) {
    // Prebuild ran with --no-install, so this is the file Expo's PrivacyInfo mod wrote from the config, before pod
    // install adds the pods' reasons (apple.privacyManifestAggregationEnabled). It must equal ios.privacyManifests
    // as a whole: each required-reason category and its reasons, tracking, and each collected type with its
    // Linked, Tracking and Purposes. The file after pod install is checked only by Apple's processing email.
    let generated = null;
    try {
      generated = expoPlist().parse(ios.privacy);
    } catch {
      generated = null;
    }
    const wanted = cfg?.ios?.privacyManifests;
    const diff = generated ? manifestDifferences(generated, wanted) : ['it does not parse as a plist'];
    const c = canonicalManifest(wanted);
    const reasons = c.reasons.map((t) => `${t.key.replace('NSPrivacyAccessedAPICategory', '')} ${(t.reasons ?? []).join(' ')}`).join(', ');
    check(
      diff.length === 0,
      `generated PrivacyInfo.xcprivacy equals the config: ${c.reasons.length} required-reason categories (${reasons}), ${c.collected.length ? `${c.collected.length} collected types, each with the config's Linked, Tracking and Purposes` : 'no collected types'}`,
      `Generated PrivacyInfo.xcprivacy differs from the config (ios.privacyManifests): ${diff.join('; ')}.`,
    );
  }
  {
    let target = null;
    try {
      target = JSON.parse(ios.podProps || '{}')['ios.deploymentTarget'] ?? null;
    } catch {
      target = null;
    }
    check(target === '17.0', 'generated Podfile.properties.json sets ios.deploymentTarget 17.0 (D-098)', `Generated native project has ios.deploymentTarget ${JSON.stringify(target)}; D-098 needs 17.0 (expo-build-properties in app.config.ts).`);
    let precompiled = null;
    try {
      precompiled = JSON.parse(ios.podProps || '{}')['EXPO_USE_PRECOMPILED_MODULES'] ?? null;
    } catch {
      precompiled = null;
    }
    // BL-349: a dynamic framework that calls a required-reason API needs a manifest in its own bundle (Apple,
    // "Describing use of required reason API"); the app's manifest does not cover it.
    if (precompiled === 'true')
      warn('Expo links some modules as precompiled dynamic frameworks (EXPO_USE_PRECOMPILED_MODULES=true, the SDK 57 default). expo-file-system 57.0.7 ships ExpoFileSystem.framework, which reads file timestamps and free disk space, with no PrivacyInfo.xcprivacy in its bundle, and ios.privacyManifests cannot add one. If the upload email names Frameworks/ExpoFileSystem.framework, rebuild with usePrecompiledModules: false under ios in the expo-build-properties plugin (BL-349 PR).');
  }
  check(new RegExp(`<string>${cfg?.scheme ?? 'scribe'}</string>`).test(ios.plist), `generated Info.plist registers the "${cfg?.scheme}" URL scheme`, `Generated Info.plist does not register the "${cfg?.scheme}" URL scheme.`);
  const ent = plistKeys(ios.entitlements);
  check(ent.includes('com.apple.developer.default-data-protection'), 'generated entitlements: data protection (complete until first unlock)', 'Generated entitlements lack the data-protection class.');
  check(!ent.includes('aps-environment'), 'generated entitlements: no aps-environment (reminders are local notifications; nothing registers for remote push)', 'Generated entitlements carry aps-environment, a push capability the app does not use: app.config.ts removes the key expo-notifications adds (docs/ops/RELEASE.md section 4).');
  if (ent.includes('com.apple.developer.applesignin')) {
    notes.push(
      SERVER_ON
        ? 'The build carries the Sign in with Apple entitlement (com.apple.developer.applesignin) and offers Sign in with Apple and email sign-in against the staging project. The Supabase Apple provider must list the .preview bundle id as a client id (TESTFLIGHT.md step 8).'
        : 'The build carries the Sign in with Apple entitlement (com.apple.developer.applesignin) and the expo-apple-authentication module, but this build offers no sign-in screen (SERVER_FEATURES=off). If App Review asks: "Sign in is not offered in this build; the code and entitlement are dormant."',
    );
  }
  if (ent.includes('com.apple.developer.associated-domains')) {
    const d = (cfg?.ios?.associatedDomains ?? []).join(', ');
    notes.push(
      SERVER_ON
        ? `The build carries the Associated Domains entitlement (${d}). Email sign-in links and invite links open the app only once the website serves the association file with this build's id (TESTFLIGHT.md step 10); until then they open the website and the person types the code instead.`
        : `The build carries the Associated Domains entitlement (${d}) for universal links (invites, email sign-in). Nothing in this build acts on those links (invite and sign-in are off, and links are an allowlist that never starts recording). EAS will register the capability on the .preview App ID.`,
    );
  }
}
if (cfg) {
  // Config-level notes, independent of whether prebuild ran.
  const dormant = SERVER_ON ? 'used in this build (sign-in against staging)' : 'dormant in this build, no sign-in screen is offered';
  if (cfg.ios?.usesAppleSignIn && !notes.some((n) => /Sign in with Apple/.test(n))) notes.push(`Config sets ios.usesAppleSignIn (Sign in with Apple entitlement) and the expo-apple-authentication plugin; ${dormant}.`);
  if (cfg.ios?.associatedDomains?.length && !notes.some((n) => /Associated Domains/.test(n))) notes.push(`Config sets ios.associatedDomains (${cfg.ios.associatedDomains.join(', ')}); ${SERVER_ON ? 'needs the website association file (step 10)' : 'dormant in this build'}.`);
  const google = (cfg.plugins ?? []).some((p) => (Array.isArray(p) ? p[0] : p) === '@react-native-google-signin/google-signin');
  if (!google) notes.push('Google sign-in is not offered in this build (no Google client id in the profile or this shell). The GoogleSignIn pod is still autolinked, so its own privacy manifest, with Google\'s data types, is inside the app although nothing calls it. If App Review asks: "Google sign-in is not offered in this build." Apple and email are enough for the alpha.');
  if (SERVER_ON) {
    notes.push('Server features are ON: sign-in (Apple, email link and code), sync and co-parent sharing talk to the staging Supabase project named by the EAS "preview" environment. Recording backup and the status report stay off (build flags). Analytics is off (EXPO_PUBLIC_ANALYTICS=off): no consent sheet, no PostHog client. Kill path: rebuild with EXPO_PUBLIC_SERVER_FEATURES=off and expire this build in App Store Connect (TESTFLIGHT.md "If something goes wrong").');
    notes.push('Not for anyone outside the family until the R-17 security gate passes (D-100): put this build in the family internal group only, with automatic distribution off for every other group.');
  } else {
    notes.push('Server-side code is dormant behind EXPO_PUBLIC_SERVER_FEATURES=off: no Supabase client is constructed, no network call is made for sign-in or sync, and co-parent entry points show "coming soon". Analytics is switched off (EXPO_PUBLIC_ANALYTICS=off): no consent sheet, no usage switch, no PostHog client, and no PostHog key is in the build.');
    if (prof?.environment === 'preview')
      notes.push('This profile reads the same EAS "preview" environment as build 2, so the staging URL and publishable key are inlined in this bundle too. Both are public by design and unused here: with the switch off no client is constructed. A secret key in that environment would ship in this build as well (the 4a check above).');
  }
  notes.push('Plus is a StoreKit 2 in-app purchase (product ids plus.annual and plus.monthly) created under the production App Store Connect record only: product ids are unique across the account (observed 1 Nov 2026), so a .preview build cannot load Plus; Plus in the sandbox needs a TestFlight build of the production profile (after the 9 Nov go/no-go, D-124); until then use the Xcode StoreKit configuration file. Review notes for guideline 3.1.2(a) belong to the production submission, not TestFlight internal testing (unverified).');
}

// ---------------------------------------------------------------- founder steps this script cannot see
// Apple, App Store Connect, Supabase dashboards and the live website are outside the repo, and the script
// never goes online, so these stay "check" until the founder ticks them in docs/FOUNDER_TASKS.md.
step(1, 'check', 'Apple Developer Program membership Active (developer.apple.com > Account)');
step(2, 'check', 'App Store Connect record for the .preview bundle id, the testers, and the API key stored in EAS for builds from GitHub Actions');
if (!founder.has(3)) step(3, 'check', 'project id not checked (the app config did not evaluate)');
if (!founder.has(4)) step(4, 'check', 'words from speech need the key, the bucket and a published manifest');
step(5, 'check', PROFILE === 'testflight' ? 'this run is the preflight for build 1; the build itself runs in GitHub Actions or on your own computer, with iOS credentials in EAS' : 'making build 1 first is optional; the signed pack (step 4) is not, D-115');
if (SERVER_ON) {
  // D-041: the schema reaches staging only through .github/workflows/deploy-db.yml. Build 2 runs develop's app
  // against staging, so staging needs develop's migrations, which only a manual run from develop can deliver.
  let deployDb = '';
  try {
    deployDb = read(join(REPO, '.github/workflows/deploy-db.yml'));
  } catch {
    // Missing workflow: reported as open below.
  }
  if (/workflow_dispatch/.test(deployDb) && /develop/.test(deployDb)) {
    step(6, 'check', 'scribe-staging exists and has every migration on develop: run Deploy database on develop and approve the staging deployment, then record the files it lists (TESTFLIGHT.md step 6, DEPLOY.md)');
  } else {
    step(6, 'open', '.github/workflows/deploy-db.yml cannot deploy develop to staging yet (push to main only); the S20 change "staging from develop" must merge first, or staging has none of develop\'s migrations');
  }
  step(8, 'check', 'Supabase Apple provider client ids include the .preview bundle id');
  step(10, 'check', 'curl -sI https://<website>/.well-known/apple-app-site-association answers 200 application/json with no redirect');
  step(11, 'check', 'this run is the preflight for build 2');
  step(12, 'check', 'before EXPO_PUBLIC_ACCOUNT_DELETION is set to on in the EAS "preview" environment (until then build 2 hides Delete account): RESEND_API_KEY and the purge worker on staging');
}
const needed = SERVER_ON ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5];

// ---------------------------------------------------------------- report
const order = ['FAIL', 'WARN', 'UNVERIFIED', 'PASS'];
const count = (l) => results.filter((r) => r.level === l).length;
console.log(`TestFlight preflight: ${SPEC.build}, profile "${PROFILE}", server features ${SERVER_ON ? 'ON (staging)' : 'OFF (on this phone only)'}\n`);
for (const lvl of ['PASS', 'UNVERIFIED', 'WARN', 'FAIL']) {
  for (const r of results.filter((x) => x.level === lvl)) console.log(`${lvl.padEnd(10)} ${r.msg}`);
}
if (notes.length) {
  console.log('\nApp Review notes (facts, not problems):');
  for (const n of notes) console.log(`  - ${n}`);
}
const open = needed.filter((n) => founder.get(n)?.state === 'open');
const toCheck = needed.filter((n) => founder.get(n)?.state === 'check');
console.log(`\nFounder steps for ${SPEC.build} (docs/release/TESTFLIGHT.md):`);
for (const n of open) console.log(`  MISSING   ${STEPS[n]}: ${founder.get(n).why}`);
for (const n of toCheck) console.log(`  CHECK     ${STEPS[n]}: ${founder.get(n).why}`);
for (const n of needed.filter((x) => founder.get(x)?.state === 'done')) console.log(`  DONE      ${STEPS[n]}: ${founder.get(n).why}`);
if (PROFILE === 'testflight') console.log('  (Steps 6 to 12 are for alpha build 2: run `npm run preflight:alpha -w @scribe/mobile`.)');
if (open.includes(4) && packMissing) console.log('  Step 4 is required for both alpha builds (D-115): without it the build works for typing, the Book and reading, but recordings get no words.');
else if (open.includes(4)) console.log('  Step 4 is open: fix the FAIL above. The key and the manifest are in, and the app uses the first key under a repeated id: recordings get their words only if the manifest was signed with that key, and the other key is unusable (F19-REQ-002).');

console.log(`\n${order.map((l) => `${count(l)} ${l.toLowerCase()}`).join(', ')}, ${open.length} founder step(s) missing, ${toCheck.length} to check by hand`);
console.log(
  count('FAIL')
    ? 'Do not build yet: fix every FAIL above.'
    : 'No FAIL. This checks configuration only: it does not prove the build compiles or signs, and it never touches Apple or Expo. Read every WARN and UNVERIFIED before you build.',
);
process.exit(count('FAIL') ? 1 : 0);
