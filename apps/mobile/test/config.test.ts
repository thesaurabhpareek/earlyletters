/// <reference types="node" />
/**
 * Build configuration (POPS-02, POPS-08, PSEC-05, LEGAL-REQ-043). Evaluates
 * app.config.ts through Expo's own loader (`getConfig` from expo/config, the
 * same path `expo config` and EAS use) once per build environment, and checks
 * eas.json against it.
 *
 * Bundle ids are derived from packages/brand, so these tests hold whatever
 * `brand.publisher.domain` says (example.com today, the real domain later).
 */
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getConfig } from 'expo/config';
import type { ExpoConfig } from 'expo/config';
import { brand, bundleId } from '../../../packages/brand/index';
import { permissionCopy } from '../src/lib/permission-copy';
import { APP_ENVS, DEFAULT_APP_ENV, E2E_PROFILE, e2eRefusal, resolveAppEnv, type AppEnv } from '../src/lib/build-env';
import { MEDIA_PHASE_SWITCHES } from '../src/lib/capabilities';
import { storeProfiles } from '../../../scripts/release/store-flags.mjs';

const ROOT = path.resolve(__dirname, '..');
const KEY = 'EXPO_PUBLIC_APP_ENV';
const original = process.env[KEY];

// BL-443: the first getConfig call pays the cold load of @expo/config and every plugin; the 5 s test timeout of
// whichever test comes first used to pay it. It is paid here, under the hook timeout. An error is left for the
// tests below, which call getConfig themselves and report it with their own names.
beforeAll(() => {
  try {
    getConfig(ROOT, { skipSDKVersionRequirement: true, isPublicConfig: false });
  } catch {
    /* reported by the first test that needs the config */
  }
}, 60_000);

afterEach(() => {
  if (original === undefined) delete process.env[KEY];
  else process.env[KEY] = original;
});

/** Evaluates app.config.ts with EXPO_PUBLIC_APP_ENV set to `value` (undefined = unset). */
function configFor(value: string | undefined): ExpoConfig {
  if (value === undefined) delete process.env[KEY];
  else process.env[KEY] = value;
  return getConfig(ROOT, { skipSDKVersionRequirement: true, isPublicConfig: false }).exp;
}

const SUFFIX: Record<AppEnv, string> = { development: '.dev', preview: '.preview', production: '' };

const DATA_PROTECTION_KEY = 'com.apple.developer.default-data-protection';
const DATA_PROTECTION_CLASS = 'NSFileProtectionCompleteUntilFirstUserAuthentication';

/** Apple's required-reason categories and approved reasons (docs/legal/app-store-privacy-labels.md 3.1). */
const APPLE_REASONS: Record<string, readonly string[]> = {
  NSPrivacyAccessedAPICategoryFileTimestamp: ['DDA9.1', 'C617.1', '3B52.1', '0A2A.1'],
  NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1', '8FFB.1', '3D61.1'],
  NSPrivacyAccessedAPICategoryDiskSpace: ['85F4.1', 'E174.1', '7D9E.1', 'B728.1'],
  NSPrivacyAccessedAPICategoryActiveKeyboards: ['3EC4.1', '54BD.1'],
  NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1', '1C8F.1', 'C56D.1', 'AC6B.1'],
};

describe('APP_ENV resolution (POPS-02)', () => {
  it('unset or empty means development, never production', () => {
    expect(DEFAULT_APP_ENV).toBe('development');
    expect(resolveAppEnv(undefined)).toBe('development');
    expect(resolveAppEnv(null)).toBe('development');
    expect(resolveAppEnv('')).toBe('development');
    expect(resolveAppEnv('   ')).toBe('development');
  });

  it('each named environment resolves to itself', () => {
    for (const env of APP_ENVS) expect(resolveAppEnv(env)).toBe(env);
  });

  it('an unknown value is not silently mapped (caller decides)', () => {
    expect(resolveAppEnv('prod')).toBeNull();
    expect(resolveAppEnv('Production')).toBeNull();
    expect(resolveAppEnv('staging')).toBeNull();
  });
});

