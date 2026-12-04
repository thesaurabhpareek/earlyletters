/**
 * ER-A04 (BL-1239): the anonymous install id. Minted only when asked (the gate allows an event), never before;
 * retired on off; a new one on a later on; the 21st retired id is forgotten on the server before it leaves the list.
 * Fictional family Asha only: no event data is involved.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConsentStore, FORGETTABLE_ID_RE, MAX_FORGET_BATCH, MAX_RETIRED_IDS, STORAGE_KEYS, createAnalytics, memoryStorage, recordingProvider } from '../src';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function ids() {
  let n = 0;
  return () => uuid(++n);
}
const hexId = (n: number) => `abcdef00-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UUID_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('install id (ER-A04)', () => {
  it('is not minted by loading, by asking for status, or by an ask_first person who has not said yes', async () => {
    const storage = memoryStorage();
    const provider = recordingProvider();
    const analytics = createAnalytics({ provider, storage, randomId: ids(), flushIntervalMs: 0 });
    await analytics.init();
    expect(analytics.track('screen_view', { route: 'family' })).toBe('dropped_no_consent');
    await analytics.flush();
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
    expect(analytics.analyticsIds()).toEqual([]);
    expect(provider.calls.map((c) => c.method)).not.toContain('identify');
  });

  it('is minted on the first ensureId call, as a lowercase id, and kept until it is retired', async () => {
    const storage = memoryStorage();
    const store = new ConsentStore(storage, () => uuid(7).toUpperCase());
    await store.load();
    expect(store.id).toBeNull();
    const id = store.ensureId();
    expect(id).toMatch(UUID_LOWER);
    expect(store.ensureId()).toBe(id);
    await store.settled();
    expect(storage.dump()[STORAGE_KEYS.id]).toBe(id);
    expect(store.id).toBe(id);
  });

  it('survives a restart when it was minted without a yes, and a yes keeps it instead of orphaning it', async () => {
    const storage = memoryStorage();
    const first = new ConsentStore(storage, ids());
    await first.load();
    const id = first.ensureId();
    await first.settled();

    const second = new ConsentStore(storage, ids());
    const snap = await second.load();
    expect(snap.status).toBe('unknown');
    expect(second.id).toBe(id);
    expect(await second.grant()).toBe(id);
    expect(second.allIds()).toEqual([id]);
  });

  it('is retired on off: no live id, kept only for deletion, and not stored as the live id', async () => {
    const storage = memoryStorage();
    const store = new ConsentStore(storage, ids());
    await store.load();
    const id = store.ensureId();
    await store.settled();
    await store.revoke();
    expect(store.id).toBeNull();
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
    expect(store.allIds()).toEqual([id]);
    // A restart in the off state does not bring the id back.
    const again = new ConsentStore(storage, ids());
    await again.load();
    expect(again.id).toBeNull();
  });

  it('gets a new id on a later on, and the old id is never the live one again', async () => {
    const store = new ConsentStore(memoryStorage(), ids());
    await store.load();
    const first = store.ensureId();
    await store.revoke();
    const second = store.ensureId();
    expect(second).not.toBe(first);
    expect(store.allIds()).toEqual([second, first]);
  });

  // A storage whose write of the id key lands late (~30 ms), like a slow disk. The plain
  // memoryStorage completes writes in order, so it cannot show a missing await.
  function slowIdStorage() {
    const base = memoryStorage();
    return {
      ...base,
      set: async (k: string, v: string) => {
        if (k === STORAGE_KEYS.id) await new Promise((r) => setTimeout(r, 30));
        await base.set(k, v);
      },
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 80));

  it('an off straight after a mint still removes the id from storage (the slow write is awaited first)', async () => {
    const storage = slowIdStorage();
    const store = new ConsentStore(storage, ids());
    await store.load();
    store.ensureId();
    await store.revoke();
    await settle();
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
  });

  it('an Erase straight after a mint still removes the id from storage (the slow write is awaited first)', async () => {
    const storage = slowIdStorage();
    const store = new ConsentStore(storage, ids());
    await store.load();
    store.ensureId();
    await store.forgetAllIds();
    await settle();
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
  });

  it('a storage write that fails is visible to the caller, so it can refuse to send that id', async () => {
    const storage = { ...memoryStorage(), set: () => Promise.reject(new Error('disk')) };
    const store = new ConsentStore(storage, ids());
    await store.load();
    store.ensureId();
    await expect(store.settled()).rejects.toThrow();
  });
});

describe('retired ids past the cap (ER-A04)', () => {
  async function toggled(times: number, forgetRetired?: (ids: string[]) => boolean | Promise<boolean>) {
    const storage = memoryStorage();
    const store = new ConsentStore(storage, ids(), { forgetRetired });
    await store.load();
    const minted: string[] = [];
    for (let i = 0; i < times; i++) {
      minted.push(store.ensureId());
      await store.revoke();
    }
    return { store, storage, minted };
  }

  it('keeps 20 with no call up to the cap', async () => {
    const calls: string[] = [];
    const { store } = await toggled(MAX_RETIRED_IDS, (ids) => (calls.push(...ids), true));
    await store.settleRetired();
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS);
    expect(calls).toEqual([]);
  });

  it('the 21st toggle asks to forget the oldest id first, and removes it only once acknowledged', async () => {
    const order: string[] = [];
    let listAtCall: string[] = [];
    const holder: { store?: ConsentStore } = {};
    const { store, minted } = await toggled(MAX_RETIRED_IDS + 1, (ids) => {
      order.push(...ids);
      listAtCall = holder.store?.allIds() ?? [];
      return true;
    }).then((r) => ((holder.store = r.store), r));
    expect(order).toEqual([]);
    await store.settleRetired();
    expect(order).toEqual([minted[0]]);
    expect(listAtCall).toContain(minted[0]);
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS);
    expect(store.allIds()).not.toContain(minted[0]);
  });

  it('keeps the oldest id when the call is refused, throws or rejects, and tries it again next time', async () => {
    for (const answer of [() => false, () => { throw new Error('offline'); }, () => Promise.reject(new Error('offline'))]) {
      const { store, storage, minted } = await toggled(MAX_RETIRED_IDS + 1, answer as () => boolean);
      await store.settleRetired();
      expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS + 1);
      expect(store.allIds()).toContain(minted[0]);
      expect(JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string)).toContain(minted[0]);
    }
    const retry: string[] = [];
    let up = false;
    const { store, minted } = await toggled(MAX_RETIRED_IDS + 1, (ids) => (retry.push(...ids), up));
    await store.settleRetired();
    up = true;
    await store.settleRetired();
    expect(retry).toEqual([minted[0], minted[0]]);
    expect(store.allIds()).not.toContain(minted[0]);
  });

  it('BL-2163: N overflow ids make one call with all of them, oldest first, and a 202 clears them', async () => {
    const calls: string[][] = [];
    const { store, minted } = await toggled(MAX_RETIRED_IDS + 5, (ids) => (calls.push(ids), true));
    await store.settleRetired();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual([minted[4], minted[3], minted[2], minted[1], minted[0]]);
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS);
  });

  it('BL-2163: a refusal (a 429 is one) keeps every id and ends the loop after one call', async () => {
    const calls: string[][] = [];
    const { store, storage } = await toggled(MAX_RETIRED_IDS + 5, (ids) => (calls.push(ids), false));
    await store.settleRetired();
    expect(calls).toHaveLength(1);
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS + 5);
    expect(JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string)).toHaveLength(MAX_RETIRED_IDS + 5);
  });

  it('BL-2163: no call carries more than 21 ids; the rest follow in a second call, and a failure there keeps them', async () => {
    const calls: string[][] = [];
    const { store } = await toggled(MAX_RETIRED_IDS + MAX_FORGET_BATCH + 4, (ids) => (calls.push(ids), calls.length === 1));
    await store.settleRetired();
    expect(calls.map((c) => c.length)).toEqual([MAX_FORGET_BATCH, 4]);
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS + 4);
  });

  it('BL-2239: a repeated id (upper and lower case) and a non-UUID id are dropped from storage, and the one call carries only clean ids', async () => {
    // Newest first, as revoke writes it: 20 kept ids, then 3 overflow ids, with a repeat and a malformed id among them.
    // Hex letters in every id, so the upper-case copy really differs from the lower-case one.
    const good = Array.from({ length: MAX_RETIRED_IDS + 3 }, (_, i) => hexId(i + 1));
    const stored = [...good.slice(0, 5), good[2].toUpperCase(), ...good.slice(5, MAX_RETIRED_IDS), 'asha-not-a-uuid', ...good.slice(MAX_RETIRED_IDS)];
    const storage = memoryStorage({ [STORAGE_KEYS.consent]: 'denied', [STORAGE_KEYS.retired]: JSON.stringify(stored) });
    const calls: string[][] = [];
    const counts: unknown[] = [];
    const store = new ConsentStore(storage, ids(), {
      forgetRetired: (batch) => (calls.push(batch), true),
      onRetiredCleaned: (c) => counts.push(c),
    });
    await store.load();
    await store.settleRetired();
    expect(calls).toEqual([good.slice(MAX_RETIRED_IDS)]);
    const after = JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string) as string[];
    expect(after).toEqual(good.slice(0, MAX_RETIRED_IDS));
    expect(after).not.toContain(good[2].toUpperCase());
    expect(after).not.toContain('asha-not-a-uuid');
    // Counts only: nothing that reaches the log hook is an id.
    expect(counts).toEqual([{ duplicates: 1, malformed: 1 }]);
  });

  it('BL-2239: the cleaned list is written back even when the call is refused, so the next batch is clean', async () => {
    const good = Array.from({ length: MAX_RETIRED_IDS + 1 }, (_, i) => hexId(i + 1));
    const stored = [good[0], good[0].toUpperCase(), ...good.slice(1), '42'];
    const storage = memoryStorage({ [STORAGE_KEYS.retired]: JSON.stringify(stored) });
    const calls: string[][] = [];
    const store = new ConsentStore(storage, ids(), { forgetRetired: (batch) => (calls.push(batch), false) });
    await store.load();
    await store.settleRetired();
    expect(calls).toEqual([[good[MAX_RETIRED_IDS]]]);
    expect(JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string)).toEqual(good);
  });

  it('BL-2239: the id check is the analytics-forget contract one (packages/api and the function)', () => {
    const api = readFileSync(new URL('../../api/src/analytics-forget.ts', import.meta.url), 'utf8');
    const fn = readFileSync(new URL('../../../supabase/functions/analytics-forget/handler.ts', import.meta.url), 'utf8');
    const line = `const UUID_RE = ${FORGETTABLE_ID_RE.toString()};`;
    expect(api).toContain(line);
    expect(fn).toContain(line);
  });

  it('never drops an id when there is no forget callback at all', async () => {
    const { store, minted } = await toggled(MAX_RETIRED_IDS + 3);
    await store.settleRetired();
    expect(store.allIds()).toHaveLength(MAX_RETIRED_IDS + 3);
    expect(store.allIds()).toContain(minted[0]);
  });

  it('through the client: the off finishes first, then the oldest id is forgotten', async () => {
    const calls: string[] = [];
    const provider = recordingProvider();
    const analytics = createAnalytics({
      provider,
      randomId: ids(),
      flushIntervalMs: 0,
      forgetRetiredId: () => {
        calls.push(`forget:${provider.calls.map((c) => c.method).at(-1)}`);
        return true;
      },
    });
    await analytics.init();
    for (let i = 0; i < MAX_RETIRED_IDS + 1; i++) {
      await analytics.grant();
      await analytics.revoke();
    }
    expect(calls).toEqual(['forget:reset']);
    expect(analytics.analyticsIds()).toHaveLength(MAX_RETIRED_IDS);
  });
});

describe('forgetSomeIds keeps what was not acknowledged', () => {
  it('removes only the named retired ids and leaves the rest in storage', async () => {
    const storage = memoryStorage({ [STORAGE_KEYS.retired]: JSON.stringify([uuid(1), uuid(2), uuid(3)]) });
    const store = new ConsentStore(storage, ids());
    await store.load();
    await store.forgetSomeIds([uuid(1), uuid(3)]);
    expect(store.allIds()).toEqual([uuid(2)]);
    expect(JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string)).toEqual([uuid(2)]);
  });

  it('FU-5a: an acknowledged id leaves in every case it is stored in, so no copy of it is sent again', async () => {
    const storage = memoryStorage({ [STORAGE_KEYS.retired]: JSON.stringify([hexId(1), hexId(1).toUpperCase(), hexId(2)]) });
    const store = new ConsentStore(storage, ids());
    await store.load();
    await store.forgetSomeIds([hexId(1)]);
    expect(store.allIds()).toEqual([hexId(2)]);
    expect(JSON.parse(storage.dump()[STORAGE_KEYS.retired] as string)).toEqual([hexId(2)]);
  });

  it('BL-2288: a current id stored in upper case leaves when the server acknowledged it in lower case', async () => {
    const storage = memoryStorage({
      [STORAGE_KEYS.consent]: 'granted',
      [STORAGE_KEYS.id]: hexId(1).toUpperCase(),
      [STORAGE_KEYS.retired]: JSON.stringify([hexId(2), hexId(3)]),
    });
    const store = new ConsentStore(storage, ids());
    await store.load();
    // A partial acknowledgement: the first batch named the current id and one retired id; the last batch failed.
    await store.forgetSomeIds([hexId(1), hexId(2)]);
    expect(store.id).toBeNull();
    expect(store.status).toBe('denied');
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
    expect(storage.dump()[STORAGE_KEYS.consent]).toBe('denied');
    // The retry names only what the server has not acknowledged.
    expect(store.allIds()).toEqual([hexId(3)]);
  });
});

describe('BL-2288: holdsIds sees every stored id, forgettable or not', () => {
  const holds = async (stored: Record<string, string>) => {
    const store = new ConsentStore(memoryStorage(stored), ids());
    await store.load();
    return { names: store.allIds(), holds: await store.holdsIds() };
  };

  it('is true for malformed ids that allIds leaves out, current or retired', async () => {
    expect(await holds({ [STORAGE_KEYS.retired]: JSON.stringify(['not-an-id']) })).toEqual({ names: [], holds: true });
    expect(await holds({ [STORAGE_KEYS.consent]: 'granted', [STORAGE_KEYS.id]: 'not-an-id' })).toEqual({ names: [], holds: true });
    // After a no, load keeps a stored current id out of memory; it is still on the phone.
    expect(await holds({ [STORAGE_KEYS.consent]: 'denied', [STORAGE_KEYS.id]: 'not-an-id' })).toEqual({ names: [], holds: true });
    // A damaged retired row is still stored under the ids' key.
    expect(await holds({ [STORAGE_KEYS.retired]: '{not json' })).toEqual({ names: [], holds: true });
    expect(await holds({ [STORAGE_KEYS.retired]: '{}' })).toEqual({ names: [], holds: true });
  });

  it('is false for a phone that holds no id at all', async () => {
    expect(await holds({})).toEqual({ names: [], holds: false });
    expect(await holds({ [STORAGE_KEYS.consent]: 'denied', [STORAGE_KEYS.retired]: '[]', [STORAGE_KEYS.disclosure]: '1' })).toEqual({ names: [], holds: false });
  });

  it('is true while a good id is stored, and false once forgetAllIds has run', async () => {
    const storage = memoryStorage({ [STORAGE_KEYS.retired]: JSON.stringify([hexId(1), 'not-an-id']) });
    const analytics = createAnalytics({ provider: recordingProvider(), storage, randomId: ids(), flushIntervalMs: 0 });
    await analytics.init();
    expect(analytics.analyticsIds()).toEqual([hexId(1)]);
    expect(await analytics.holdsAnalyticsIds()).toBe(true);
    await analytics.forgetIds();
    expect(await analytics.holdsAnalyticsIds()).toBe(false);
  });
});

describe('FU-5a: the deletion request names only ids the server can forget, each once', () => {
  // Stored as an older build or a damaged row could leave them: settleRetired (BL-2239) has not run on this list.
  const stored = () => ({
    [STORAGE_KEYS.id]: hexId(1),
    [STORAGE_KEYS.retired]: JSON.stringify([hexId(1).toUpperCase(), 'not-an-id', hexId(2), hexId(3), hexId(2).toUpperCase(), '', hexId(4)]),
  });

  it('leaves out a malformed and a repeated retired id, keeps the current id first and never twice', async () => {
    const storage = memoryStorage(stored());
    const store = new ConsentStore(storage, ids());
    await store.load();
    expect(store.allIds()).toEqual([hexId(1), hexId(2), hexId(3), hexId(4)]);
    // A getter: the stored list is untouched, so settleRetired still sees and counts what it cleans.
    expect(storage.dump()[STORAGE_KEYS.retired]).toBe(stored()[STORAGE_KEYS.retired]);
  });

  it('every batch then passes the function rules (UUIDs only, no repeat), and the full wipe takes the bad ids too', async () => {
    const retired = [...Array.from({ length: 24 }, (_, i) => hexId(i + 2)), 'not-an-id', hexId(5).toUpperCase(), hexId(30)];
    const storage = memoryStorage({ [STORAGE_KEYS.id]: hexId(1), [STORAGE_KEYS.retired]: JSON.stringify(retired) });
    const analytics = createAnalytics({ provider: recordingProvider(), storage, randomId: ids(), flushIntervalMs: 0 });
    await analytics.init();
    const all = analytics.analyticsIds();
    expect(all).toHaveLength(26);
    expect(all[0]).toBe(hexId(1));
    // What analytics-forget refuses or dedupes (UUID_RE, then a Set of lowercased ids): a batch with either fails or is short.
    const batches: string[][] = [];
    for (let i = 0; i < all.length; i += MAX_FORGET_BATCH) batches.push(all.slice(i, i + MAX_FORGET_BATCH));
    for (const b of batches) {
      expect(b.every((x) => FORGETTABLE_ID_RE.test(x))).toBe(true);
      expect(new Set(b.map((x) => x.toLowerCase())).size).toBe(b.length);
    }
    expect(new Set(all.map((x) => x.toLowerCase())).size).toBe(all.length);
    await analytics.forgetIds();
    expect(analytics.analyticsIds()).toEqual([]);
    expect(storage.dump()[STORAGE_KEYS.retired]).toBeUndefined();
    expect(storage.dump()[STORAGE_KEYS.id]).toBeUndefined();
  });
});
