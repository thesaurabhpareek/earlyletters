/**
 * The claim step for the two device-only files (NS-47-R7, E73; CPO-30, CPrivO-17, CDO-24). The owner key is the first 16
 * hex of SHA-256 of the user id (fixed vectors, fictional family Asha). The wiring: a released sign-in sets both
 * stores' owner, signing out puts them back to 'local', and "Keep in this account" adopts the local files BEFORE the
 * claim is confirmed. The stores' own rules are in days-store.test.ts and moments-store.test.ts.
 * Mutants: drop the setOwner call on sign-in; drop the setOwner('local') on sign-out; confirm before adopting; skip
 * either store's adopt; a hash of the wrong length. BL-1559 adds the claim choice through the auth store here, and the
 * five claim cases over real files (and the owner-check mutant) in auth-claim-is-explicit.test.ts.
 */
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as string[],
  adopt: (async () => 'adopted') as (store: string, key: string) => Promise<string>,
  // The rescue folder (BL-2377), the third owner-bound store: recorded apart, so the two-store expectations stand.
  rescue: [] as string[],
  rescueAdopt: 'adopted' as string,
  lastOwner: null as (() => string) | null,
}));
vi.mock('../src/lib/days', () => ({
  setDaysOwner: (k: string) => h.calls.push(`days.setOwner:${k}`),
  daysStore: { adoptLocal: (k: string) => (h.calls.push(`days.adopt:${k}`), h.adopt('days', k)) },
}));
vi.mock('../src/lib/moments', () => ({
  momentsStore: {
    setOwner: (k: string) => h.calls.push(`moments.setOwner:${k}`),
    adoptLocal: (k: string) => (h.calls.push(`moments.adopt:${k}`), h.adopt('moments', k)),
  },
}));

vi.mock('../src/lib/rescue', () => ({
  rescueStore: {
    setOwner: (k: string | null | (() => string), o: { apply: boolean; dropLocal?: boolean }) => {
      h.lastOwner = typeof k === 'function' ? k : null;
      h.rescue.push(`rescue.setOwner:${(typeof k === 'function' ? k() : k) ?? 'unknown'}:${o.apply ? 'apply' : 'wait'}${o.dropLocal ? ':drop' : ''}`);
    },
    adoptLocal: (k: string) => (h.rescue.push(`rescue.adopt:${k}`), h.rescueAdopt),
  },
}));

const { ownerKey, bindDeviceOnlyOwners, adoptDeviceOnlyLocal } = await import('../src/lib/auth/local-claim');
const auth = await import('../src/lib/auth/auth-store');

const ASHA = '0199a5b0-0000-7000-8000-00000000a5a1';
const ASHA_PARTNER = '0199a5b0-0000-7000-8000-00000000b0b1';
const signedOut = () => ({ status: 'signedOut' }) as never;

beforeEach(() => {
  auth.resetAuthStoreForTests();
  h.calls.length = 0;
  h.adopt = async () => 'adopted';
  h.rescue.length = 0;
  h.rescueAdopt = 'adopted';
});