describe('app.config.ts per environment', () => {
  it('an unset EXPO_PUBLIC_APP_ENV evaluates as development with the .dev bundle id', () => {
    const exp = configFor(undefined);
    expect(exp.extra?.appEnv).toBe('development');
    expect(exp.ios?.bundleIdentifier).toBe(`${bundleId()}.dev`);
    expect(exp.android?.package).toBe(`${bundleId()}.dev`);
  });

  it('an empty EXPO_PUBLIC_APP_ENV also evaluates as development', () => {
    expect(configFor('').extra?.appEnv).toBe('development');
  });

  for (const env of APP_ENVS) {
    describe(env, () => {
      it(`bundle id ends with "${SUFFIX[env]}" and appEnv is ${env}`, () => {
        const exp = configFor(env);
        expect(exp.extra?.appEnv).toBe(env);
        expect(exp.ios?.bundleIdentifier).toBe(`${bundleId()}${SUFFIX[env]}`);
        expect(exp.android?.package).toBe(`${bundleId()}${SUFFIX[env]}`);
      });

      it('sets the iOS data-protection entitlement explicitly (PSEC-05)', () => {
        const exp = configFor(env);
        expect(exp.ios?.entitlements?.[DATA_PROTECTION_KEY]).toBe(DATA_PROTECTION_CLASS);
      });

      it('carries a privacy manifest with known categories and approved reasons (LEGAL-REQ-043)', () => {
        const pm = configFor(env).ios?.privacyManifests;
        expect(pm).toBeDefined();
        expect(pm?.NSPrivacyTracking).toBe(false);
        expect(pm?.NSPrivacyTrackingDomains).toEqual([]);
        const types = pm?.NSPrivacyAccessedAPITypes ?? [];
        expect(types.length).toBeGreaterThan(0);
        const seen = new Set<string>();
        for (const t of types) {
          expect(Object.keys(APPLE_REASONS)).toContain(t.NSPrivacyAccessedAPIType);
          expect(seen.has(t.NSPrivacyAccessedAPIType)).toBe(false);
          seen.add(t.NSPrivacyAccessedAPIType);
          expect(t.NSPrivacyAccessedAPITypeReasons.length).toBeGreaterThan(0);
          for (const r of t.NSPrivacyAccessedAPITypeReasons) {
            expect(APPLE_REASONS[t.NSPrivacyAccessedAPIType]).toContain(r);
          }
        }
        // Not used by the app or any linked SDK (app-store-privacy-labels.md 3.2).
        expect(seen.has('NSPrivacyAccessedAPICategoryActiveKeyboards')).toBe(false);
      });

      it('answers the export-compliance question in the build (standard OS encryption only)', () => {
        expect(configFor(env).ios?.config?.usesNonExemptEncryption).toBe(false);
      });

      it('keeps the deep-link scheme from brand (DOC-17 is a founder decision)', () => {
        expect(configFor(env).scheme).toBe(brand.scheme);
      });
    });
  }

  it('the entitlement does not depend on the environment', () => {
    const all = APP_ENVS.map((e) => configFor(e).ios?.entitlements);
    for (const ent of all) expect(ent).toEqual(all[0]);
  });

  it('refuses an unknown EXPO_PUBLIC_APP_ENV instead of guessing', () => {
    expect(() => configFor('prod')).toThrow(/EXPO_PUBLIC_APP_ENV/);
  });
});

type Profile = {
  extends?: string;
  distribution?: string;
  autoIncrement?: boolean;
  developmentClient?: boolean;
  withoutCredentials?: boolean;
  ios?: { simulator?: boolean };
  channel?: string;
  environment?: string;
  env?: Record<string, string>;
};
const easText = fs.readFileSync(path.join(ROOT, 'eas.json'), 'utf8');
const easFile = JSON.parse(easText) as {
  cli: { appVersionSource?: string; promptToConfigurePushNotifications?: boolean };
  build: Record<string, Profile>;
  submit: Record<string, unknown>;
};

/** Variables a profile may name; anything else in a profile's env is a review question (secrets live in EAS). */
const PROFILE_VARIABLES = [
  'EXPO_PUBLIC_APP_ENV',
  'EXPO_PUBLIC_DOCS_BASE_URL',
  'EXPO_PUBLIC_SERVER_FEATURES',
  'EXPO_PUBLIC_BACKUP',
  'EXPO_PUBLIC_STATUS_REPORT',
  'EXPO_PUBLIC_ANALYTICS',
] as const;

/**
 * Named only in the two alpha profiles (D-111 item 4: the alpha offers English only). Every other profile
 * leaves it unset, which reads as off (lib/capabilities.ts; pinned per profile in capabilities.test.ts).
 */
const ALPHA_ONLY_VARIABLES = ['EXPO_PUBLIC_ENGLISH_ONLY', 'EXPO_PUBLIC_SPOKEN_LANGUAGES'] as const;
const ALPHA_PROFILES: readonly string[] = ['preview', 'testflight'];

/**
 * The opposite of ALPHA_ONLY_VARIABLES: written (`on`) in every profile EXCEPT the two alpha ones (founder, 30 Oct 2026). The alpha
 * profiles leave it unwritten on purpose, so the EAS "preview" environment on expo.dev can set it after the freeze without a change
 * to eas.json or app.config.ts, and a build made without it hides the Delete account row (lib/capabilities.ts; pinned per profile
 * in account-deletion-switch.test.ts).
 */
const NON_ALPHA_ONLY_VARIABLES = ['EXPO_PUBLIC_ACCOUNT_DELETION'] as const;

/**
 * The seven NX-39 media phase switches (BL-858; P0, P1, P2a, P2b, P2c, P3, P4a, read in lib/capabilities.ts). The row
 * puts them in eas.json, all off in production, so every store profile writes each one as the literal "off": a build
 * says plainly what it ships, and absence is not accepted. Turning a phase on is a reviewed eas.json PR that edits this
 * pin, STORE_FLAGS or the G6 list in the same diff. Writing "off" here does not settle a value in the EAS environment
 * on expo.dev: which of the two EAS applies when both are set is unverified (preflight-keepsafe.mjs).
 */
const MEDIA_PHASE_VARIABLES = [
  'EXPO_PUBLIC_PHOTOS',
  'EXPO_PUBLIC_MEDIA_METADATA',
  'EXPO_PUBLIC_LIBRARY_CHOOSER',
  'EXPO_PUBLIC_PHOTO_MOMENTS',
  'EXPO_PUBLIC_MOMENTS_BACKGROUND',
  'EXPO_PUBLIC_VIDEO',
  'EXPO_PUBLIC_OCCASIONS',
] as const;
/** The profiles that write them: the store profiles (scripts/release/store-flags.mjs, the same reading as G6). */
const MEDIA_PHASE_PROFILES: readonly string[] = ['preview', 'production', 'testflight'];

