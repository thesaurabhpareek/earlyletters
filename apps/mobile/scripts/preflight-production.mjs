#!/usr/bin/env node
/**
 * Preflight for the App Store build, eas.json profile `production` (RT-REL-02, RT-REL-13; SR-B-05). The first store
 * build is the staged release of D-121: on this phone only, English only, servers, backup, the status report and
 * analytics off (packages/content/src/store.en.ts says the same to App Review).
 *
 *   npm run preflight:production -w @scribe/mobile            # the report, exit 1 on any FAIL
 *   npm run preflight:production -w @scribe/mobile -- --json  # the same results as JSON (scripts/release/doctor.ts reads it)
 *
 * Like the TestFlight preflight (preflight-testflight.mjs, whose helpers it shares through preflight-lib.mjs) it
 * reads the repository and evaluates `expo config` the way the profile builds it. It does not build, does not go
 * online and needs no secrets. It cannot see the EAS "production" environment on expo.dev; the UNVERIFIED lines
 * name what to check there by hand.
 *
 * Every check below is a FAIL when it does not hold. On develop two of them may still FAIL by design: the App Store
 * Connect record (submit.production.ios.ascAppId, a founder step), and update-channel (the production profile sets
 * "channel" without expo-updates; REL-06/RS-15 removes it after the 9 Nov go/no-go, D-124 item 1).
 *
 * Exit code: 1 if any FAIL, otherwise 0.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envFileProblems } from './env-file-guard.mjs';
import { G6_CARD_FLAGS } from '../../../scripts/release/store-flags.mjs';
import { activityTypesOutsideAllowlist, createReport, ENTITLEMENT_ALLOWLIST, entitlementKeysOutsideAllowlist, expo, packManifestPublished, parseJsonOut, privacyManifestDeclared, secretKind, signingKeys, updateChannelMessage, updateChannelProblems } from './preflight-lib.mjs';

export const PROFILE = 'production';

/** Build flags that only ever belong to test builds (B-9): the e2e seams and the web preview seams. */
export const SEAM_FLAGS = ['EXPO_PUBLIC_E2E', 'EXPO_PUBLIC_WEB_PREVIEW'];

/** Google sign-in client ids (src/lib/auth/google.ts): neither may reach the v1.0 store build. */
export const GOOGLE_FLAGS = ['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID'];

/**
 * The data types the production privacy manifest declares with servers on, backup and status report off
 * (apps/mobile/src/lib/privacy-manifest.ts COLLECTED_ROWS; the App Privacy worksheet, proposals/privacy-label-servers-on.md
 * section 5). Exactly these (Other Data Types joined on 23 Nov 2026, exec ruling), no more (no Audio Data, Device ID or Purchase History) and no fewer.
 */
export const SERVERS_ON_COLLECTED = [
  'NSPrivacyCollectedDataTypeEmailAddress',
  'NSPrivacyCollectedDataTypeName',
  'NSPrivacyCollectedDataTypeOtherDataTypes',
  'NSPrivacyCollectedDataTypeOtherUserContent',
  'NSPrivacyCollectedDataTypeSensitiveInfo',
  'NSPrivacyCollectedDataTypeUserID',
];

/**
 * The ACCOUNT_DELETION decision for a profile, read from the profile table in docs/release/ENVIRONMENTS.md:
 * 'on', 'off', 'unset' (the cell says "not written"), or null when the table or the cell cannot be read.
 */
export function accountDeletionDecision(environmentsMd, profile = PROFILE) {
  const rows = environmentsMd.split('\n').filter((l) => l.trim().startsWith('|'));
  const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const header = rows.find((r) => /`ACCOUNT_DELETION`/.test(r) && /Profile/.test(r));
  if (!header) return null;
  const col = cells(header).findIndex((c) => c === '`ACCOUNT_DELETION`');
  const row = rows.find((r) => cells(r)[0] === `\`${profile}\``);
  const cell = row ? cells(row)[col] : undefined;
  if (col < 0 || cell === undefined) return null;
  const plain = cell.replace(/\*\*/g, '').trim().toLowerCase();
  if (/^not written/.test(plain)) return 'unset';
  if (/^on\b/.test(plain)) return 'on';
  if (/^off\b/.test(plain)) return 'off';
  return null;
}

