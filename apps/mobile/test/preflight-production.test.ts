/// <reference types="node" />
/**
 * The store-profile preflight (scripts/preflight-production.mjs; RT-REL-02, RT-REL-13, SR-B-05) and its row in the
 * release doctor. A clean fixture passes; each fixture below breaks one check and only that check FAILs. Keys and
 * ids are fictional (Asha).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountDeletionDecision, GOOGLE_FLAGS, productionChecks, readInputs, SEAM_FLAGS, SERVERS_ON_COLLECTED } from '../scripts/preflight-production.mjs';
import { productionFindings, repoFindings } from '../../../scripts/release/doctor';
import { G6_CARD_FLAGS } from '../../../scripts/release/store-flags.mjs';

const APP = join(__dirname, '..');
const REPO = join(APP, '..', '..');

type Input = Parameters<typeof productionChecks>[0];
type Result = { level: string; msg: string; id?: string };

const ENVIRONMENTS = [
  '| Profile | Use | `SERVER_FEATURES` | `ACCOUNT_DELETION` |',
  '|---|---|---|---|',
  '| `preview` | alpha build 2 | **on** | **not written**: from the EAS `preview` environment |',
  '| `production` | the App Store app | **on** | on (hide-until-proven is for the alpha only) |',
].join('\n');

const key = (id: string) => `  { keyId: '${id}', publicKey: 'QXNoYSBmaWN0aW9uYWwga2V5LCBub3QgYSByZWFsIGtleQ==', kinds: ['pack-manifest'] },\n`;
const KEYS = `export const TRUSTED_SIGNING_KEYS = [\n  // { keyId: 'example', publicKey: 'x' },\n${key('asha-2026-10')}${key('asha-2026-10-backup')}];\n`;

const PROFILE_ENV = {
  EXPO_PUBLIC_DOCS_BASE_URL: 'https://packs.earlyletters.app',
  EXPO_PUBLIC_APP_ENV: 'production',
  EXPO_PUBLIC_SERVER_FEATURES: 'on',
  EXPO_PUBLIC_BACKUP: 'off',
  EXPO_PUBLIC_STATUS_REPORT: 'off',
  EXPO_PUBLIC_ANALYTICS: 'off',
  EXPO_PUBLIC_ACCOUNT_DELETION: 'on',
  EXPO_PUBLIC_ENGLISH_ONLY: 'on',
  EXPO_PUBLIC_SPOKEN_LANGUAGES: 'en',
};

/** One collected data type as privacy-manifest.ts emits it: linked, never for tracking, App Functionality only. */
const collected = (type: string) => ({
  NSPrivacyCollectedDataType: type,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
});

/** A store-ready repository, as productionChecks reads it. */
function good(): Input {
  return {
    eas: {
      build: { production: { autoIncrement: true, environment: 'production', env: { ...PROFILE_ENV } } },
      submit: { production: { ios: { ascAppId: '6800000001' } } },
    },
    cfg: {
      version: '1.0.0',
      extra: { appEnv: 'production', serverFeatures: true, backup: false, statusReport: false, accountDeletion: false, eas: { projectId: '123e4567-e89b-12d3-a456-426614174000' } },
      ios: { usesAppleSignIn: true, associatedDomains: ['applinks:example.com'], privacyManifests: { NSPrivacyTracking: false, NSPrivacyTrackingDomains: [], NSPrivacyAccessedAPITypes: [{ NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] }], NSPrivacyCollectedDataTypes: SERVERS_ON_COLLECTED.map(collected) } },
    },
    introspected: {
      ios: {
        entitlements: { 'com.apple.developer.default-data-protection': 'NSFileProtectionCompleteUntilFirstUserAuthentication', 'com.apple.developer.applesignin': ['Default'], 'com.apple.developer.associated-domains': ['applinks:example.com'] },
        infoPlist: { CFBundleURLTypes: [{ CFBundleURLSchemes: ['scribe', 'com.example.scribe'] }, { CFBundleURLSchemes: ['exp+scribe'] }] },
      },
    },
    environmentsMd: ENVIRONMENTS,
    keysSource: KEYS,
    publishedSource: "export const REMOTE_CONFIG: string | null = null;\nexport const PACK_MANIFEST: string | null = '{\"fictional\":\"Asha\"}';\n",
    versionJson: '{ "version": "1.0.0" }\n',
    appConfigSource: "const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));\nexport default () => ({ version: readVersion() });\n",
    shellEnv: { PATH: '/usr/bin' },
    envFiles: [{ name: '.env.development', text: 'EXPO_PUBLIC_APP_ENV=development\nEXPO_PUBLIC_SERVER_FEATURES=off\n' }],
  };
}

