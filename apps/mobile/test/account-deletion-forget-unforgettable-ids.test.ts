/**
 * BL-2288 (follow-up to FU-5a and BL-2239): account deletion wipes the stored analytics ids on the phone even when none
 * of them is one the server could forget. `allIds()` names only UUIDs, so a phone whose ids are all malformed got an
 * empty list, `forgetAnalytics` returned 'nothing' and dropped the retry flag, and the strings stayed on the phone with
 * nothing left to try again. Real store, fake server that applies the function's own request rules. No family data.
 */
import { parseAnalyticsForgetRequest } from '@scribe/api';
import { createAnalytics, memoryStorage, recordingProvider, STORAGE_KEYS } from '@scribe/analytics';
import { describe, expect, it } from 'vitest';
import { FORGET_PENDING_KEY, forgetAnalytics, retryForget, type AnalyticsIds, type DeletionClient, type FlagStore } from '../src/lib/account-deletion/api';

const act = JSON.stringify([{ action: 'withdraw', version: '1.0', surface: 'settings', client_recorded_at: '2026-11-01T10:00:00.000Z' }]);
const meta = JSON.stringify({ version: '1.0', decided_at: '2026-11-01T10:00:00.000Z' });

function flagsMap(initial: Record<string, string> = {}): FlagStore & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

function server(): { client: DeletionClient; bodies: string[][] } {
  const bodies: string[][] = [];
  const client = {
    functions: {
      invoke: async (_name: string, o: { body: { ids: string[]; reason: string } }) => {
        bodies.push(o.body.ids);
        return parseAnalyticsForgetRequest(o.body) ? { data: { ok: true }, error: null } : { data: null, error: new Error('bad_request') };
      },
    },
  } as unknown as DeletionClient;
  return { client, bodies };
}

async function phone(stored: Record<string, string>) {
  const storage = memoryStorage(stored);
  const analytics = createAnalytics({ provider: recordingProvider(), storage, randomId: () => 'abcdef00-0000-4000-8000-000000000099', flushIntervalMs: 0 });
  await analytics.init();
  let wipes = 0;
  const ids: AnalyticsIds = {
    ids: () => analytics.analyticsIds(),
    forget: () => {
      wipes++;
      return analytics.forgetIds();
    },
    forgetSome: (x) => analytics.forgetSomeIds(x),
    holdsIds: () => analytics.holdsAnalyticsIds(),
  };
  return { storage, ids, wipes: () => wipes };
}

describe('BL-2288: a deletion whose stored ids are all unforgettable still wipes them on the phone', () => {
  it('a phone holding only not-an-id ends with no stored id, makes no forget call and keeps no flag', async () => {
    const p = await phone({ [STORAGE_KEYS.consent]: 'denied', [STORAGE_KEYS.retired]: JSON.stringify(['not-an-id']) });
    const s = server();
    const flags = flagsMap({ [FORGET_PENDING_KEY]: 'account_deletion' });
    expect(await retryForget(s.client, p.ids, flags, 'k')).toBe('nothing');
    expect(s.bodies).toEqual([]);
    expect(flags.map.has(FORGET_PENDING_KEY)).toBe(false);
    expect(p.storage.dump()[STORAGE_KEYS.retired]).toBeUndefined();
    expect(p.storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
  });

  it('a malformed current id goes too, with what the done path wipes (pending acts, disclosure, consent meta)', async () => {
    const p = await phone({
      [STORAGE_KEYS.consent]: 'granted',
      [STORAGE_KEYS.id]: 'not-an-id',
      [STORAGE_KEYS.retired]: JSON.stringify(['', 'also-not-an-id']),
      [STORAGE_KEYS.pendingActs]: act,
      [STORAGE_KEYS.disclosure]: '1',
      [STORAGE_KEYS.consentMeta]: meta,
    });
    const s = server();
    const flags = flagsMap();
    expect(await forgetAnalytics(s.client, p.ids, flags, 'account_deletion', 'k')).toBe('nothing');
    expect(s.bodies).toEqual([]);
    expect(p.wipes()).toBe(1);
    expect(flags.map.has(FORGET_PENDING_KEY)).toBe(false);
    const left = p.storage.dump();
    for (const k of [STORAGE_KEYS.id, STORAGE_KEYS.retired, STORAGE_KEYS.pendingActs, STORAGE_KEYS.disclosure, STORAGE_KEYS.consentMeta]) {
      expect(left[k]).toBeUndefined();
    }
    expect(left[STORAGE_KEYS.consent]).toBe('denied');
  });

  it('a phone that never held an id is left as it is: no call, no wipe, its disclosure and consent meta kept', async () => {
    const stored = { [STORAGE_KEYS.consent]: 'denied', [STORAGE_KEYS.disclosure]: '1', [STORAGE_KEYS.consentMeta]: meta, [STORAGE_KEYS.pendingActs]: act };
    const p = await phone(stored);
    const s = server();
    const flags = flagsMap({ [FORGET_PENDING_KEY]: 'device_after_deletion' });
    expect(await retryForget(s.client, p.ids, flags, 'k')).toBe('nothing');
    expect(s.bodies).toEqual([]);
    expect(p.wipes()).toBe(0);
    expect(flags.map.has(FORGET_PENDING_KEY)).toBe(false);
    expect(p.storage.dump()).toEqual(stored);
  });

  it('a wipe that fails keeps the flag, so a later open tries again', async () => {
    const p = await phone({ [STORAGE_KEYS.retired]: JSON.stringify(['not-an-id']) });
    const ids: AnalyticsIds = { ...p.ids, forget: () => Promise.reject(new Error('storage')) };
    const flags = flagsMap();
    expect(await forgetAnalytics(server().client, ids, flags, 'account_deletion', 'k')).toBe('pending');
    expect(flags.map.get(FORGET_PENDING_KEY)).toBe('account_deletion');
    expect(await retryForget(server().client, p.ids, flags, 'k2')).toBe('nothing');
    expect(flags.map.has(FORGET_PENDING_KEY)).toBe(false);
    expect(p.storage.dump()[STORAGE_KEYS.retired]).toBeUndefined();
  });
});