const isOn = (v) => String(v ?? '').trim().toLowerCase() === 'on';
/** Entitlement keys only a build that can sign in carries (app.config.ts SIGN_IN_ENTITLEMENTS). */
export const SIGN_IN_ENTITLEMENTS = ['com.apple.developer.applesignin', 'com.apple.developer.associated-domains'];
const GOOGLE_PLUGIN = '@react-native-google-signin/google-signin';

/**
 * Every sign-in capability an evaluated config still carries: `cfg` is the public config, `introspected` the
 * `expo config --type introspect` result, which holds the entitlements and Info.plist that prebuild writes (mods
 * included, so the Sign in with Apple key that expo-apple-authentication adds on its own shows up there).
 */
export function signInCapabilities(cfg, introspected) {
  const ent = Object.keys(introspected?.ios?.entitlements ?? {});
  const schemes = (introspected?.ios?.infoPlist?.CFBundleURLTypes ?? []).flatMap((t) => t?.CFBundleURLSchemes ?? []);
  const plugins = (cfg?.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));
  return [
    ...(cfg?.ios?.usesAppleSignIn ? ['ios.usesAppleSignIn'] : []),
    ...((cfg?.ios?.associatedDomains ?? []).length ? [`ios.associatedDomains (${cfg.ios.associatedDomains.join(', ')})`] : []),
    ...ent.filter((k) => SIGN_IN_ENTITLEMENTS.includes(k)).map((k) => `entitlement ${k}`),
    ...schemes.filter((u) => /^com\.googleusercontent\.apps\./.test(String(u))).map((u) => `Google URL scheme ${u}`),
    ...(plugins.includes(GOOGLE_PLUGIN) ? [`the ${GOOGLE_PLUGIN} plugin`] : []),
  ];
}

const isOff = (v) => String(v ?? '').trim().toLowerCase() === 'off';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every check of the production profile, on inputs read elsewhere, so a test can give it fixtures.
 *
 * - `eas`: apps/mobile/eas.json, parsed
 * - `cfg`: `expo config --type public --json` with the production profile's env, or null when it did not evaluate
 * - `introspected`: `expo config --type introspect --json` with the same env (entitlements and Info.plist after mods), or null
 * - `environmentsMd`: docs/release/ENVIRONMENTS.md
 * - `keysSource`: packages/api/src/keys.ts
 * - `publishedSource`: supabase/functions/config/published.ts
 * - `versionJson`: apps/mobile/version.json, as text
 * - `appConfigSource`: apps/mobile/app.config.ts
 * - `shellEnv`: the environment this runs in (a local build reads it)
 * - `envFiles`: apps/mobile/.env* files, as [{ name, text }]
 * - `mobilePackage`: apps/mobile/package.json, parsed (absent or unreadable counts as no expo-updates)
 *
 * Each result has an `id`: app-env, english-only, spoken-languages, analytics, servers, google-signin, backup, status-report,
 * account-deletion, signing-keys, pack-manifest, privacy-manifest, sign-in, version, project-id, update-channel, asc-app-id,
 * seams, card-flags, secrets (and config when `expo config` failed).
 */