/** The production profile with an EAS Update channel, and an apps/mobile/package.json with or without expo-updates. */
const withChannel = (updates: boolean, profile = 'production'): Input => {
  const i = good();
  const build = (i.eas as { build: Record<string, Record<string, unknown>> }).build;
  build[profile] = { ...(build[profile] ?? {}), channel: 'production' };
  return { ...i, mobilePackage: { name: '@scribe/mobile', dependencies: { expo: '~57.0.0', ...(updates ? { 'expo-updates': '~57.0.0' } : {}) } } };
};

const fails = (input: Input) => (productionChecks(input) as Result[]).filter((r) => r.level === 'FAIL').map((r) => r.id);
const withEnv = (patch: Record<string, string | undefined>): Input => {
  const i = good();
  const env: Record<string, string | undefined> = { ...PROFILE_ENV, ...patch };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  (i.eas as { build: { production: { env: unknown } } }).build.production.env = env;
  return i;
};
const withCfg = (mutate: (cfg: Record<string, any>) => void): Input => {
  const i = good();
  mutate(i.cfg as Record<string, any>);
  return i;
};
const withIntrospected = (mutate: (cfg: Record<string, any>) => void): Input => {
  const i = good();
  mutate(i.introspected as Record<string, any>);
  return i;
};

describe('the store preflight on a store-ready fixture', () => {
  it('fails nothing, and gives every check an id', () => {
    const results = productionChecks(good()) as Result[];
    expect(results.filter((r) => r.level === 'FAIL')).toEqual([]);
    const ids = results.filter((r) => r.level === 'PASS').map((r) => r.id);
    expect(ids).toEqual([
      'app-env',
      'english-only',
      'spoken-languages',
      'analytics',
      'servers',
      'google-signin',
      'backup',
      'status-report',
      'account-deletion',
      'signing-keys',
      'pack-manifest',
      'privacy-manifest',
      'sign-in',
      'native-allowlist',
      'version',
      'project-id',
      'update-channel',
      'asc-app-id',
      'seams',
      'card-flags',
      'secrets',
    ]);
  });
});

describe('the sign-in check follows the servers switch (a servers-on production profile must not contradict it)', () => {
  const on = (): Input => {
    const i = good();
    i.cfg.extra.serverFeatures = true;
    i.cfg.ios.usesAppleSignIn = true;
    i.cfg.ios.associatedDomains = ['applinks:example.com'];
    i.introspected.ios.entitlements['com.apple.developer.applesignin'] = ['Default'];
    i.introspected.ios.entitlements['com.apple.developer.associated-domains'] = ['applinks:example.com'];
    return i;
  };
  it('servers on with the capabilities present: sign-in PASSes', () => {
    const r = (productionChecks(on()) as Result[]).find((x) => x.id === 'sign-in');
    expect(r?.level).toBe('PASS');
  });
  it('servers on with a Google URL scheme in Info.plist: sign-in FAILs (build 12 has no Google sign-in)', () => {
    const i = on();
    i.introspected.ios.infoPlist.CFBundleURLTypes.push({ CFBundleURLSchemes: ['com.googleusercontent.apps.000000000000-asha'] });
    expect((productionChecks(i) as Result[]).find((x) => x.id === 'sign-in')?.level).toBe('FAIL');
  });
  it('servers on with the Google Sign-In plugin in the config: sign-in FAILs', () => {
    const i = on();
    i.cfg.plugins = ['expo-router', ['@react-native-google-signin/google-signin', { iosUrlScheme: 'com.googleusercontent.apps.000000000000-asha' }]];
    expect((productionChecks(i) as Result[]).find((x) => x.id === 'sign-in')?.level).toBe('FAIL');
  });
  it('servers off but the sign-in capabilities present: sign-in FAILs (the capabilities follow the servers switch)', () => {
    const i = on();
    i.cfg.extra.serverFeatures = false;
    expect((productionChecks(i) as Result[]).find((x) => x.id === 'sign-in')?.level).toBe('FAIL');
  });
  it('servers on without the Apple entitlement or associated domains: sign-in FAILs', () => {
    const i = good();
    delete i.introspected.ios.entitlements['com.apple.developer.applesignin'];
    const r = (productionChecks(i) as Result[]).find((x) => x.id === 'sign-in');
    expect(r?.level).toBe('FAIL');
  });
});