describe('[CPO-30] the owner key', () => {
  it('is the first 16 hex of SHA-256 of the user id, with fixed vectors', () => {
    expect(ownerKey(ASHA)).toBe('816987ec4a85a278');
    expect(ownerKey(ASHA_PARTNER)).toBe('0ae5ff6e37872f90');
    for (const id of [ASHA, ASHA_PARTNER, 'x']) expect(ownerKey(id)).toBe(createHash('sha256').update(id).digest('hex').slice(0, 16));
    expect(ownerKey(ASHA)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('[CPO-30] sign-in and sign-out set the owner of both device-only stores', () => {
  it('a released sign-in sets both owners to the key; sign-out puts both back to local', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    const key = ownerKey(ASHA);
    expect(h.calls).toEqual([`days.setOwner:${key}`, `moments.setOwner:${key}`]);
    h.calls.length = 0;
    auth.publishAuth(signedOut());
    expect(h.calls).toEqual(['days.setOwner:local', 'moments.setOwner:local']);
    off();
  });

  it('a session still waiting on the claim screen does not set the owner (the local file stays until Keep or Not my account)', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    expect(h.calls).toEqual([]);
    off();
  });

  it('stops listening when unbound', () => {
    bindDeviceOnlyOwners()();
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    auth.publishAuth(signedOut());
    expect(h.calls).toEqual([]);
  });
});

describe('[BL-1559] the claim choice through the auth store, in the provider\'s order', () => {
  // The stores here are stand-ins that record calls; the same flows over real files are in auth-claim-is-explicit.test.ts.
  it('[E-S24] Keep: both stores adopt under the key BEFORE the released sign-in sets the owner (setOwner first would delete the local file)', async () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    expect(h.calls).toEqual([]); // waiting on the choice
    if (await adoptDeviceOnlyLocal(ASHA)) auth.confirmAccountClaim(ASHA);
    const key = ownerKey(ASHA);
    expect(h.calls).toEqual([`days.adopt:${key}`, `moments.adopt:${key}`, `days.setOwner:${key}`, `moments.setOwner:${key}`]);
    off();
  });

  it('[CPO-30] Not my account: no key is ever set, and the sign-out only puts the owner back to local', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    auth.publishAuth(signedOut());
    expect(h.calls).toEqual(['days.setOwner:local', 'moments.setOwner:local']); // a no-op on a store already local: the file stays
    expect(h.calls.some((c) => c.includes('adopt') || c.endsWith(ownerKey(ASHA)))).toBe(false);
    off();
  });

  it('[NS-47-R7] a second account gets its own key, never the first account\'s', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => true });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    auth.publishAuth(signedOut());
    h.calls.length = 0;
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => true }); // the phone's letters stay the first account's
    auth.publishAuth({ status: 'ready', userId: ASHA_PARTNER, sync: 'on' } as never);
    expect(h.calls).toEqual([`days.setOwner:${ownerKey(ASHA_PARTNER)}`, `moments.setOwner:${ownerKey(ASHA_PARTNER)}`]);
    expect(ownerKey(ASHA_PARTNER)).not.toBe(ownerKey(ASHA));
    off();
  });
});

describe('[CPO-30] Keep in this account adopts both local files first', () => {
  it('asks both stores to adopt under the key, and resolves only when both are done', async () => {
    let done!: () => void;
    h.adopt = (store) => (store === 'moments' ? new Promise((r) => (done = () => r('adopted'))) : Promise.resolve('adopted'));
    let resolved = false;
    const p = adoptDeviceOnlyLocal(ASHA).then(() => (resolved = true));
    await Promise.resolve();
    expect(h.calls).toEqual([`days.adopt:${ownerKey(ASHA)}`, `moments.adopt:${ownerKey(ASHA)}`]);
    expect(resolved).toBe(false);
    done();
    await p;
    expect(resolved).toBe(true);
  });

  it('one store failing does not stop the other, and never rejects', async () => {
    h.adopt = async (store) => {
      if (store === 'days') throw new Error('disk');
      return 'adopted';
    };
    await expect(adoptDeviceOnlyLocal(ASHA)).resolves.toBe(false);
    expect(h.calls).toEqual([`days.adopt:${ownerKey(ASHA)}`, `moments.adopt:${ownerKey(ASHA)}`]);
  });
});

describe('[CPO-30] a failed adopt holds the claim: not confirmed, nothing deleted, retry works', () => {
  for (const failing of [['days'], ['moments'], ['days', 'moments']]) {
    it(`adopt failed on ${failing.join(' and ')}: false; a retry with both working says true`, async () => {
      h.adopt = async (store) => (failing.includes(store) ? 'failed' : 'adopted');
      expect(await adoptDeviceOnlyLocal(ASHA)).toBe(false);
      h.adopt = async () => 'adopted';
      expect(await adoptDeviceOnlyLocal(ASHA)).toBe(true);
    });
  }

  it('a nothing-to-adopt answer does not hold the claim', async () => {
    h.adopt = async () => 'none';
    expect(await adoptDeviceOnlyLocal(ASHA)).toBe(true);
  });
});

describe('[CPO-30] session-provider wiring', () => {
  it('Keep in this account adopts first and confirms after; the binding is mounted with the provider', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const t = readFileSync(join(__dirname, '..', 'src/lib/auth/session-provider.tsx'), 'utf8');
    expect(t).toMatch(/adoptDeviceOnlyLocal\(cur\.userId\)\.then\(\(ok\) => ok && confirmAccountClaim\(cur\.userId\)\)/);
    expect(t).toMatch(/bindDeviceOnlyOwners\(\)/);
  });
});