export function productionChecks(input) {
  const { results, pass, fail, unverified, check } = createReport();
  const eas = input.eas ?? {};
  const prof = eas.build?.[PROFILE];
  const env = prof?.env ?? {};
  const cfg = input.cfg;
  const shell = input.shellEnv ?? {};
  if (!prof) fail(`eas.json has no "${PROFILE}" build profile.`, 'profile');
  if (!cfg) fail(`\`expo config --type public\` did not evaluate with the ${PROFILE} profile's env${input.cfgError ? `: ${input.cfgError}` : ''}.`, 'config');

  // Founder, 1 Nov 2026 ("No letter limit in alpha"; src/lib/billing/alpha.ts): every app env but production is an alpha
  // build with no letter limit and no Plus offer. The store build must say production, and the evaluated config agree.
  check(
    env.EXPO_PUBLIC_APP_ENV === 'production' && (!cfg || cfg.extra?.appEnv === 'production'),
    `${PROFILE} profile: EXPO_PUBLIC_APP_ENV=production (the store build, with the free-letter limit and Plus; config extra.appEnv production)`,
    `${PROFILE} profile EXPO_PUBLIC_APP_ENV is ${JSON.stringify(env.EXPO_PUBLIC_APP_ENV)} (config extra.appEnv ${JSON.stringify(cfg?.extra?.appEnv)}); anything but "production" builds an alpha app with no letter limit and no Plus (billing/alpha.ts).`,
    'app-env',
  );

  // D-121 item 1: the first store build transcribes English only.
  check(
    env.EXPO_PUBLIC_ENGLISH_ONLY === 'on',
    `${PROFILE} profile: EXPO_PUBLIC_ENGLISH_ONLY=on (the first store build offers English only, D-121 item 1)`,
    `${PROFILE} profile EXPO_PUBLIC_ENGLISH_ONLY is ${JSON.stringify(env.EXPO_PUBLIC_ENGLISH_ONLY)}; the store build must say "on" (D-121 item 1), or the picker offers languages the listing does not name.`,
    'english-only',
  );

  // D-121 item 1, D-125 item 2: the spoken-language list is written out and names English alone. A language joins it
  // only in the release whose listing names it, after its own gate; that pull request changes this check with it.
  check(
    (env.EXPO_PUBLIC_SPOKEN_LANGUAGES ?? '').trim().toLowerCase() === 'en',
    `${PROFILE} profile: EXPO_PUBLIC_SPOKEN_LANGUAGES=en (the store build hears English only, D-121 item 1)`,
    `${PROFILE} profile EXPO_PUBLIC_SPOKEN_LANGUAGES is ${JSON.stringify(env.EXPO_PUBLIC_SPOKEN_LANGUAGES)}; the store build must say "en" (D-121 item 1, D-125 item 2): unset means every language, and any other language needs its gate and a listing that names it.`,
    'spoken-languages',
  );

  // D-088: no analytics in the first store build, and no PostHog key named in the profile.
  check(
    isOff(env.EXPO_PUBLIC_ANALYTICS) && env.EXPO_PUBLIC_POSTHOG_KEY === undefined,
    `${PROFILE} profile: EXPO_PUBLIC_ANALYTICS=off and no PostHog key`,
    `${PROFILE} profile must set EXPO_PUBLIC_ANALYTICS to "off" and name no EXPO_PUBLIC_POSTHOG_KEY (got ${JSON.stringify(env.EXPO_PUBLIC_ANALYTICS)}${env.EXPO_PUBLIC_POSTHOG_KEY === undefined ? '' : ', and a PostHog key'}).`,
    'analytics',
  );

  // Founder decision, 8 Nov 2026 (build 12): the store build runs with servers on, against the production backend.
  // Supersedes the servers-off check of D-100 and D-121 item 1. Written out, and the evaluated config agrees.
  check(
    isOn(env.EXPO_PUBLIC_SERVER_FEATURES) && (!cfg || cfg.extra?.serverFeatures === true),
    `${PROFILE} profile: EXPO_PUBLIC_SERVER_FEATURES=on (sign-in, sync and co-parent; config extra.serverFeatures true)`,
    `${PROFILE} profile EXPO_PUBLIC_SERVER_FEATURES is ${JSON.stringify(env.EXPO_PUBLIC_SERVER_FEATURES)} (config extra.serverFeatures ${cfg?.extra?.serverFeatures}); build 12 is a servers-on build against the production backend (founder, 8 Nov 2026), and the privacy label says data is collected.`,
    'servers',
  );

  // Google sign-in stays out of v1.0: with no client id the button never shows (src/lib/auth/google.ts,
  // googleSignInAvailable) and the label names no Google collection. Names only; the values are never read here.
  {
    const named = GOOGLE_FLAGS.filter((k) => String(env[k] ?? '').trim() !== '' || String(shell[k] ?? '').trim() !== '');
    check(
      named.length === 0,
      `no Google client id (${GOOGLE_FLAGS.join(', ')}) in the ${PROFILE} profile or this shell (Google sign-in is out of v1.0)`,
      `${named.join(', ')} set for the ${PROFILE} build. Google sign-in is out of v1.0: remove it from eas.json and from the EAS "${prof?.environment ?? PROFILE}" environment, or the Google button shows and the privacy label is wrong.`,
      'google-signin',
    );
  }

  // F19-REQ-025: the build flags are written "off" explicitly.
  for (const [flag, id, extraKey, what] of [
    ['EXPO_PUBLIC_BACKUP', 'backup', 'backup', 'recording backup'],
    ['EXPO_PUBLIC_STATUS_REPORT', 'status-report', 'statusReport', 'the subscription status report'],
  ]) {
    check(
      isOff(env[flag]) && (!cfg || cfg.extra?.[extraKey] === false),
      `${PROFILE} profile: ${flag}=off (${what}; config extra.${extraKey} false)`,
      `${PROFILE} profile ${flag} is ${JSON.stringify(env[flag])} (config extra.${extraKey} ${cfg?.extra?.[extraKey]}); the store build writes "off" explicitly (F19-REQ-025).`,
      id,
    );
  }

  // The Delete account row: the value in eas.json must be the one docs/release/ENVIRONMENTS.md records.
  {
    const decision = accountDeletionDecision(input.environmentsMd ?? '');
    const written = env.EXPO_PUBLIC_ACCOUNT_DELETION;
    const ok = decision === 'unset' ? written === undefined : decision !== null && written === decision;
    check(
      ok,
      `${PROFILE} profile: EXPO_PUBLIC_ACCOUNT_DELETION${written === undefined ? ' not written' : `=${written}`}, as docs/release/ENVIRONMENTS.md records`,
      decision === null
        ? 'docs/release/ENVIRONMENTS.md has no readable ACCOUNT_DELETION decision for the production profile (the profile table, column `ACCOUNT_DELETION`).'
        : `${PROFILE} profile EXPO_PUBLIC_ACCOUNT_DELETION is ${JSON.stringify(written)}, but docs/release/ENVIRONMENTS.md records ${decision === 'unset' ? '"not written"' : JSON.stringify(decision)}. Change one of them so the two agree.`,
      'account-deletion',
    );
  }

  // D-115, F19-REQ-002: words from speech need the signed packs, so the store build needs a primary and a backup key.
  {
    const { keySet, keyIds } = signingKeys(input.keysSource ?? '');
    const repeated = [...new Set(keyIds.filter((k, i) => keyIds.indexOf(k) !== i))];
    check(
      keySet && keyIds.length >= 2 && repeated.length === 0,
      `${keyIds.length} pack signing keys in packages/api/src/keys.ts, each with its own id`,
      !keySet
        ? 'packages/api/src/keys.ts has no trusted signing key: the store build would install no speech model or language pack, so recordings get no words (D-115). Founder step: `node scripts/packs/keygen.mjs`, then `--backup`, and paste both public lines (docs/ops/PACKS_HOSTING.md step 1).'
        : repeated.length
          ? `packages/api/src/keys.ts lists key id ${repeated.join(', ')} more than once; only the first is ever used. Give the backup its own id.`
          : `packages/api/src/keys.ts trusts ${keyIds.length} signing key; the store build needs two, a primary and a cold backup (F19-REQ-002).`,
      'signing-keys',
    );
  }

  // D-115, SR-C-01: keys alone are not enough. Without a published signed manifest the host answers 404, so the
  // store build downloads no English pack and parents get no words.
  check(
    packManifestPublished(input.publishedSource ?? ''),
    'a signed pack manifest is published in supabase/functions/config/published.ts (whether the host serves it is not checked here: `npx tsx scripts/packs/publish.ts verify`)',
    'No signed pack manifest has been published (supabase/functions/config/published.ts is missing, or its PACK_MANIFEST is not a non-empty string): the store build would download no English pack, so recordings get no words (D-115, SR-C-01). Run `npx tsx scripts/packs/publish.ts release --key-file <signing.env> --models upstream`, then `upload`, and commit published.ts (docs/ops/PACKS_HOSTING.md steps 5 to 8).',
    'pack-manifest',
  );

  // App Store privacy manifest (ITMS-91053). With servers on it declares exactly the servers-on set: linked to the
  // person, never for tracking, App Functionality only. Audio Data, Device ID and Purchase History need backup or
  // the status report, both off in this build.
  {
    const pm = cfg?.ios?.privacyManifests;
    const collected = pm?.NSPrivacyCollectedDataTypes ?? [];
    const types = collected.map((c) => c.NSPrivacyCollectedDataType).sort();
    const sameSet = types.length === SERVERS_ON_COLLECTED.length && SERVERS_ON_COLLECTED.every((t, i) => types[i] === t);
    const plain = collected.every((c) => c.NSPrivacyCollectedDataTypeLinked === true && c.NSPrivacyCollectedDataTypeTracking === false && (c.NSPrivacyCollectedDataTypePurposes ?? []).join() === 'NSPrivacyCollectedDataTypePurposeAppFunctionality');
    check(
      Boolean(cfg) && privacyManifestDeclared(pm) && sameSet && plain,
      `privacy manifest declared (tracking false, ${pm?.NSPrivacyAccessedAPITypes?.length ?? 0} required-reason categories, ${types.length} collected data types: the servers-on set, linked, App Functionality only)`,
      !privacyManifestDeclared(pm)
        ? 'No privacy manifest in the production config (ios.privacyManifests), tracking is not false, or it declares no required-reason category.'
        : !sameSet
          ? `The production privacy manifest declares [${types.join(', ')}]; a servers-on build with backup and the status report off declares exactly [${SERVERS_ON_COLLECTED.join(', ')}] (privacy-manifest.ts).`
          : 'A collected data type in the production privacy manifest is not linked, is used for tracking, or has a purpose other than App Functionality.',
      'privacy-manifest',
    );
  }

  // Guideline 2.5.19 (no dormant features; store compliance review for build 12, risk 5): the store build with servers
  // off has no sign-in, so it carries no Sign in with Apple entitlement, no associated domains and no Google URL
  // scheme (app.config.ts signInCapable). With servers ON (the sign-in build) the reverse holds: the Apple entitlement
  // and associated domains must be present, or sign-in would ship without its capabilities. Read from the introspected
  // config, which is what prebuild writes.
  {
    const found = signInCapabilities(cfg, input.introspected);
    const serversOn = cfg?.extra?.serverFeatures === true;
    // Build 12 has no Google sign-in. This reads the built artifact (URL scheme, plugin); a Google client-id check on the
    // profile's env names (#698) is a different input, so the two do not duplicate.
    const google = found.filter((f) => f.startsWith('Google URL scheme') || f.includes('google-signin'));
    const evaluated = Boolean(cfg) && Boolean(input.introspected);
    const hasApple = found.includes('ios.usesAppleSignIn') && found.some((f) => f === `entitlement ${SIGN_IN_ENTITLEMENTS[0]}`);
    const hasDomains = found.some((f) => f.startsWith('ios.associatedDomains')) && found.includes(`entitlement ${SIGN_IN_ENTITLEMENTS[1]}`);
    check(
      evaluated && (serversOn ? hasApple && hasDomains && google.length === 0 : found.length === 0),
      serversOn
        ? 'sign-in capabilities in the servers-on build: Sign in with Apple entitlement and associated domains present (app.config.ts signInCapable)'
        : 'no sign-in capability in the store build: no Sign in with Apple entitlement, no associated domains, no Google URL scheme (guideline 2.5.19; the native modules stay linked, dormant)',
      !evaluated
        ? `\`expo config --type introspect\` did not evaluate with the ${PROFILE} profile's env${input.introspectError ? `: ${input.introspectError}` : ''}, so the entitlements cannot be checked.`
        : serversOn
          ? `The ${PROFILE} profile has server features on but the evaluated config lacks the Sign in with Apple entitlement or the associated domains, or carries a Google URL scheme or plugin, which build 12 does not offer (found: ${found.join('; ') || 'none'}). app.config.ts signInCapable keeps them whenever server features are on.`
          : `The ${PROFILE} config carries ${found.join('; ')}, but this build offers no sign-in (guideline 2.5.19, "no hidden, dormant, or undocumented features"). app.config.ts signInCapable leaves them out of a production build with server features off.`,
      'sign-in',
    );
  }

  // BL-1046 (NSC-02): the store build may carry only the entitlements on ENTITLEMENT_ALLOWLIST and only expo-router's
  // activity type. Read from the introspected config (what prebuild writes). The plist's transport-security block is
  // NOT read here: the introspected plist adds dev-client keys that the Release app strips, so it is checked on the
  // generated Info.plist by preflight-testflight.mjs (forbiddenNativeProblems, id "ats").
  if (!input.introspected) {
    unverified(`Entitlement allowlist not checked: \`expo config --type introspect\` did not evaluate with the ${PROFILE} profile's env (the sign-in check says why).`, 'native-allowlist');
  } else {
    const extraEnt = entitlementKeysOutsideAllowlist(Object.keys(input.introspected?.ios?.entitlements ?? {}));
    const extraAct = activityTypesOutsideAllowlist(input.introspected?.ios?.infoPlist?.NSUserActivityTypes ?? []);
    check(
      extraEnt.length === 0 && extraAct.length === 0,
      `entitlements are only ${ENTITLEMENT_ALLOWLIST.map((k) => k.replace('com.apple.developer.', '')).join(', ')}, and the only user activity is expo-router's (NSC-02)`,
      `The ${PROFILE} config carries ${[...extraEnt.map((k) => `entitlement ${k}`), ...extraAct.map((t) => `user activity ${t}`)].join('; ')}, which is not on the allowlist (ENTITLEMENT_ALLOWLIST in preflight-lib.mjs). A new capability needs security-architect's read first (NSC-02).`,
      'native-allowlist',
    );
  }

  // ADR 0022, D-089: the marketing version comes only from apps/mobile/version.json.
  {
    let version = null;
    try {
      version = JSON.parse(input.versionJson ?? '').version ?? null;
    } catch {
      version = null;
    }
    const literal = /\bversion\s*:\s*['"`]\d/.test(input.appConfigSource ?? '');
    const fromFile = /readFileSync\([^)]*version\.json/.test(input.appConfigSource ?? '');
    check(
      typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) && fromFile && !literal && (!cfg || cfg.version === version),
      `version ${version} from apps/mobile/version.json (ADR 0022)`,
      `The version must come from apps/mobile/version.json only (ADR 0022): version.json says ${JSON.stringify(version)}, the evaluated config says ${JSON.stringify(cfg?.version)}${literal ? ', and app.config.ts writes a version literal' : ''}${fromFile ? '' : ', and app.config.ts does not read version.json'}.`,
      'version',
    );
  }

  // The EAS project link (founder step 3): `eas build` stops without it.
  check(
    UUID.test(String(cfg?.extra?.eas?.projectId ?? '')),
    `EAS project id is in the config (${cfg?.extra?.eas?.projectId})`,
    'No extra.eas.projectId in app.config.ts: every `eas build` stops until the founder sends the project id and a small PR adds it under extra (TESTFLIGHT.md step 3; FT-17, BL-339).',
    'project-id',
  );

  // RS-07, D-091: a build profile that sets an EAS Update channel without expo-updates installed stops a
  // non-interactive `eas build` (alpha build 1; #538). Every profile is checked, not only production: release-ios.yml
  // and testflight.yml both build non-interactively. One FAIL per offending profile, each naming it.
  {
    const { withChannel, profiles } = updateChannelProblems(eas, input.mobilePackage);
    if (profiles.length) for (const name of profiles) fail(updateChannelMessage(name, eas.build[name].channel), 'update-channel');
    else pass(withChannel.length ? `expo-updates is a dependency, so the channel in ${withChannel.map((n) => `"${n}"`).join(', ')} can be configured (D-091)` : 'no eas.json build profile sets an EAS Update channel (D-091, #538)', 'update-channel');
  }

  // The production App Store Connect record, so `eas submit --profile production` needs no prompt.
  {
    const id = eas.submit?.[PROFILE]?.ios?.ascAppId;
    check(
      /^\d+$/.test(String(id ?? '')),
      `${PROFILE} submit profile names the App Store Connect app (ios.ascAppId ${id})`,
      id
        ? `submit.${PROFILE}.ios.ascAppId is ${JSON.stringify(id)}; it is the numeric Apple ID of the production app record (App Store Connect > the app > App Information).`
        : `eas.json submit.${PROFILE} has no ios.ascAppId: create the production app record (bundle id without .preview) and send its numeric Apple ID (App Information). Not a secret; it goes in eas.json.`,
      'asc-app-id',
    );
  }

  // B-9: no test seam reaches a store build, from the profile or from this shell.
  {
    const set = (v) => String(v ?? '').trim() !== '';
    const found = SEAM_FLAGS.flatMap((k) => [...(set(env[k]) ? [`${k} in the eas.json ${PROFILE} profile`] : []), ...(set(shell[k]) ? [`${k} in this shell`] : [])]);
    check(
      found.length === 0,
      `no test seam flag (${SEAM_FLAGS.join(', ')}) in the ${PROFILE} profile or this shell`,
      `${found.join('; ')}. Test seams never go in a build that can be uploaded (B-9): remove it.`,
      'seams',
    );
    unverified(`the EAS "${prof?.environment ?? PROFILE}" environment on expo.dev holds EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY for scribe-prod (a servers-on build with neither signs nobody in), no ${GOOGLE_FLAGS.join(' or ')}, no ${SEAM_FLAGS.join(' or ')} and no secret (this script cannot read it). Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof?.environment ?? PROFILE}\` in apps/mobile.`, 'eas-environment');
  }

  // Gate G6 and BL-2273: the card and phase flags. eas.json is one of three places a store build reads them from. A
  // `--local` build also reads this shell, so a flag set there FAILs. The EAS environment on expo.dev is the third, and
  // this script cannot read it (`eas env:list` needs an Expo sign-in), so it is an UNVERIFIED line naming every flag.
  // EXPO_PUBLIC_ANALYTICS in the profile has its own check (analytics); in this shell it is checked here.
  {
    const profileOn = (v) => v !== undefined && !isOff(v);
    const shellOn = (v) => String(v ?? '').trim() !== '' && !isOff(v);
    const found = G6_CARD_FLAGS.flatMap((k) => [
      ...(k !== 'EXPO_PUBLIC_ANALYTICS' && profileOn(env[k]) ? [`${k}=${JSON.stringify(env[k])} in the eas.json ${PROFILE} profile`] : []),
      ...(shellOn(shell[k]) ? [`${k}=${JSON.stringify(shell[k])} in this shell`] : []),
    ]);
    check(
      found.length === 0,
      `no card or phase flag of gate G6 (${G6_CARD_FLAGS.length} names, scripts/release/store-flags.mjs G6_CARD_FLAGS) on in the ${PROFILE} profile or this shell`,
      `${found.join('; ')}. Every card and phase flag stays off in the store build until gate G6 has its record (BL-958): write it "off" or remove it, and unset it in this shell before a \`--local\` build.`,
      'card-flags',
    );
    unverified(`the EAS "${prof?.environment ?? PROFILE}" environment on expo.dev sets none of ${G6_CARD_FLAGS.join(', ')} to anything but off. eas.json and this shell are all that this script, gate G6 and store-flags.mjs read; a value there turns the card on in the store build. Check the names with \`npx eas-cli@24.10.0 env:list --environment ${prof?.environment ?? PROFILE}\` in apps/mobile (it needs an Expo sign-in).`, 'eas-environment-flags');
  }

  // No Supabase secret or service_role key in any env the build can read: every eas.json profile, this shell, .env* files.
  {
    const leaked = [];
    for (const [name, p] of Object.entries(eas.build ?? {})) {
      for (const [k, v] of Object.entries(p?.env ?? {})) {
        const kind = secretKind(String(v ?? '').trim());
        if (kind) leaked.push(`eas.json ${name} profile ${k} holds a ${kind}`);
        else if (/SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD/i.test(k)) leaked.push(`eas.json ${name} profile names ${k}`);
      }
    }
    for (const [k, v] of Object.entries(shell)) {
      if (!k.startsWith('EXPO_PUBLIC_')) continue;
      const kind = secretKind(String(v ?? '').trim());
      if (kind) leaked.push(`${k} in this shell holds a ${kind}`);
    }
    for (const { name, text } of input.envFiles ?? []) {
      for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/gm)) {
        const kind = secretKind(m[2].trim().replace(/^['"]|['"]$/g, ''));
        if (kind) leaked.push(`apps/mobile/${name} ${m[1]} holds a ${kind}`);
      }
      for (const problem of envFileProblems(name, text)) leaked.push(`apps/mobile/${problem} (only APP_ENV, SERVER_FEATURES=off and ANALYTICS=off belong in a .env file)`);
    }
    check(
      leaked.length === 0,
      'no secret key in any eas.json profile, this shell or an apps/mobile/.env* file',
      `${leaked.join('; ')}. A server key never goes in the app or its build variables: delete it, rotate it in Supabase (Project Settings > API Keys) and use the publishable key instead.`,
      'secrets',
    );
  }

  return results;
}

/** Reads the repository and evaluates the config the way `eas build --profile production` would. */
export function readInputs(mobileDir, shellEnv = process.env) {
  const repo = join(mobileDir, '..', '..');
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
  let eas = null;
  try {
    eas = JSON.parse(read(join(mobileDir, 'eas.json')));
  } catch {
    eas = null;
  }
  const profEnv = eas?.build?.[PROFILE]?.env ?? {};
  // Project values and test seams come from the profile alone here; the seams and secrets checks read the shell.
  const buildEnv = { ...profEnv };
  for (const k of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', ...GOOGLE_FLAGS, 'EXPO_PUBLIC_POSTHOG_KEY', ...SEAM_FLAGS]) {
    if (!(k in profEnv)) buildEnv[k] = '';
  }
  const r = expo(mobileDir, ['config', '--type', 'public', '--json'], mobileDir, buildEnv);
  const cfg = parseJsonOut(r);
  const ri = expo(mobileDir, ['config', '--type', 'introspect', '--json'], mobileDir, buildEnv);
  const introspected = parseJsonOut(ri);
  const tail = (x) => (x.stderr || x.stdout || '').trim().split('\n').slice(-3).join(' | ');
  return {
    eas,
    cfg,
    cfgError: cfg ? undefined : tail(r),
    introspected,
    introspectError: introspected ? undefined : tail(ri),
    environmentsMd: read(join(repo, 'docs/release/ENVIRONMENTS.md')),
    keysSource: read(join(repo, 'packages/api/src/keys.ts')),
    publishedSource: read(join(repo, 'supabase/functions/config/published.ts')),
    versionJson: read(join(mobileDir, 'version.json')),
    appConfigSource: read(join(mobileDir, 'app.config.ts')),
    mobilePackage: (() => {
      try {
        return JSON.parse(read(join(mobileDir, 'package.json')));
      } catch {
        return null;
      }
    })(),
    shellEnv,
    envFiles: readdirSync(mobileDir)
      .filter((f) => f.startsWith('.env'))
      .map((name) => ({ name, text: read(join(mobileDir, name)) })),
  };
}

function main(argv) {
  const mobileDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const results = productionChecks(readInputs(mobileDir));
  const failed = results.filter((r) => r.level === 'FAIL').length;
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ profile: PROFILE, results }, null, 2));
  } else {
    console.log(`Store preflight: profile "${PROFILE}" (the App Store build)\n`);
    for (const lvl of ['PASS', 'UNVERIFIED', 'WARN', 'FAIL']) for (const r of results.filter((x) => x.level === lvl)) console.log(`${lvl.padEnd(10)} ${r.msg}`);
    const count = (l) => results.filter((r) => r.level === l).length;
    console.log(`\n${['FAIL', 'WARN', 'UNVERIFIED', 'PASS'].map((l) => `${count(l)} ${l.toLowerCase()}`).join(', ')}`);
    console.log(failed ? 'Not ready for the store: fix every FAIL above.' : 'No FAIL. Configuration only: it does not prove the build compiles or signs. Read every UNVERIFIED line.');
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