/**
 * CR-189: the email code length the store builds target, written as "8" in every store profile (the same profiles
 * as MEDIA_PHASE_PROFILES, so the testflight flip stays one line) and left out of development and e2e. The app also
 * accepts a 6-digit code (lib/auth/email.ts), so a build works on either side of the hosted "Email OTP length" flip.
 */
const STORE_ONLY_VARIABLES = ['EXPO_PUBLIC_EMAIL_OTP_LENGTH'] as const;

/** Project values that come only from EAS environment variables (docs/release/TESTFLIGHT.md step 7). */
const FROM_EAS_ONLY = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID',
  'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
  'EXPO_PUBLIC_POSTHOG_KEY',
  'EXPO_PUBLIC_SENTRY_DSN',
];

/**
 * Evaluates app.config.ts with exactly a profile's env, the way EAS builds it (EAS-only values unset).
 * `easBuild` also sets EAS_BUILD_PROFILE to the profile's name, as EAS does on its builders; `extra`
 * adds variables on top (an EAS environment variable or a shell value set by mistake).
 */
function configForProfile(name: string, opts: { easBuild?: boolean; extra?: Record<string, string> } = {}): ExpoConfig {
  const env = { ...(easFile.build[name]?.env ?? {}), ...(opts.extra ?? {}), ...(opts.easBuild ? { EAS_BUILD_PROFILE: name } : {}) };
  const names = [...PROFILE_VARIABLES, ...ALPHA_ONLY_VARIABLES, ...NON_ALPHA_ONLY_VARIABLES, ...MEDIA_PHASE_VARIABLES, ...STORE_ONLY_VARIABLES, ...FROM_EAS_ONLY, 'EXPO_PUBLIC_E2E', 'EAS_BUILD_PROFILE'];
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    for (const k of names) delete process.env[k];
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    return getConfig(ROOT, { skipSDKVersionRequirement: true, isPublicConfig: false }).exp;
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('eas.json (POPS-02, POPS-08): the alpha profile story (D-106)', () => {
  const eas = easFile;
  /** True once the founder has made the R-17 flip (TESTFLIGHT.md, "The flip"): the testflight profile's one line. */
  const TESTFLIGHT_FLIPPED = eas.build.testflight?.env?.EXPO_PUBLIC_SERVER_FEATURES === 'on';

  it('has exactly the three environment profiles, the testflight profile and the e2e simulator profile', () => {
    expect(Object.keys(eas.build).sort()).toEqual([...APP_ENVS, 'testflight', E2E_PROFILE].sort());
  });

  for (const env of APP_ENVS) {
    it(`profile "${env}" sets EXPO_PUBLIC_APP_ENV and EAS environment to ${env}`, () => {
      const p = eas.build[env];
      expect(p.env?.[KEY]).toBe(env);
      expect(p.environment).toBe(env);
    });
  }

  it('the media phase pin names the seven switches of lib/capabilities.ts, and the profiles that write them are the store profiles', () => {
    expect([...MEDIA_PHASE_VARIABLES].sort()).toEqual(MEDIA_PHASE_SWITCHES.map((s) => s.env).sort());
    expect([...MEDIA_PHASE_PROFILES].sort()).toEqual(storeProfiles(eas));
  });

  describe('every profile', () => {
    for (const name of [...APP_ENVS, 'testflight']) {
      it(`${name}: names only the build switches, writes each one out, and keeps project values in EAS`, () => {
        const env = eas.build[name].env ?? {};
        const alpha = ALPHA_PROFILES.includes(name);
        // D-121: production (the staged 1.0 store build) is English only too, and still shows Delete account.
        const englishOnly = alpha || name === 'production';
        const store = MEDIA_PHASE_PROFILES.includes(name);
        expect(Object.keys(env).sort(), name).toEqual([...PROFILE_VARIABLES, ...(englishOnly ? ALPHA_ONLY_VARIABLES : []), ...(alpha ? [] : NON_ALPHA_ONLY_VARIABLES), ...(store ? [...MEDIA_PHASE_VARIABLES, ...STORE_ONLY_VARIABLES] : [])].sort());
        // BL-858: each media phase switch is written as exactly "off" in a store profile (not "On", " off " or absent),
        // and left out of development, which is not a store build.
        for (const k of MEDIA_PHASE_VARIABLES) expect(env[k], `${name} ${k}`).toBe(store ? 'off' : undefined);
        // CR-189: the store builds target 8-digit email codes (and still accept 6).
        expect(env.EXPO_PUBLIC_EMAIL_OTP_LENGTH, name).toBe(store ? '8' : undefined);
        expect(env.EXPO_PUBLIC_ENGLISH_ONLY, name).toBe(englishOnly ? 'on' : undefined);
        // D-125 item 2: the spoken-language list sits next to it and names English alone, so these builds hear as before.
        expect(env.EXPO_PUBLIC_SPOKEN_LANGUAGES, name).toBe(englishOnly ? 'en' : undefined);
        expect(env.EXPO_PUBLIC_ACCOUNT_DELETION, name).toBe(alpha ? undefined : 'on');
        for (const k of FROM_EAS_ONLY) expect(env[k], `${name} ${k}`).toBeUndefined();
        expect(env.EXPO_PUBLIC_DOCS_BASE_URL).toBe('https://packs.earlyletters.app');
        expect(env.EXPO_PUBLIC_ANALYTICS).toBe('off');
        expect(env.EXPO_PUBLIC_BACKUP).toBe('off');
        expect(env.EXPO_PUBLIC_STATUS_REPORT).toBe('off');
        expect(['on', 'off']).toContain(env.EXPO_PUBLIC_SERVER_FEATURES);
      });

      it(`${name}: app.config.ts records the profile's switches in extra`, () => {
        const exp = configForProfile(name);
        const on = eas.build[name].env?.EXPO_PUBLIC_SERVER_FEATURES === 'on';
        expect(exp.extra?.serverFeatures).toBe(on);
        expect(exp.extra?.backup).toBe(false);
        expect(exp.extra?.statusReport).toBe(false);
        // Needs the server switch too, so it reads false wherever servers are off; in the alpha profiles it is false because the profile leaves it unwritten.
        // Production writes it on and has servers on (build 12), so it reads true there; it was false while production was servers off.
        if (name === 'production') expect(exp.extra?.accountDeletion).toBe(true);
        else expect(exp.extra?.accountDeletion).toBe(on && eas.build[name].env?.EXPO_PUBLIC_ACCOUNT_DELETION === 'on');
      });
    }
  });

  it('server features are on in preview and production (build 12, founder 8 Nov 2026), and in testflight only after the R-17 flip; never development', () => {
    const on = Object.entries(eas.build).filter(([, p]) => p.env?.EXPO_PUBLIC_SERVER_FEATURES === 'on').map(([n]) => n);
    // The flip (docs/release/TESTFLIGHT.md, "The flip") is the testflight line alone; this test passes either side of it.
    expect(on).toEqual(TESTFLIGHT_FLIPPED ? ['preview', 'production', 'testflight'] : ['preview', 'production']);
  });

  describe('preview profile (alpha build 2: servers on, staging, TestFlight)', () => {
    const p = eas.build.preview;

    it('is a store build with EAS-owned build numbers and a submit profile, so it can go to TestFlight', () => {
      expect(p.distribution).toBe('store');
      expect(p.autoIncrement).toBe(true);
      expect(p.developmentClient).toBeUndefined();
      expect(eas.cli.appVersionSource).toBe('remote');
      expect(eas.submit.preview).toBeDefined();
    });

    it('evaluates to the .preview ids with server features on and both build flags off', () => {
      const exp = configForProfile('preview');
      expect(exp.ios?.bundleIdentifier).toBe(`${bundleId()}.preview`);
      expect(exp.extra?.appEnv).toBe('preview');
      expect(exp.extra?.serverFeatures).toBe(true);
      expect(exp.extra?.backup).toBe(false);
      expect(exp.extra?.statusReport).toBe(false);
      expect(exp.extra?.accountDeletion).toBe(false);
    });

    it('takes the Delete account switch from the environment alone: the EAS "preview" variable turns it on with no change to eas.json or app.config.ts (founder, 30 Oct 2026)', () => {
      expect(configForProfile('preview', { extra: { EXPO_PUBLIC_ACCOUNT_DELETION: 'on' } }).extra?.accountDeletion).toBe(true);
      expect(configForProfile('preview', { extra: { EXPO_PUBLIC_ACCOUNT_DELETION: 'off' } }).extra?.accountDeletion).toBe(false);
      // Build 1 shares that environment; with servers off the variable changes nothing.
      expect(configForProfile('testflight', { extra: { EXPO_PUBLIC_ACCOUNT_DELETION: 'on' } }).extra?.accountDeletion).toBe(false);
    });

    it('a build flag set on its own in the shell cannot turn on backup in an off profile', () => {
      process.env.EXPO_PUBLIC_BACKUP = 'on';
      try {
        // configForProfile resets the flag to the profile's own value, so evaluate by hand here.
        process.env[KEY] = 'preview';
        process.env.EXPO_PUBLIC_SERVER_FEATURES = 'off';
        const exp = getConfig(ROOT, { skipSDKVersionRequirement: true, isPublicConfig: false }).exp;
        expect(exp.extra?.backup).toBe(false);
        process.env.EXPO_PUBLIC_SERVER_FEATURES = 'on';
        expect(getConfig(ROOT, { skipSDKVersionRequirement: true, isPublicConfig: false }).exp.extra?.backup).toBe(true);
      } finally {
        delete process.env.EXPO_PUBLIC_BACKUP;
        delete process.env.EXPO_PUBLIC_SERVER_FEATURES;
      }
    });
  });

  describe('testflight profile (alpha build 1: servers off until the R-17 gate passes)', () => {
    const tf = eas.build.testflight;

    it('is a store build that is a preview build in every other respect', () => {
      expect(tf.distribution).toBe('store');
      expect(tf.env?.[KEY]).toBe('preview');
      expect(tf.environment).toBe('preview');
    });

    it('lets EAS number the builds, so a second upload is not rejected as a duplicate', () => {
      expect(tf.autoIncrement).toBe(true);
      expect(eas.cli.appVersionSource).toBe('remote');
    });

    it('evaluates to the .preview ids, so the permanent production id is never spent by a test build', () => {
      const exp = configForProfile('testflight');
      expect(exp.ios?.bundleIdentifier).toBe(`${bundleId()}.preview`);
      expect(exp.ios?.bundleIdentifier).not.toBe(bundleId());
      expect(exp.extra?.serverFeatures).toBe(TESTFLIGHT_FLIPPED);
    });

    it('has a submit profile', () => {
      expect(eas.submit.testflight).toBeDefined();
      // BL-442: the fields a TestFlight submission needs: the App Store Connect app id (digits) and the internal
      // tester group the build goes to.
      const ios = (eas.submit.testflight as { ios?: { ascAppId?: unknown; groups?: unknown } }).ios;
      expect(ios, 'submit.testflight.ios').toBeDefined();
      expect(ios!.ascAppId, 'ascAppId').toMatch(/^\d{6,}$/);
      expect(Array.isArray(ios!.groups), 'groups').toBe(true);
      expect((ios!.groups as unknown[]).length, 'groups').toBeGreaterThan(0);
      for (const g of ios!.groups as unknown[]) expect(g, 'group name').toEqual(expect.any(String));
    });

    it('the R-17 flip is one line: testflight equals preview except EXPO_PUBLIC_SERVER_FEATURES, until the flip makes them equal', () => {
      // Written so the flip PR changes apps/mobile/eas.json by one line and no test: before it the two profiles
      // differ in that line only, after it in nothing. Any other difference fails either way.
      const { env: tfEnv, ...tfRest } = tf;
      const { env: pvEnv, ...pvRest } = eas.build.preview;
      expect(tfRest).toEqual(pvRest);
      const differing = Object.keys({ ...tfEnv, ...pvEnv }).filter((k) => tfEnv?.[k] !== pvEnv?.[k]);
      expect(differing).toEqual(TESTFLIGHT_FLIPPED ? [] : ['EXPO_PUBLIC_SERVER_FEATURES']);
      expect(['on', 'off']).toContain(tfEnv?.EXPO_PUBLIC_SERVER_FEATURES);
      // The flip itself: the one line in apps/mobile/eas.json, inside "testflight".
      const block = easText.slice(easText.indexOf('"testflight": {'), easText.indexOf('"submit"'));
      expect(block.match(/"EXPO_PUBLIC_SERVER_FEATURES": "(on|off)"/g)).toHaveLength(1);
    });

    it('the flip, applied to a copy of eas.json, passes these same rules', () => {
      const flipped = JSON.parse(
        easText.replace(/("testflight": \{[\s\S]*?"EXPO_PUBLIC_SERVER_FEATURES": )"off"/, '$1"on"'),
      ) as typeof eas;
      expect(flipped.build.testflight.env?.EXPO_PUBLIC_SERVER_FEATURES).toBe('on');
      expect(flipped.build.production.env?.EXPO_PUBLIC_SERVER_FEATURES).toBe('on');
      const { env: a, ...restA } = flipped.build.testflight;
      const { env: b, ...restB } = flipped.build.preview;
      expect(restA).toEqual(restB);
      expect(a).toEqual(b);
    });
  });

  it('no over-the-air updates in v1.0 (D-091): no update client, and no build profile names an update channel', () => {
    // A "channel" on a build profile makes `eas build` install and configure expo-updates (EAS Update), which D-091
    // rules out for v1.0. It did exactly that on the first local testflight build (1 Nov 2026). The switches are
    // also inlined at bundle time, so a shared channel would let an update made for build 2 (servers on) reach build 1.
    // production keeps its channel only until the post-9-Nov production edit (D-124 item 1, S-12b) removes it.
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    const hasUpdates = ['dependencies', 'devDependencies'].some((k) => pkg[k]?.['expo-updates'] !== undefined);
    expect(hasUpdates, 'expo-updates is installed, against D-091').toBe(false);
    const withChannel = Object.entries(eas.build as Record<string, { channel?: string }>)
      .filter(([name, p]) => p.channel !== undefined && name !== 'production')
      .map(([name]) => name);
    expect(withChannel, 'these profiles name an update channel; eas build would install expo-updates (D-091)').toEqual([]);
  });

  it('production is on (build 12 runs servers on against the production backend, founder 8 Nov 2026), with backup, the status report and analytics still off', () => {
    const env = eas.build.production.env;
    expect(env?.EXPO_PUBLIC_SERVER_FEATURES).toBe('on');
    expect(env?.EXPO_PUBLIC_BACKUP).toBe('off');
    expect(env?.EXPO_PUBLIC_STATUS_REPORT).toBe('off');
    expect(env?.EXPO_PUBLIC_ANALYTICS).toBe('off');
    const extra = configForProfile('production').extra;
    expect(extra?.serverFeatures).toBe(true);
    expect(extra?.backup).toBe(false);
    expect(extra?.statusReport).toBe(false);
  });

  it('development stays off (a dev client on the founder desk talks to no server unless .env.development.local says so)', () => {
    expect(eas.build.development.env?.EXPO_PUBLIC_SERVER_FEATURES).toBe('off');
  });

  it('only the production profile names production', () => {
    const naming = Object.entries(eas.build).filter(([, p]) => p.env?.[KEY] === 'production').map(([n]) => n);
    expect(naming).toEqual(['production']);
  });

  it('holds no secret-looking names or values', () => {
    expect(easText).not.toMatch(/(KEY|SECRET|TOKEN|PASSWORD|DSN)"\s*:/i);
    expect(easText).not.toMatch(/supabase\.co|sb_publishable_|sb_secret_|eyJ[A-Za-z0-9_-]{10,}|re_[A-Za-z0-9]{8,}/);
  });
});

describe('e2e seams stay out of every uploadable build (TESTID_REQUESTS.md B-1, B-9)', () => {
  const eas = easFile;
  const STORE = Object.entries(eas.build)
    .filter(([, p]) => (p.distribution ?? 'store') === 'store' && p.ios?.simulator !== true)
    .map(([n]) => n)
    .sort();

  it('the store profiles are preview, production and testflight', () => {
    expect(STORE).toEqual(['preview', 'production', 'testflight']);
  });

  it('e2e is a simulator build that is never uploaded: internal, no credentials, no dev client, no channel, no submit profile, extends nothing', () => {
    const p = eas.build[E2E_PROFILE];
    expect(p.distribution).toBe('internal');
    expect(p.ios?.simulator).toBe(true);
    expect(p.withoutCredentials).toBe(true);
    expect(p.developmentClient).toBeUndefined();
    expect(p.extends).toBeUndefined();
    expect(p.channel).toBeUndefined();
    expect(p.environment).toBe('development');
    expect(eas.submit[E2E_PROFILE]).toBeUndefined();
  });

  it('e2e names the build switches plus EXPO_PUBLIC_E2E=1, with the development app env and servers off', () => {
    const env = eas.build[E2E_PROFILE].env ?? {};
    expect(Object.keys(env).sort()).toEqual([...PROFILE_VARIABLES, ...NON_ALPHA_ONLY_VARIABLES, 'EXPO_PUBLIC_E2E'].sort());
    expect(env.EXPO_PUBLIC_E2E).toBe('1');
    expect(env.EXPO_PUBLIC_ACCOUNT_DELETION).toBe('on'); // the Delete account row stays as it was in the simulator build (founder, 30 Oct 2026)
    expect(env[KEY]).toBe('development');
    expect(env.EXPO_PUBLIC_SERVER_FEATURES).toBe('off');
    for (const k of FROM_EAS_ONLY) expect(env[k], k).toBeUndefined();
  });

  it('only the e2e profile sets EXPO_PUBLIC_E2E', () => {
    const setting = Object.entries(eas.build).filter(([, p]) => p.env?.EXPO_PUBLIC_E2E !== undefined).map(([n]) => n);
    expect(setting).toEqual([E2E_PROFILE]);
  });

  it('app.config.ts builds the e2e profile on EAS, on the .dev bundle id the drill guard expects', () => {
    expect(configForProfile(E2E_PROFILE, { easBuild: true }).ios?.bundleIdentifier).toBe(`${bundleId()}.dev`);
  });

  for (const name of ['preview', 'production', 'testflight']) {
    it(`app.config.ts refuses ${name} with EXPO_PUBLIC_E2E=1, on EAS and locally (B-9)`, () => {
      expect(() => configForProfile(name, { easBuild: true, extra: { EXPO_PUBLIC_E2E: '1' } })).toThrow(/B-9/);
      expect(() => configForProfile(name, { extra: { EXPO_PUBLIC_E2E: '1' } })).toThrow(/B-9/);
    });
  }

  it('app.config.ts refuses EXPO_PUBLIC_E2E=1 in an EAS build of any profile but e2e, even with the development app env', () => {
    expect(() => configForProfile('development', { easBuild: true, extra: { EXPO_PUBLIC_E2E: '1' } })).toThrow(/only the e2e profile/);
  });

  it('a local development build may carry the seams (the kill harness builds the simulator app on the runner)', () => {
    expect(configForProfile('development', { extra: { EXPO_PUBLIC_E2E: '1' } }).ios?.bundleIdentifier).toBe(`${bundleId()}.dev`);
  });

  it('e2eRefusal: only the exact value 1 turns the seams on, so only 1 is refused', () => {
    expect(e2eRefusal({ e2e: undefined, appEnv: 'production' })).toBeNull();
    expect(e2eRefusal({ e2e: 'true', appEnv: 'production' })).toBeNull();
    expect(e2eRefusal({ e2e: '0', appEnv: 'preview', easBuildProfile: 'testflight' })).toBeNull();
    expect(e2eRefusal({ e2e: ' 1 ', appEnv: 'preview' })).toMatch(/EXPO_PUBLIC_APP_ENV=preview/);
    expect(e2eRefusal({ e2e: '1', appEnv: 'development', easBuildProfile: 'e2e' })).toBeNull();
    expect(e2eRefusal({ e2e: '1', appEnv: 'development', easBuildProfile: '' })).toBeNull();
  });
});

/**
 * Evaluates the iOS config the way `expo config --type introspect` does, which is what EAS capability sync reads
 * (eas-cli 24.10.0 build/project/ios/entitlements.js): getPrebuildConfigAsync applies app.config.ts and every config
 * plugin (listed and auto-applied), then compileModsAsync runs their mods in introspect mode against Expo's built-in
 * templates (no ios/ folder is read or written). `extra` adds variables on top of the profile's env.
 */
const prebuildRequire = createRequire(path.join(ROOT, 'package.json'));
const { getPrebuildConfigAsync } = createRequire(prebuildRequire.resolve('@expo/cli/package.json'))('@expo/prebuild-config');
const { compileModsAsync } = prebuildRequire('expo/config-plugins');

async function introspectedIos(name: string, extra: Record<string, string> = {}): Promise<{ entitlements?: Record<string, unknown>; infoPlist?: Record<string, unknown> }> {
  const names = [...PROFILE_VARIABLES, ...ALPHA_ONLY_VARIABLES, ...NON_ALPHA_ONLY_VARIABLES, ...MEDIA_PHASE_VARIABLES, ...STORE_ONLY_VARIABLES, ...FROM_EAS_ONLY, 'EXPO_PUBLIC_E2E', 'EAS_BUILD_PROFILE'];
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    for (const k of names) delete process.env[k];
    for (const [k, v] of Object.entries({ ...(easFile.build[name]?.env ?? {}), ...extra })) process.env[k] = v;
    const { exp } = await getPrebuildConfigAsync(ROOT, { platforms: ['ios'] });
    const out = await compileModsAsync(exp, { projectRoot: ROOT, introspect: true, platforms: ['ios'], assertMissingModProviders: false, ignoreExistingNativeFiles: true });
    return out.ios ?? {};
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('no remote push in any build (docs/ops/RELEASE.md section 4)', () => {
  // expo-notifications' automatic plugin writes aps-environment; app.config.ts removes it. introspectedIos evaluates
  // the config the way EAS capability sync reads it, so the removal is guarded under npm test, not only by the
  // preflight's prebuild.
  async function introspectedEntitlements(name: string): Promise<Record<string, unknown>> {
    return (await introspectedIos(name)).entitlements ?? {};
  }

  for (const name of Object.keys(easFile.build)) {
    // The store build (production, servers off) has no sign-in, so it also carries neither sign-in entitlement
    // (guideline 2.5.19; app.config.ts signInCapable; test/store-sign-in-capabilities.test.ts). Every other build keeps them.
    const store = name === 'production' && String(easFile.build[name]?.env?.EXPO_PUBLIC_SERVER_FEATURES ?? '').toLowerCase() !== 'on';
    it(`${name}: the introspected entitlements carry no aps-environment and keep ${store ? 'only data protection' : 'the other three'}`, async () => {
      const ent = await introspectedEntitlements(name);
      const expected = store ? [DATA_PROTECTION_KEY] : ['com.apple.developer.applesignin', 'com.apple.developer.associated-domains', DATA_PROTECTION_KEY];
      expect(Object.keys(ent).sort(), name).toEqual(expected.sort());
      expect(ent[DATA_PROTECTION_KEY]).toBe(DATA_PROTECTION_CLASS);
      if (!store) expect(ent['com.apple.developer.associated-domains']).toEqual([`applinks:${brand.publisher.domain}`]);
    }, 60_000);
  }

  it('eas.json turns off eas-cli\'s push setup question, so an interactive build never offers to make a push key', () => {
    expect(easFile.cli.promptToConfigurePushNotifications).toBe(false);
  });
});

describe('Info.plist keys are an allowlist in every build (BL-2131, LEGAL-REQ-007, D-065)', () => {
  // Reads the introspected Info.plist (introspectedIos above): app.config.ts ios.infoPlist plus every config plugin's
  // withInfoPlist mod, applied to Expo's built-in Info.plist template (@expo/config-plugins withIosBaseMods
  // getInfoPlistTemplate). It is not the plist inside a built .ipa: the template used by `expo prebuild`, build
  // phases (see expo-dev-launcher below) and pods can still differ from it. A key missing here is a reviewed change:
  // add it with the line or plugin that writes it, and for a purpose string (*UsageDescription) get counsel's read
  // of the copy first (LEGAL-REQ-007).
  const TEMPLATE = "Expo's Info.plist template (@expo/config-plugins withIosBaseMods)";
  const INFO_PLIST_ALLOWLIST: Record<string, string> = {
    CFBundleDevelopmentRegion: TEMPLATE,
    CFBundleExecutable: TEMPLATE,
    CFBundleIdentifier: TEMPLATE,
    CFBundleName: TEMPLATE,
    CFBundlePackageType: TEMPLATE,
    CFBundleInfoDictionaryVersion: TEMPLATE,
    CFBundleSignature: TEMPLATE,
    LSMinimumSystemVersion: TEMPLATE,
    LSRequiresIPhoneOS: TEMPLATE,
    NSAppTransportSecurity: TEMPLATE,
    UIRequiredDeviceCapabilities: TEMPLATE,
    UIViewControllerBasedStatusBarAppearance: TEMPLATE,
    UIStatusBarStyle: TEMPLATE,
    UILaunchStoryboardName: `${TEMPLATE}; expo-splash-screen`,
    CADisableMinimumFrameDurationOnPhone: `app.config.ts ios.infoPlist (also in ${TEMPLATE})`,
    LSApplicationQueriesSchemes: 'app.config.ts ios.infoPlist (tel and mailto for the crisis lines and Write to us)',
    CFBundleShortVersionString: 'Expo base mod withVersion (version.json through app.config.ts version)',
    CFBundleVersion: 'Expo base mod withBuildNumber (EAS remote versioning sets the real number)',
    ITSAppUsesNonExemptEncryption: 'Expo base mod withUsesNonExemptEncryption (app.config.ts ios.config.usesNonExemptEncryption)',
    RCTMetroPort: 'Expo base mod withDevServer',
    CFBundleURLTypes: 'Expo base mod withScheme (app.config.ts scheme, bundle id); expo-dev-client adds exp+<slug>; @react-native-google-signin/google-signin adds its URL scheme when the iOS client id is set',
    UIRequiresFullScreen: 'Expo base mod withRequiresFullScreen',
    UISupportedInterfaceOrientations: 'Expo base mod withOrientation (app.config.ts orientation)',
    CFBundleDisplayName: 'Expo base mod withDisplayName (app.config.ts name)',
    CFBundleAllowMixedLocalizations: 'Expo base mod withLocales; expo-apple-authentication',
    UIUserInterfaceStyle: 'expo-system-ui (app.config.ts userInterfaceStyle)',
    RCTRootViewBackgroundColor: 'expo-system-ui (app.config.ts backgroundColor)',
    UIAppFonts: 'expo-font plugin in app.config.ts (packages/design-tokens/fonts)',
    NSUserActivityTypes: 'expo-router plugin',
    NSBonjourServices: 'expo-dev-launcher (auto-applied with expo-dev-client); its build phase strips _expo._tcp from non-Debug builds',
    // Purpose strings: every one is also pinned in PURPOSE_STRINGS below.
    NSMicrophoneUsageDescription: 'expo-audio plugin in app.config.ts (microphonePermission, permissionCopy.microphone)',
    NSFaceIDUsageDescription: 'expo-local-authentication plugin in app.config.ts (faceIDPermission, permissionCopy.faceId; text still a draft pending counsel, and LEGAL-REQ-007 names only the microphone: privacy labels doc section 5, F17 Q3)',
    NSLocalNetworkUsageDescription: 'expo-dev-launcher (auto-applied with expo-dev-client); its build phase strips the dev-launcher text from non-Debug builds',
  };
  const PURPOSE_STRINGS = ['NSFaceIDUsageDescription', 'NSLocalNetworkUsageDescription', 'NSMicrophoneUsageDescription'];

  // The five builds BL-2131 names, plus e2e (every eas.json profile). Production is checked with servers off (the
  // store build, which drops sign-in) and with servers on, whichever eas.json writes today.
  const CASES: ReadonlyArray<{ label: string; profile: string; extra?: Record<string, string> }> = [
    { label: 'development', profile: 'development' },
    { label: 'e2e', profile: 'e2e' },
    { label: 'preview', profile: 'preview' },
    { label: 'testflight', profile: 'testflight' },
    { label: 'production, servers off', profile: 'production', extra: { EXPO_PUBLIC_SERVER_FEATURES: 'off' } },
    { label: 'production, servers on', profile: 'production', extra: { EXPO_PUBLIC_SERVER_FEATURES: 'on' } },
  ];

  it('covers every eas.json build profile', () => {
    expect([...new Set(CASES.map((c) => c.profile))].sort()).toEqual(Object.keys(easFile.build).sort());
  });

  for (const { label, profile, extra } of CASES) {
    it(`${label}: every introspected Info.plist key is on the allowlist, and the purpose strings are exactly the three named`, async () => {
      const plist = (await introspectedIos(profile, extra)).infoPlist ?? {};
      const keys = Object.keys(plist).sort();
      expect(keys.length, label).toBeGreaterThan(0);
      expect(keys.filter((k) => !Object.hasOwn(INFO_PLIST_ALLOWLIST, k)), `${label}: Info.plist keys not on the allowlist`).toEqual([]);
      expect(keys.filter((k) => k.endsWith('UsageDescription')), label).toEqual(PURPOSE_STRINGS);
      expect(plist.LSApplicationQueriesSchemes, label).toEqual(['tel', 'mailto']);
      // The purpose strings are the approved copy, not a plugin default ("Allow $(PRODUCT_NAME) to use Face ID").
      expect(plist.NSMicrophoneUsageDescription, label).toBe(permissionCopy.microphone.replace('{app}', brand.name));
      expect(plist.NSFaceIDUsageDescription, label).toBe(permissionCopy.faceId.replace('{app}', brand.name));
      // expo-dev-launcher's Release build phase removes NSLocalNetworkUsageDescription only while its text holds
      // "Expo Dev Launcher", and removes only the _expo._tcp service. Any other value would reach the store build.
      expect(String(plist.NSLocalNetworkUsageDescription), label).toContain('Expo Dev Launcher');
      expect(plist.NSBonjourServices, label).toEqual(['_expo._tcp']);
    }, 60_000);
  }

  it('every uploadable build is a Release build, so the dev-launcher strip runs', () => {
    // The strip phase runs only when the configuration is not Debug. EAS (@expo/build-tools resolveBuildConfiguration)
    // uses ios.buildConfiguration when set, else Debug when developmentClient is on, else Release, after following
    // `extends`. So resolve each profile the same way.
    type Profile = { extends?: string; distribution?: string; developmentClient?: boolean; ios?: { buildConfiguration?: string; developmentClient?: boolean } };
    const profiles = easFile.build as Record<string, Profile>;
    const resolve = (name: string, seen: string[] = []): Profile => {
      expect(seen, `eas.json extends loop at ${name}`).not.toContain(name);
      const own = profiles[name] ?? {};
      const base = own.extends ? resolve(own.extends, [...seen, name]) : {};
      return { ...base, ...own, ios: { ...(base.ios ?? {}), ...(own.ios ?? {}) } };
    };
    // The uploadable builds are every profile whose resolved distribution is not internal (EAS defaults to store), so a
    // new store profile is checked here without anyone adding it to a list.
    const uploadable = Object.keys(profiles).filter((name) => (resolve(name).distribution ?? 'store') !== 'internal');
    expect(uploadable, 'production is always uploadable, so an empty or broken list cannot pass').toContain('production');
    for (const name of uploadable) {
      const p = resolve(name);
      const devClient = p.ios?.developmentClient ?? p.developmentClient ?? false;
      expect(p.ios?.buildConfiguration ?? (devClient ? 'Debug' : 'Release'), name).toBe('Release');
    }
  });
});

describe('.env.development', () => {
  it('sets development and nothing else (the server-features and analytics switches may only be off; the Delete account switch is never written here)', () => {
    const lines = fs
      .readFileSync(path.join(ROOT, '.env.development'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      // Co-parent coming soon (v1.0 on-device only) adds this one line, and only ever as off.
      .filter((l) => l !== 'EXPO_PUBLIC_SERVER_FEATURES=off')
      // v1.0 collects no data (D-088, 15 Oct): the analytics switch, and only ever as off.
      .filter((l) => l !== 'EXPO_PUBLIC_ANALYTICS=off');
    expect(lines).toEqual([`${KEY}=development`]);
  });
});
