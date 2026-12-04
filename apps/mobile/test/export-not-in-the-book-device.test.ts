/// <reference types="node" />
/**
 * [BL-388] LEGAL-REQ-034: which recordings in no letter or draft (the sweep's `orphan_audio`) a phone puts in its
 * export, and for whom (export/device.ts over the real store, node:sqlite, and an in-memory expo-file-system). Each
 * name is looked up in the folders the sweep lists, the recorder's folder winning; one whose file is gone is listed
 * with no file. Only when this phone's book may be shown (store `bookVisibleNow`): such a recording has no author, so
 * another signed-in account never gets it. Fictional Asha only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDisk, iosContainer, put, recorderDir, type Disk } from './helpers/expo-fs-standin';
import { nodeDb } from './helpers/node-db';
import type { SqlDb, SqlParam } from '../src/lib/db/sql';

const h = vi.hoisted(() => ({ disk: null as unknown as Disk, session: null as string | null, ownerReadsLeft: null as number | null, orphanListUnreadable: false, serverAsks: 0, copyReads: 0 }));
vi.mock('expo-file-system', async () => (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digest: async () => new ArrayBuffer(32), getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
vi.mock('expo-print', () => ({ printToFileAsync: async () => ({ uri: '' }) }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => false, shareAsync: async () => {} }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../src/lib/auth/auth-store', () => ({
  currentAuthUserId: () => h.session,
  getAuthSnapshot: () => (h.session ? { status: 'ready', userId: h.session } : { status: 'signedOut' }),
}));
vi.mock('../src/lib/billing', () => ({ hasPlus: () => false }));
vi.mock('../src/lib/supabase/client', () => ({ getSupabaseOrNull: () => { h.serverAsks += 1; return null; } }));
vi.mock('../src/lib/db/repos/open-native', () => ({ openNativeDb: () => { throw new Error('native open must not be used in tests'); } }));

const store = await import('../src/lib/store');
const { exportSnapshot, withServerRecords } = await import('../src/lib/export/device');

describe('[BL-388] LEGAL-REQ-034: device.ts, which recordings and for whom', () => {
  let close: () => void = () => {};
  const NAME = 'recording-5a1e0000-0000-4000-8000-000000000390.m4a';
  beforeEach(() => {
    h.disk = createDisk(iosContainer('A5A1A5A1-0000-4000-8000-000000000388'));
    h.session = null;
    h.ownerReadsLeft = null;
    h.orphanListUnreadable = false;
    store.closeStore();
    const n = nodeDb();
    close = n.close;
    // The same database, except that the owner setting (after a number of good reads) or the orphan list can be made to
    // fail as an unreadable row would.
    const db: SqlDb = {
      ...n.db,
      get: <T>(sql: string, ...params: SqlParam[]) => {
        if (sql.includes('FROM settings') && params.includes('export.consentCopy')) h.copyReads += 1;
        if (h.ownerReadsLeft !== null && sql.includes('FROM settings') && params.includes('sync.ownerId')) {
          if (h.ownerReadsLeft === 0) throw new Error('disk I/O error');
          h.ownerReadsLeft -= 1;
        }
        return n.db.get<T>(sql, ...params);
      },
      all: <T>(sql: string, ...params: SqlParam[]) => {
        if (h.orphanListUnreadable && sql.includes('FROM orphan_audio')) throw new Error('disk I/O error');
        return n.db.all<T>(sql, ...params);
      },
    };
    store.openStore({ open: () => ({ db, close: () => {} }), now: () => '2027-02-01T08:00:00.000Z', newId: () => 'id-1' });
    store.addChild({ name: 'Asha', birthday: '2026-03-08', dueDate: null, signsAs: 'Mama' });
    put(h.disk, `${h.disk.documents}${NAME}`, 700); // a same-name copy at the top of Documents: the recorder's wins
    put(h.disk, `${recorderDir(h.disk)}/${NAME}`, 900);
    store.reportOrphanAudio(NAME, 900);
    store.reportOrphanAudio('recording-gone.aac', 64);
    store.setSetting('sync.ownerId', 'acct-asha');
  });
  afterEach(() => {
    store.closeStore();
    close();
  });

  it('signed out, or signed in as the owner: each in the folder the sweep lists, the gone one with no file', () => {
    for (const session of [null, 'acct-asha']) {
      h.session = session;
      expect(exportSnapshot().orphans, String(session)).toEqual([
        { fileName: NAME, bytes: 900, foundAt: '2027-02-01T08:00:00.000Z', uri: `${recorderDir(h.disk)}/${NAME}`, onPhone: true },
        { fileName: 'recording-gone.aac', bytes: 64, foundAt: '2027-02-01T08:00:00.000Z', uri: null, onPhone: false },
      ]);
    }
  });

  it('only a file the sweep\'s listing holds, under its own name: a name with a folder in it, or a folder that cannot be listed, gives no file', () => {
    put(h.disk, `${recorderDir(h.disk)}/x.m4a`, 10);
    store.reportOrphanAudio('ExpoAudio/x.m4a', 10);
    expect(exportSnapshot().orphans!.find((o) => o.fileName === 'ExpoAudio/x.m4a')).toMatchObject({ uri: null, onPhone: false });
    h.disk.unreadable.add(recorderDir(h.disk));
    expect(exportSnapshot().orphans!.map((o) => o.uri)).toEqual([null, null, null]);
  });

  it('another account signed in: none, so a recording with no author never goes to someone else', () => {
    h.session = 'acct-other';
    expect(exportSnapshot().orphans).toEqual([]);
  });
  it('signed in on a phone no account owns yet: each one, as when signed out', () => {
    store.deleteSetting('sync.ownerId');
    h.session = 'acct-asha';
    expect(exportSnapshot().orphans!.map((o) => [o.fileName, o.onPhone])).toEqual([
      [NAME, true],
      ['recording-gone.aac', false],
    ]);
  });

  it('signed in while the owner cannot be read: none, the safe side', () => {
    h.session = 'acct-asha';
    // Unreadable from the start: exportSnapshot's own first read of the owner (whose letters are whose) throws, so the
    // export stops before anything is read for it. That is exportSnapshot's behaviour, not orphanRecordings'.
    h.ownerReadsLeft = 0;
    expect(() => exportSnapshot()).toThrow('disk I/O error');
    // Only that first read works; every later one fails, from the book list's visibility check on. The recordings'
    // own check (store bookVisibleNow) then fails closed in its catch, so none go in.
    h.ownerReadsLeft = 1;
    const snap = exportSnapshot();
    expect(snap.orphans).toEqual([]);
    expect(snap.children).toEqual([]);
  });

  it('a list of recordings that cannot be read: none, and the rest of the export still builds', () => {
    h.orphanListUnreadable = true;
    const snap = exportSnapshot();
    expect(snap.orphans).toEqual([]);
    expect(snap.children.map((c) => c.name)).toEqual(['Asha']);
  });
  it('[FU-13g] the server records step does not throw when the owner cannot be read, and reads nothing for it', async () => {
    const snap = exportSnapshot();
    h.ownerReadsLeft = 0;
    h.session = 'acct-asha';
    h.serverAsks = 0;
    h.copyReads = 0;
    const signedIn = await withServerRecords(snap);
    expect([h.serverAsks, h.copyReads]).toEqual([0, 0]); // neither the server nor the phone's copy is asked
    expect([signedIn.consentHistory.status, signedIn.profile.status]).toEqual(['unavailable', 'unavailable']);
    h.session = null;
    const signedOut = await withServerRecords(snap);
    expect([signedOut.consentHistory.status, signedOut.profile.status]).toEqual(['not_signed_in', 'not_signed_in']);
  });
});