describe('one failing fixture per check: only that check FAILs', () => {
  const cases: [string, string, Input][] = [
    ['app-env', 'EXPO_PUBLIC_APP_ENV=preview (an alpha build: no letter limit, no Plus)', withEnv({ EXPO_PUBLIC_APP_ENV: 'preview' })],
    ['app-env', 'EXPO_PUBLIC_APP_ENV unwritten (resolves to development, an alpha build)', withEnv({ EXPO_PUBLIC_APP_ENV: undefined })],
    ['app-env', 'the evaluated config says appEnv preview', withCfg((c) => (c.extra.appEnv = 'preview'))],
    ['english-only', 'EXPO_PUBLIC_ENGLISH_ONLY unset', withEnv({ EXPO_PUBLIC_ENGLISH_ONLY: undefined })],
    ['english-only', 'EXPO_PUBLIC_ENGLISH_ONLY=off', withEnv({ EXPO_PUBLIC_ENGLISH_ONLY: 'off' })],
    ['spoken-languages', 'EXPO_PUBLIC_SPOKEN_LANGUAGES unset (every language)', withEnv({ EXPO_PUBLIC_SPOKEN_LANGUAGES: undefined })],
    ['spoken-languages', 'EXPO_PUBLIC_SPOKEN_LANGUAGES=en,es before Spanish has its gate', withEnv({ EXPO_PUBLIC_SPOKEN_LANGUAGES: 'en,es' })],
    ['spoken-languages', 'EXPO_PUBLIC_SPOKEN_LANGUAGES blank', withEnv({ EXPO_PUBLIC_SPOKEN_LANGUAGES: ' ' })],
    ['analytics', 'EXPO_PUBLIC_ANALYTICS=on', withEnv({ EXPO_PUBLIC_ANALYTICS: 'on' })],
    ['analytics', 'a PostHog key in the profile', withEnv({ EXPO_PUBLIC_POSTHOG_KEY: 'phc_asha' })],
    ['servers', 'EXPO_PUBLIC_SERVER_FEATURES=off (build 12 is servers on)', withEnv({ EXPO_PUBLIC_SERVER_FEATURES: 'off' })],
    ['servers', 'EXPO_PUBLIC_SERVER_FEATURES unwritten', withEnv({ EXPO_PUBLIC_SERVER_FEATURES: undefined })],
    ['servers', 'the evaluated config says serverFeatures false', { ...withCfg((c) => { c.extra.serverFeatures = false; delete c.ios.usesAppleSignIn; delete c.ios.associatedDomains; }), introspected: { ios: { entitlements: {}, infoPlist: { CFBundleURLTypes: [] } } } }],
    ['google-signin', 'a Google web client id in the profile (Google sign-in is out of v1.0)', withEnv({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'asha-web.apps.example' })],
    ['google-signin', 'a Google iOS client id in the profile', withEnv({ EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: 'asha-ios.apps.example' })],
    ['google-signin', 'a Google client id in this shell', { ...good(), shellEnv: { PATH: '/usr/bin', EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: 'asha-ios.apps.example' } }],
    ['sign-in', 'ios.usesAppleSignIn missing from the config', withCfg((c) => delete c.ios.usesAppleSignIn)],
    ['sign-in', 'associated domains missing from the config', withCfg((c) => delete c.ios.associatedDomains)],
    ['sign-in', 'the Google Sign-In plugin in the config', withCfg((c) => (c.plugins = ['expo-router', ['@react-native-google-signin/google-signin', { iosUrlScheme: 'com.googleusercontent.apps.000000000000-asha' }]]))],
    ['sign-in', 'the Sign in with Apple entitlement missing after mods', withIntrospected((c) => delete c.ios.entitlements['com.apple.developer.applesignin'])],
    ['sign-in', 'the associated-domains entitlement missing after mods', withIntrospected((c) => delete c.ios.entitlements['com.apple.developer.associated-domains'])],
    ['sign-in', 'a Google URL scheme in Info.plist', withIntrospected((c) => c.ios.infoPlist.CFBundleURLTypes.push({ CFBundleURLSchemes: ['com.googleusercontent.apps.000000000000-asha'] }))],
    ['sign-in', 'the introspected config did not evaluate', { ...good(), introspected: null, introspectError: 'boom' }],
    ['backup', 'EXPO_PUBLIC_BACKUP=on', withEnv({ EXPO_PUBLIC_BACKUP: 'on' })],
    ['backup', 'EXPO_PUBLIC_BACKUP unwritten', withEnv({ EXPO_PUBLIC_BACKUP: undefined })],
    ['status-report', 'EXPO_PUBLIC_STATUS_REPORT=on', withEnv({ EXPO_PUBLIC_STATUS_REPORT: 'on' })],
    ['status-report', 'EXPO_PUBLIC_STATUS_REPORT unwritten', withEnv({ EXPO_PUBLIC_STATUS_REPORT: undefined })],
    ['account-deletion', 'EXPO_PUBLIC_ACCOUNT_DELETION=off where the decision is on', withEnv({ EXPO_PUBLIC_ACCOUNT_DELETION: 'off' })],
    ['account-deletion', 'EXPO_PUBLIC_ACCOUNT_DELETION unwritten where the decision is on', withEnv({ EXPO_PUBLIC_ACCOUNT_DELETION: undefined })],
    ['account-deletion', 'a decision of "not written" with the profile writing on', { ...good(), environmentsMd: ENVIRONMENTS.replace('| **on** | on (hide', '| **on** | **not written** (hide') }],
    ['account-deletion', 'no readable decision', { ...good(), environmentsMd: '# Environments\n' }],
    ['signing-keys', 'no key (develop today)', { ...good(), keysSource: "export const TRUSTED_SIGNING_KEYS = [\n  // { keyId: 'el-2026-10', publicKey: 'x' },\n];\n" }],
    ['signing-keys', 'one key, no backup', { ...good(), keysSource: `export const TRUSTED_SIGNING_KEYS = [\n${key('asha-2026-10')}];\n` }],
    ['signing-keys', 'a repeated key id', { ...good(), keysSource: `export const TRUSTED_SIGNING_KEYS = [\n${key('asha-2026-10')}${key('asha-2026-10')}];\n` }],
    ['pack-manifest', 'PACK_MANIFEST is null (develop today)', { ...good(), publishedSource: 'export const REMOTE_CONFIG: string | null = null;\nexport const PACK_MANIFEST: string | null = null;\n' }],
    ['pack-manifest', 'published.ts missing (read as empty)', { ...good(), publishedSource: '' }],
    ['pack-manifest', 'no publishedSource at all', { ...good(), publishedSource: undefined }],
    ['pack-manifest', 'null with no type annotation', { ...good(), publishedSource: 'export const PACK_MANIFEST = null;\n' }],
    ['pack-manifest', 'null reformatted with a cast', { ...good(), publishedSource: 'export const PACK_MANIFEST =\n  null as string | null;\n' }],
    ['pack-manifest', 'undefined', { ...good(), publishedSource: 'export const PACK_MANIFEST: string | undefined = undefined;\n' }],
    ['pack-manifest', 'an empty string', { ...good(), publishedSource: "export const PACK_MANIFEST: string | null = '';\n" }],
    ['pack-manifest', 'a value only in a comment', { ...good(), publishedSource: "// export const PACK_MANIFEST: string | null = '{\"x\":1}';\nexport const PACK_MANIFEST: string | null = null;\n" }],
    ['pack-manifest', 'unparseable text', { ...good(), publishedSource: 'PACK_MANIFEST ??? {' }],
    ['privacy-manifest', 'no privacy manifest', withCfg((c) => delete c.ios.privacyManifests)],
    ['privacy-manifest', 'tracking true', withCfg((c) => (c.ios.privacyManifests.NSPrivacyTracking = true))],
    ['privacy-manifest', 'no collected data although servers are on (the old servers-off manifest)', withCfg((c) => (c.ios.privacyManifests.NSPrivacyCollectedDataTypes = []))],
    ['privacy-manifest', 'Audio Data declared (backup is off)', withCfg((c) => c.ios.privacyManifests.NSPrivacyCollectedDataTypes.push(collected('NSPrivacyCollectedDataTypeAudioData')))],
    ['privacy-manifest', 'Purchase History declared (the status report is off)', withCfg((c) => c.ios.privacyManifests.NSPrivacyCollectedDataTypes.push(collected('NSPrivacyCollectedDataTypePurchaseHistory')))],
    ['privacy-manifest', 'one servers-on type missing (Sensitive Info)', withCfg((c) => (c.ios.privacyManifests.NSPrivacyCollectedDataTypes = c.ios.privacyManifests.NSPrivacyCollectedDataTypes.filter((t: any) => !t.NSPrivacyCollectedDataType.endsWith('SensitiveInfo'))))],
    ['privacy-manifest', 'a collected type used for tracking', withCfg((c) => (c.ios.privacyManifests.NSPrivacyCollectedDataTypes[0].NSPrivacyCollectedDataTypeTracking = true))],
    ['privacy-manifest', 'a collected type not linked to the person', withCfg((c) => (c.ios.privacyManifests.NSPrivacyCollectedDataTypes[0].NSPrivacyCollectedDataTypeLinked = false))],
    ['privacy-manifest', 'a collected type with an analytics purpose', withCfg((c) => (c.ios.privacyManifests.NSPrivacyCollectedDataTypes[0].NSPrivacyCollectedDataTypePurposes = ['NSPrivacyCollectedDataTypePurposeAnalytics']))],
    ['native-allowlist', 'an app-group entitlement [NSC-02]', withIntrospected((c) => (c.ios.entitlements['com.apple.security.application-groups'] = ['group.com.example.asha']))],
    ['native-allowlist', 'a push entitlement [NSC-02]', withIntrospected((c) => (c.ios.entitlements['aps-environment'] = 'production'))],
    ['native-allowlist', 'a user activity other than expo-router\'s [NSC-02]', withIntrospected((c) => (c.ios.infoPlist.NSUserActivityTypes = ['$(PRODUCT_BUNDLE_IDENTIFIER).expo.index_route', 'com.example.asha.open-letter']))],
    ['version', 'version.json is not x.y.z', { ...good(), versionJson: '{ "version": "1.0" }' }],
    ['version', 'the config version differs from version.json', withCfg((c) => (c.version = '1.0.1'))],
    ['version', 'app.config.ts writes a version literal', { ...good(), appConfigSource: "export default () => ({ version: '1.0.0' });\n" }],
    ['project-id', 'no extra.eas.projectId (develop today)', withCfg((c) => delete c.extra.eas)],
    ['project-id', 'a project id that is not a UUID', withCfg((c) => (c.extra.eas.projectId = 'asha'))],
    ['update-channel', 'a channel on production and no expo-updates (develop today; RS-07)', withChannel(false)],
    ['update-channel', 'a channel on another profile and no expo-updates', withChannel(false, 'preview')],
    ['update-channel', 'a channel and expo-updates only in devDependencies', { ...withChannel(false), mobilePackage: { devDependencies: { 'expo-updates': '~57.0.0' } } }],
    ['asc-app-id', 'no submit.production.ios.ascAppId (develop today)', { ...good(), eas: { ...(good().eas as object), submit: { production: {} } } }],
    ['asc-app-id', 'an ascAppId that is not numeric', { ...good(), eas: { ...(good().eas as object), submit: { production: { ios: { ascAppId: 'asha' } } } } }],
    ['seams', 'EXPO_PUBLIC_E2E in the profile', withEnv({ EXPO_PUBLIC_E2E: '1' })],
    ['seams', 'EXPO_PUBLIC_WEB_PREVIEW in the profile', withEnv({ EXPO_PUBLIC_WEB_PREVIEW: '1' })],
    ['seams', 'EXPO_PUBLIC_E2E in the shell', { ...good(), shellEnv: { EXPO_PUBLIC_E2E: '1' } }],
    ['card-flags', 'EXPO_PUBLIC_PHOTOS=on in the profile [BL-2273, G6]', withEnv({ EXPO_PUBLIC_PHOTOS: 'on' })],
    ['card-flags', 'EXPO_PUBLIC_VIDEO=on in the profile (a G6 flag outside STORE_FLAGS) [BL-2273]', withEnv({ EXPO_PUBLIC_VIDEO: 'on' })],
    ['card-flags', 'EXPO_PUBLIC_DAYS written blank in the profile (only "off" or absent is off) [BL-2273]', withEnv({ EXPO_PUBLIC_DAYS: '' })],
    ['card-flags', 'EXPO_PUBLIC_BOOK_SEARCH=on in this shell (a --local build reads it) [BL-2273]', { ...good(), shellEnv: { PATH: '/usr/bin', EXPO_PUBLIC_BOOK_SEARCH: 'on' } }],
    ['card-flags', 'EXPO_PUBLIC_ANALYTICS=on in this shell [BL-2273]', { ...good(), shellEnv: { PATH: '/usr/bin', EXPO_PUBLIC_ANALYTICS: 'on' } }],
    ['secrets', 'an sb_secret_ key in the shell', { ...good(), shellEnv: { EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_ashafictional0000' } }],
    ['secrets', 'a service_role JWT in the profile', withEnv({ EXPO_PUBLIC_SUPABASE_ANON_KEY: `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.c2ln` })],
    ['secrets', 'a secret-named variable in another profile', { ...good(), eas: { ...(good().eas as { build: object }), build: { ...(good().eas as { build: object }).build, preview: { env: { SUPABASE_SECRET: 'x' } } } } }],
    ['secrets', 'a secret key in an .env file', { ...good(), envFiles: [{ name: '.env.local', text: 'EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_secret_ashafictional0000\n' }] }],
  ];

  it.each(cases)('%s: %s', (id, _what, input) => {
    expect(fails(input)).toEqual([id]);
  });

  it('covers every check with at least one fixture', () => {
    const passIds = (productionChecks(good()) as Result[]).filter((r) => r.level === 'PASS').map((r) => r.id);
    expect([...new Set(cases.map(([id]) => id))].sort()).toEqual([...passIds].sort());
  });

  it('[BL-2273] card-flags passes on a flag written "off" in the profile and on a blank or "off" one in this shell', () => {
    expect(fails(withEnv({ EXPO_PUBLIC_PHOTOS: 'off', EXPO_PUBLIC_VIDEO: ' Off ' }))).toEqual([]);
    expect(fails({ ...good(), shellEnv: { PATH: '/usr/bin', EXPO_PUBLIC_PHOTOS: '', EXPO_PUBLIC_VIDEO: 'off' } })).toEqual([]);
  });

  it('[BL-2273, G6] the card-flags FAIL names every flag it found, in the profile and in this shell', () => {
    const input = { ...withEnv({ EXPO_PUBLIC_MOMENTS_TAB: 'on' }), shellEnv: { PATH: '/usr/bin', EXPO_PUBLIC_PHOTOS: 'on' } };
    const msg = (productionChecks(input) as Result[]).find((r) => r.id === 'card-flags' && r.level === 'FAIL')?.msg ?? '';
    expect(msg).toContain('EXPO_PUBLIC_PHOTOS="on" in this shell');
    expect(msg).toContain('EXPO_PUBLIC_MOMENTS_TAB="on" in the eas.json production profile');
  });

  it('[BL-2273, G6] an UNVERIFIED line names each card and phase flag the hosted EAS environment could set', () => {
    const lines = (productionChecks(good()) as Result[]).filter((r) => r.id === 'eas-environment-flags');
    expect(lines.map((r) => r.level)).toEqual(['UNVERIFIED']);
    expect(G6_CARD_FLAGS.length).toBeGreaterThanOrEqual(16);
    for (const flag of G6_CARD_FLAGS) expect(lines[0].msg).toMatch(new RegExp(`\\b${flag}\\b`));
    expect(lines[0].msg).toContain('the EAS "production" environment on expo.dev');
    expect(lines[0].msg).toContain('env:list --environment production');
  });

  it('pack-manifest passes on a published value, written the way scripts/packs/lib.ts writes it', () => {
    const published = `export const REMOTE_CONFIG: string | null = null;\nexport const PACK_MANIFEST: string | null = ${JSON.stringify(JSON.stringify({ fictional: 'Asha', packs: [] }))};\n`;
    const results = productionChecks({ ...good(), publishedSource: published }) as Result[];
    expect(results.find((r) => r.id === 'pack-manifest')?.level).toBe('PASS');
    expect(fails({ ...good(), publishedSource: published })).toEqual([]);
  });

  it('the seam list is the e2e and web-preview flags', () => {
    expect(SEAM_FLAGS).toEqual(['EXPO_PUBLIC_E2E', 'EXPO_PUBLIC_WEB_PREVIEW']);
  });

  it('the Google flags are the two client ids, and the servers-on set is the six types of the privacy worksheet', () => {
    expect(GOOGLE_FLAGS).toEqual(['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID']);
    expect(SERVERS_ON_COLLECTED).toEqual([
      'NSPrivacyCollectedDataTypeEmailAddress',
      'NSPrivacyCollectedDataTypeName',
      'NSPrivacyCollectedDataTypeOtherDataTypes',
      'NSPrivacyCollectedDataTypeOtherUserContent',
      'NSPrivacyCollectedDataTypeSensitiveInfo',
      'NSPrivacyCollectedDataTypeUserID',
    ]);
  });

  it('fails without an evaluated config instead of passing the config checks', () => {
    const f = fails({ ...good(), cfg: null, cfgError: 'boom' });
    expect(f).toEqual(expect.arrayContaining(['config', 'privacy-manifest', 'project-id']));
  });
});

describe('EAS Update channel without expo-updates (RS-07, D-091, #538)', () => {
  const channelResults = (input: Input) => (productionChecks(input) as Result[]).filter((r) => r.id === 'update-channel');

  it('FAILs a profile with a channel and no expo-updates, naming the profile, D-091 and #538', () => {
    const r = channelResults(withChannel(false));
    expect(r.map((x) => x.level)).toEqual(['FAIL']);
    expect(r[0].msg).toContain('"production"');
    expect(r[0].msg).toContain('D-091');
    expect(r[0].msg).toContain('#538');
  });

  it('PASSes the same profile once expo-updates is a dependency', () => {
    expect(channelResults(withChannel(true)).map((x) => x.level)).toEqual(['PASS']);
    expect(fails(withChannel(true))).toEqual([]);
  });

  it('PASSes when no profile sets a channel, with or without expo-updates', () => {
    expect(channelResults(good()).map((x) => x.level)).toEqual(['PASS']);
    expect(channelResults({ ...good(), mobilePackage: { dependencies: { 'expo-updates': '~57.0.0' } } }).map((x) => x.level)).toEqual(['PASS']);
  });

  it('gives one FAIL per offending profile', () => {
    const i = withChannel(false);
    (i.eas as { build: Record<string, unknown> }).build.testflight = { channel: 'testflight' };
    const r = channelResults(i);
    expect(r.map((x) => x.level)).toEqual(['FAIL', 'FAIL']);
    expect(r[0].msg).toContain('"production"');
    expect(r[1].msg).toContain('"testflight"');
  });
});

describe('the ACCOUNT_DELETION decision comes from docs/release/ENVIRONMENTS.md', () => {
  it('reads on, off and not written from the profile table', () => {
    expect(accountDeletionDecision(ENVIRONMENTS)).toBe('on');
    expect(accountDeletionDecision(ENVIRONMENTS, 'preview')).toBe('unset');
    expect(accountDeletionDecision(ENVIRONMENTS.replace('| **on** | on (hide', '| **on** | off (hide'))).toBe('off');
    expect(accountDeletionDecision('no table')).toBeNull();
  });

  it('the real document records a decision for production, and eas.json follows it', () => {
    const decision = accountDeletionDecision(readFileSync(join(REPO, 'docs/release/ENVIRONMENTS.md'), 'utf8'));
    expect(decision).not.toBeNull();
    const eas = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8'));
    expect(eas.build.production.env.EXPO_PUBLIC_ACCOUNT_DELETION ?? 'unset').toBe(decision);
  });
});

describe('the real repository', () => {
  it('fails no check: the production ascAppId is set and the production profile names no update channel (S-12b); every check passes', () => {
    // This process's environment minus the build switches a developer shell may hold, so only the repository decides.
    const shell: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(shell)) if (k.startsWith('EXPO_PUBLIC_') || k === 'EAS_BUILD_PROFILE') delete shell[k];
    const results = productionChecks(readInputs(APP, shell)) as Result[];
    const failing = results.filter((r) => r.level === 'FAIL');
    // signing-keys passes since #512 (el-2026-11 and el-2026-11-backup) and must stay passing.
    // asc-app-id passes since S-12b: submit.production.ios.ascAppId is 6829377245, the production record
    // (docs/ops/APP_STORE_CONNECT_SUBSCRIPTIONS.md, state read 1 Nov). project-id passes since #487 and must stay passing.
    // pack-manifest passes since #527 (pack release v1, signed by el-2026-11, live at packs.earlyletters.app) and must stay passing.
    // update-channel passes since S-12b (REL-06/RS-15): build.production names no channel, and expo-updates is not a
    // dependency (D-091; build 1, #538). A channel on any profile without expo-updates would stop a non-interactive build.
    // Do not add an id to this list to make the test pass: fix eas.json instead.
    expect(failing.map((r) => r.id).sort(), failing.map((r) => r.msg).join('\n')).toEqual([]);
    expect(results.find((r) => r.id === 'update-channel')?.level).toBe('PASS');
    expect(results.find((r) => r.id === 'asc-app-id')?.msg).toContain('6829377245');
    // Guideline 2.5.19 (build 12 store compliance review, risk 5): sign-in capabilities follow the servers switch. Must stay passing.
    expect(results.find((r) => r.id === 'sign-in')?.level).toBe('PASS');
  }, 120_000);

  it('npm run preflight:production runs this script', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'));
    expect(pkg.scripts['preflight:production']).toBe('node scripts/preflight-production.mjs');
  });
});

describe('the release doctor: production row', () => {
  const results: Result[] = [
    { level: 'PASS', msg: 'english only', id: 'english-only' },
    { level: 'FAIL', msg: 'no signing key', id: 'signing-keys' },
    { level: 'FAIL', msg: 'no ascAppId', id: 'asc-app-id' },
    { level: 'UNVERIFIED', msg: 'EAS production environment', id: 'eas-environment' },
  ];

  it('without --store it is NOT NEEDED for the alpha and names the failing checks', () => {
    const f = productionFindings(results as never, false);
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('NOT NEEDED');
    expect(f[0].area).toBe('store');
    expect(f[0].message).toContain('signing-keys, asc-app-id');
    expect(f[0].message).toContain('--store');
  });

  it('with --store each FAIL and UNVERIFIED is its own line, and a clean run is one PASS', () => {
    expect(productionFindings(results as never, true).map((x) => [x.level, x.message])).toEqual([
      ['FAIL', 'no signing key'],
      ['FAIL', 'no ascAppId'],
      ['UNVERIFIED', 'EAS production environment'],
    ]);
    expect(productionFindings([results[0]] as never, true).map((x) => x.level)).toEqual(['PASS']);
    expect(productionFindings([results[0]] as never, false).map((x) => x.level)).toEqual(['PASS']);
  });

  it('a preflight that did not run is UNVERIFIED, or FAIL with --store', () => {
    expect(productionFindings(null, false)[0].level).toBe('UNVERIFIED');
    expect(productionFindings(null, true)[0].level).toBe('FAIL');
  });

  it('replaces the plain NOT NEEDED production line in repoFindings', () => {
    const files = { appConfig: "owner: 'asha'", easJson: JSON.stringify({ submit: {} }), keysTs: '[]' };
    const f = repoFindings(files, false, { results: results as never, store: false });
    expect(f.filter((x) => x.message.includes('submit.production and the production app record'))).toEqual([]);
    expect(f.filter((x) => x.area === 'store').map((x) => x.level)).toEqual(['NOT NEEDED']);
    expect(repoFindings(files, false, { results: results as never, store: true }).filter((x) => x.area === 'store' && x.level === 'FAIL')).toHaveLength(2);
  });
});
