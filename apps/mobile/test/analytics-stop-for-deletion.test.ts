/// <reference types="node" />
/**
 * Review B Should 1 at caa16064 on #2307 (DELETION spec 2.6.1 step 7, "Analytics opt-out takes effect immediately"):
 * when a Delete account request went through but its answer landed after the session moved, the phone still stops
 * analytics at once with `stopAnalyticsForDeletion`. Consent and the ids are the phone's settings, not an account's.
 * The stop is quiet: no consent act reaches the recorder (it would be filed under whoever is signed in now, perhaps
 * another account), and a choice the person never made stays unmade. Runs the real module over an in-memory settings
 * table. Fictional family "Asha" only (no family data here).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ settings: new Map<string, string>(), n: 0 }));

vi.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++h.n).padStart(12, '0')}` }));
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));
vi.mock('@/lib/auth/auth-store', () => ({ currentAuthUserId: () => null }));
vi.mock('@/lib/capabilities', () => ({
  analyticsEnabled: () => false,
  capabilities: { analytics: false },
  postHogKeyForBuild: () => '',
}));
vi.mock('@/lib/store', () => ({
  getSetting: (k: string) => h.settings.get(k) ?? null,
  setSetting: (k: string, v: string) => void h.settings.set(k, v),
  deleteSetting: (k: string) => void h.settings.delete(k),
  listChildren: () => [],
  listEntriesForChild: () => [],
  subscribe: () => () => undefined,
}));
vi.mock('../src/lib/analytics/forget-retired', () => ({ makeForgetRetiredId: () => undefined }));
vi.mock('../src/lib/analytics/internal-tester', () => ({ analyticsBuildOptions: () => ({}) }));

type Module = typeof import('../src/lib/analytics');

async function fresh(): Promise<Module> {
  vi.resetModules();
  h.settings.clear();
  return import('../src/lib/analytics');
}

describe('[review B Should 1 at caa16064 on #2307] stopAnalyticsForDeletion stops analytics on the phone, quietly', () => {
  let m: Module;
  const recorder = vi.fn();
  const listener = vi.fn();

  beforeEach(async () => {
    m = await fresh();
    recorder.mockClear();
    listener.mockClear();
    m.setAnalyticsConsentRecorder(recorder);
    m.subscribeConsent(listener);
  });

  it('a yes on this phone becomes off at once, with no consent act filed', async () => {
    await m.analytics.grant();
    expect(m.analyticsConsent()).toBe('granted');
    await m.stopAnalyticsForDeletion();
    expect(m.analyticsConsent()).toBe('denied');
    // withdrawAnalytics would file a `withdraw`; a registered recorder would put it under the account now signed in.
    expect(recorder).not.toHaveBeenCalled();
    // The Privacy switch and anything else that follows consent hear the change.
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a choice never made stays unmade: the next ask is not answered for the person', async () => {
    expect(m.analyticsConsent()).toBe('unknown');
    await m.stopAnalyticsForDeletion();
    expect(m.analyticsConsent()).toBe('unknown');
    expect(recorder).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });
});