describe('[BL-2377] the rescue folder is the third owner-bound store', () => {
  it('a released sign-in sets its owner and applies; sign-out sets local and applies, with no early return', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    auth.publishAuth(signedOut());
    auth.publishAuth(signedOut()); // the same owner again still applies (the stores' setOwner early return is not inherited)
    expect(h.rescue).toEqual([`rescue.setOwner:${ownerKey(ASHA)}:apply:drop`, 'rescue.setOwner:local:apply', 'rescue.setOwner:local:apply']);
    off();
  });

  it('a launch with no session applies once the session is settled, never while it is still being restored', () => {
    const off = bindDeviceOnlyOwners();
    auth.publishAuth({ status: 'restoring' } as never);
    expect(h.rescue).toEqual(['rescue.setOwner:unknown:wait']);
    auth.publishAuth(signedOut());
    expect(h.rescue).toEqual(['rescue.setOwner:unknown:wait', 'rescue.setOwner:local:apply']);
    off();
  });

  it('a session already released when the binding mounts applies at once (subscribeAuth does not replay)', () => {
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    const off = bindDeviceOnlyOwners();
    expect(h.rescue).toEqual([`rescue.setOwner:${ownerKey(ASHA)}:apply:drop`]);
    off();
  });

  it('signed in but not released: the account\'s key at once, never local; the apply waits for a ready session with no claim, sync on or off', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'checkingConsent', userId: ASHA } as never);
    auth.publishAuth({ status: 'needsConsent', userId: ASHA } as never);
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'off' } as never);
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    const key = ownerKey(ASHA);
    expect(h.rescue).toEqual([`rescue.setOwner:${key}:wait`, `rescue.setOwner:${key}:wait`, `rescue.setOwner:${key}:apply`, `rescue.setOwner:${key}:apply:drop`]);
    off();
  });

  it('a phone that still waits on the claim stays local: with sync on the apply waits for the answer, with sync off or unread it applies', () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    auth.publishAuth({ status: 'checkingConsent', userId: ASHA, method: null } as never);
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'off' } as never);
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'unknown' } as never);
    expect(h.rescue).toEqual(['rescue.setOwner:local:wait', 'rescue.setOwner:local:wait', 'rescue.setOwner:local:apply', 'rescue.setOwner:local:apply']);
    off();
  });

  it('a session mounted signed in but not released gets the account\'s key at once (subscribeAuth does not replay)', () => {
    auth.setClaimReaders({ owner: () => ASHA, hasLocalData: () => false });
    auth.publishAuth({ status: 'checkingConsent', userId: ASHA } as never);
    const off = bindDeviceOnlyOwners();
    expect(h.rescue).toEqual([`rescue.setOwner:${ownerKey(ASHA)}:wait`]);
    off();
  });

  it('the rescue files are adopted last, after days and moments, and not at all when either of those fails', async () => {
    const order: string[] = [];
    h.adopt = async (store) => (order.push(store), 'adopted');
    h.rescue = [];
    expect(await adoptDeviceOnlyLocal(ASHA)).toBe(true);
    expect(h.calls.filter((c) => c.includes('.adopt:')).length).toBe(2);
    expect(order).toEqual(['days', 'moments']);
    expect(h.rescue).toEqual([`rescue.adopt:${ownerKey(ASHA)}`]);
    h.rescue = [];
    h.adopt = async (store) => (store === 'moments' ? 'failed' : 'adopted');
    expect(await adoptDeviceOnlyLocal(ASHA)).toBe(false);
    expect(h.rescue).toEqual([]);
    h.adopt = async () => 'adopted';
  });

  it('the owner of a session that is not released is read at each use: a phone that starts to wait on the claim is local from then on', () => {
    let rows = false;
    let read: (() => string) | null = null;
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => rows });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'off' } as never);
    expect(h.rescue).toEqual([`rescue.setOwner:${ownerKey(ASHA)}:apply`]);
    read = h.lastOwner;
    expect(read?.()).toBe(ownerKey(ASHA));
    rows = true; // the first book: the claim now waits, with no new auth state
    expect(read?.()).toBe('local');
    off();
  });

  it('Keep in this account adopts the local rescue files before the owner is set; a failed adopt holds the claim', async () => {
    const off = bindDeviceOnlyOwners();
    auth.setClaimReaders({ owner: () => null, hasLocalData: () => true });
    auth.publishAuth({ status: 'ready', userId: ASHA, sync: 'on' } as never);
    if (await adoptDeviceOnlyLocal(ASHA)) auth.confirmAccountClaim(ASHA);
    // The claim waits: still local, nothing applied and nothing dropped; then the adopt, then the release.
    expect(h.rescue).toEqual(['rescue.setOwner:local:wait', `rescue.adopt:${ownerKey(ASHA)}`, `rescue.setOwner:${ownerKey(ASHA)}:apply:drop`]);
    off();
    h.rescueAdopt = 'failed';
    expect(await adoptDeviceOnlyLocal(ASHA)).toBe(false);
  });
});
