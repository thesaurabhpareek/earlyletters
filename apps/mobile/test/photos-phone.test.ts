/// <reference types="node" />
// The phone's wiring for Photo with a letter (src/lib/photos/device.ts) over a real SQLite and the expo-file-system
// stand-in: the deps every picture write runs against, the one eraser every letter purge calls, the launch sweep, and
// the switch that decides whether anything registers. Fictional family Asha.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrate, MIGRATIONS } from '../src/lib/db/migrations';
import type { SqlDb } from '../src/lib/db/sql';
import { copyUri, erasePictureOf, photoDeps, registerPhotoDevice, remakeCopies, sweepPhotosAtLaunch } from '../src/lib/photos/device';
import { resetPhotoDeviceForTest } from './helpers/photo-device-reset';
import { deviceState } from '../src/lib/photos/device-state';
import { entryMediaStore } from '../src/lib/photos/entry-media';
import { expoPhotoFiles, photosDirectory, storedPhotoFile, type BackupFlag } from '../src/lib/photos/files';
import { setPhotosForTest } from '../src/lib/photos/flag';
import { getPending, getPhotoPicker, registerPending, registerPhotoPicker } from '../src/lib/photos/registry';
import type { StoredPhoto } from '../src/lib/photos/types';
import { createDisk, iosContainer, put, type Disk } from './helpers/expo-fs-standin';
import { makeJpeg } from './photos-helpers';
import { nodeDb } from './helpers/node-db';

const h = vi.hoisted(() => ({ disk: null as unknown as Disk, db: null as unknown as SqlDb, changes: 0, ids: 0 }));
vi.mock('expo-file-system', async () => (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk));
vi.mock('expo-crypto', async () => {
  const { createHash: hash } = await import('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, bytes: Uint8Array) => Uint8Array.from(hash('sha256').update(bytes).digest()).buffer,
  };
});
vi.mock('../src/lib/store', () => ({ localSqlDb: () => h.db, notifyStoreChanged: () => void h.changes++, uuidv7: () => `m${++h.ids}` }));

const ctx = { now: '2026-11-11T00:00:00.000Z', newId: () => 'id' };
const row = (entryId: string, mediaId: string): StoredPhoto => ({
  entryId, mediaId, ext: 'jpg', bytes: 3, sha256: 'ab', width: 4, height: 4, text: null, place: null, addedAt: '2026-11-11T00:00:00Z', deletedAt: null,
});
const letter = (db: SqlDb, id: string) =>
  db.run(
    `INSERT INTO entries (id, kind, occurred_on, captured_at, capture_mode, edit_level, engine_version, raw_transcript, machine_edits, final_text, in_book, updated_at)
     VALUES (?, 'letter', '2026-06-12', '2026-06-12T09:00:00Z', 'typed', 'clean', 1, 'x', '[]', 'Asha and the rain boots.', 1, '2026-06-12T09:00:00Z')`,
    id,
  );
/** A phone on the newest schema with one letter, e1, and an empty disk. */
function phone(name: string): SqlDb {
  const { db } = nodeDb();
  migrate(db, ctx);
  letter(db, 'e1');
  h.db = db;
  h.disk = createDisk(iosContainer(`B81D7E44-NEW0-4A7F-8C21-ASHA0000${name}`));
  return db;
}
const rows = (db: SqlDb) => db.all<{ id: string }>('SELECT id FROM entry_media ORDER BY id').map((r) => r.id);

describe('[ADR 0028 D1] the store adds one empty table and writes nothing until a picture is kept', () => {
  it('[D1] with nothing picked (EXPO_PUBLIC_PHOTOS unset), a phone on 10 gains only the empty table: the launch sweep and the eraser make no file, folder or row', async () => {
    const { db } = nodeDb();
    h.db = db;
    migrate(db, ctx, MIGRATIONS.slice(0, 10));
    letter(db, 'e1');
    const schema = () => db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
    const before = schema();
    migrate(db, ctx, MIGRATIONS.slice(0, 11));
    expect(schema().filter((n) => !before.includes(n))).toEqual(['entry_media', 'entry_media_draft_idx', 'entry_media_entry_idx', 'entry_media_one_photo_idx']);
    h.disk = createDisk(iosContainer('B81D7E44-NEW0-4A7F-8C21-ASHA00000010'));
    const files = [...h.disk.files.keys()];
    const dirs = [...h.disk.dirs].sort();
    await sweepPhotosAtLaunch();
    erasePictureOf('e1');
    expect([...h.disk.files.keys()]).toEqual(files);
    expect([...h.disk.dirs].sort()).toEqual(dirs);
    expect(rows(db)).toEqual([]);
    expect(db.get<{ final_text: string }>("SELECT final_text FROM entries WHERE id = 'e1'")?.final_text).toBe('Asha and the rain boots.');
  });

  it('[D1] the phone deps: rows in entry_media, files in Application Support/photos, a media id and a SHA-256; no native step in Node', async () => {
    const db = phone('0011');
    const d = photoDeps();
    expect(d.orientation).toBeUndefined(); // no ImageIO here: a turned picture is refused, never stored sideways
    await d.files.write('m9.jpg', Uint8Array.of(1, 2, 3));
    expect([...h.disk.files.keys()]).toEqual([`${photosDirectory().uri}m9.jpg`]);
    const changes = h.changes;
    d.store.put(row('e1', 'm9'));
    expect(rows(db)).toEqual(['m9']);
    expect(h.changes).toBe(changes + 1); // the screens hear the change
    expect(await d.sha256(Uint8Array.of(1, 2, 3))).toBe(createHash('sha256').update(Uint8Array.of(1, 2, 3)).digest('hex'));
    expect(d.newId()).toMatch(/^m\d+$/);
  });
});

describe('[NS-01-R16a][NS-01-R16b][NS-01-R16c] delete, restore and purge treat letter and picture as one', () => {
  it('[NS-01-R16a][NS-01-R16b] delete hides the picture and restore brings it back with no picture write', () => {
    const db = phone('0012');
    const store = entryMediaStore(db);
    store.put(row('e1', 'm1'));
    db.run("UPDATE entries SET deleted_at = '2026-11-12T00:00:00Z' WHERE id = 'e1'");
    expect(store.get('e1')?.deletedAt).toBe('2026-11-12T00:00:00Z');
    db.run("UPDATE entries SET deleted_at = NULL WHERE id = 'e1'");
    expect(store.get('e1')?.deletedAt).toBeNull();
    expect(rows(db)).toEqual(['m1']);
  });

  it('[NS-01-R16c] the eraser removes a letter\'s picture, the file first and then its row, and a draft\'s the same way; nothing else is touched', async () => {
    const db = phone('0013');
    const store = entryMediaStore(db);
    const files = expoPhotoFiles();
    store.put(row('e1', 'm1'));
    db.run("INSERT INTO drafts (id, child_id, capture_mode, created_at) VALUES ('d1', 'c', 'typed', 't')");
    store.put(row('d1', 'm2')); // a draft owns it (no letter with that id)
    letter(db, 'e2');
    store.put(row('e2', 'm3'));
    for (const n of ['m1.jpg', 'm2.jpg', 'm3.jpg']) await files.write(n, Uint8Array.of(1));
    erasePictureOf('e1');
    erasePictureOf('d1');
    expect(await files.list()).toEqual(['m3.jpg']);
    expect(rows(db)).toEqual(['m3']);
    erasePictureOf('e1'); // safe to repeat
    expect(rows(db)).toEqual(['m3']);
  });

  it('[NS-01-R16c] the eraser goes through the stored-name guard: a row whose id climbs out of photos/ loses its row, and the file it names stays (review N3 on #841)', () => {
    const db = phone('0013');
    const elsewhere = put(h.disk, `${h.disk.documents}notes.jpg`, 1);
    entryMediaStore(db).put(row('e1', '../../../Documents/notes'));
    erasePictureOf('e1');
    expect(h.disk.files.has(elsewhere)).toBe(true);
    expect(rows(db)).toEqual([]);
    expect(storedPhotoFile('../../../Documents/notes')).toBeNull();
    expect(storedPhotoFile('m1')?.uri).toBe(`${photosDirectory().uri}m1.jpg`);
    // The letter page and the Book lens draw a picture's smaller copy through the same guard (NS-37-R8).
    expect(copyUri({ mediaId: 'm1' }, 512)).toBe(`${photosDirectory().uri}m1-512.jpg`);
    expect(copyUri({ mediaId: 'm1' }, 1280)).toBe(`${photosDirectory().uri}m1-1280.jpg`);
    expect(copyUri({ mediaId: '../../../Documents/notes' }, 512)).toBe('');
  });

  it('[BL-932][NS-37-R3] a copy that is missing is made again only while the stored copy is there; otherwise the frame says so', async () => {
    phone('0018');
    await expoPhotoFiles().write('m1.jpg', Uint8Array.of(1));
    expect([remakeCopies(row('e1', 'm1')) instanceof Promise, remakeCopies(row('e1', 'm2')), remakeCopies(row('e1', '../../../Documents/notes'))]).toEqual([true, null, null]);
  });

  it('[BL-932][NS-37-R2][NS-37-R3] asks to remake copies reach the resizer through one queue: one picture asked for five times is made once, one resize at a time, none during a take (reviews A and B on #2408)', async () => {
    const db = phone('0022');
    vi.resetModules(); // a fresh photoDeps() and copy queue, with the stand-ins in place first
    vi.useFakeTimers();
    try {
      const { deviceState: state } = await import('../src/lib/photos/device-state');
      const gate = await import('../src/lib/speech-gate');
      const held: (() => void)[] = [];
      const asked: string[] = [];
      const resizeStored = (s: string, d: string, edge: number) =>
        new Promise<string>((ok) => (asked.push(`${s.split('/').pop()}@${edge}`), held.push(() => (put(h.disk, d, makeJpeg(edge === 512 ? { width: 512, height: 384 } : { width: 1280, height: 960 })), ok(d)))));
      state.native = { pickOne: async () => null, reencodeUpright: async (_s: string, d: string) => d, resizeStored };
      state.files = backupFlag(() => true).flag;
      const device = await import('../src/lib/photos/device');
      await import('../src/lib/photos/derivatives'); // loaded once here, so the queue's own import() resolves at once
      const store = entryMediaStore(db);
      letter(db, 'e2');
      letter(db, 'e3');
      const pics = [row('e1', 'm1'), row('e2', 'm2'), row('e3', 'm3')].map((p) => ({ ...p, width: 2000, height: 1500 }));
      for (const p of pics) {
        store.put(p);
        await expoPhotoFiles().write(`${p.mediaId}.jpg`, makeJpeg());
      }
      const flush = () => vi.advanceTimersByTimeAsync(10);
      // Five lens cards and the letter page of one picture, and two more pictures' cards, all in the same frame.
      const jobs = [...pics.slice(0, 1).flatMap((p) => [1, 2, 3, 4, 5].map(() => device.remakeCopies(p))), device.remakeCopies(pics[1]), device.remakeCopies(pics[2])];
      await vi.waitFor(() => expect(asked).not.toEqual([]));
      await flush();
      expect(asked).toEqual(['m1.jpg@512']); // one resize in flight for the whole app
      held.shift()!();
      await flush();
      expect(asked).toEqual(['m1.jpg@512', 'm1.jpg@1280']);
      const take = gate.openTake();
      held.shift()!();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(asked).toHaveLength(2); // a take is open: the next picture's copies wait
      gate.closeTake(take);
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(1_000);
        held.shift()?.();
      }
      await Promise.all(jobs);
      expect(asked).toEqual(['m1.jpg@512', 'm1.jpg@1280', 'm2.jpg@512', 'm2.jpg@1280', 'm3.jpg@512', 'm3.jpg@1280']);
      expect(pics.map((p) => [device.copyOnPhone(p, 512), device.copyOnPhone(p, 1280)])).toEqual([[true, true], [true, true], [true, true]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[NS-37-R5] the eraser removes all three files of a picture, then its row; another letter keeps its own copies', async () => {
    const db = phone('0014');
    const store = entryMediaStore(db);
    const files = expoPhotoFiles();
    store.put(row('e1', 'm1'));
    letter(db, 'e2');
    store.put(row('e2', 'm2'));
    for (const id of ['m1', 'm2']) for (const n of [`${id}.jpg`, `${id}-512.jpg`, `${id}-1280.jpg`]) await files.write(n, Uint8Array.of(1));
    erasePictureOf('e1');
    expect((await files.list()).sort()).toEqual(['m2-1280.jpg', 'm2-512.jpg', 'm2.jpg']);
    expect(rows(db)).toEqual(['m2']);
  });

  it('[NS-37-R4] the phone\'s port excludes only a smaller copy from the backup, and says false when the exclusion does not read back', async () => {
    phone('0015');
    const { flag, asked } = backupFlag((uri) => !uri.endsWith('-1280.jpg'));
    const files = expoPhotoFiles(flag);
    expect(await files.excludeFromBackup?.('m1-512.jpg')).toBe(true);
    expect(await files.excludeFromBackup?.('m1-1280.jpg')).toBe(false);
    expect(await files.excludeFromBackup?.('m1.jpg')).toBe(false); // the stored copy stays in the backup (ADR 0028 D1)
    expect(asked).toEqual([`${photosDirectory().uri}m1-512.jpg`, `${photosDirectory().uri}m1-1280.jpg`]);
    expect(await expoPhotoFiles().excludeFromBackup?.('m1-512.jpg')).toBe(false); // no ScribeFiles: no copy is kept
    expect(await expoPhotoFiles(null).excludeFromBackup?.('m1-512.jpg')).toBe(false);
    const throws: BackupFlag = { setExcludedFromBackup: () => { throw new Error('io'); }, isExcludedFromBackup: () => true };
    expect(await expoPhotoFiles(throws).excludeFromBackup?.('m1-512.jpg')).toBe(false);
  });

  it('[BL-932][NS-37-R4] gate b: the phone calls a copy sound only when it is excluded and ends at its end-of-image marker', async () => {
    phone('0016');
    const { flag } = backupFlag((uri) => !uri.includes('m3-'));
    const files = expoPhotoFiles(flag);
    const whole = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9);
    await files.write('m1-512.jpg', whole);
    await files.write('m2-512.jpg', whole.slice(0, 6)); // cut short by a kill
    await files.write('m3-512.jpg', whole); // whole, but the backup still holds it
    await files.write('m4-512.jpg', Uint8Array.of(0xff, 0xd9));
    await files.write('m5.jpg', whole);
    for (const n of ['m1-512.jpg', 'm2-512.jpg', 'm3-512.jpg', 'm4-512.jpg']) await files.excludeFromBackup?.(n);
    const sound = async (n: string) => files.copyIsSound?.(n, () => true);
    expect([await sound('m1-512.jpg'), await sound('m2-512.jpg'), await sound('m3-512.jpg'), await sound('m4-512.jpg')]).toEqual([true, false, false, false]);
    expect(await sound('m5.jpg')).toBe(false); // the stored copy is never a copy
    expect(await sound('m6-512.jpg')).toBe(false); // not there
    expect(await expoPhotoFiles().copyIsSound?.('m1-512.jpg', () => true)).toBe(false); // no ScribeFiles: the sweep removes it
    // The header's frame size goes to the keep rule, read past the JFIF, colour profile and tables (review B on #2405).
    await files.write('m7-512.jpg', makeJpeg({ width: 512, height: 384, icc: true }));
    await files.excludeFromBackup?.('m7-512.jpg');
    const seen: unknown[] = [];
    expect([await files.copyIsSound?.('m7-512.jpg', (s) => (seen.push(s), true)), await files.copyIsSound?.('m7-512.jpg', () => false)]).toEqual([true, false]);
    expect(seen).toEqual([{ width: 512, height: 384 }]);
  });

  it('[BL-932][NS-37-R4] gate b: a copy that does not start with its start-of-image marker (FF D8) is not sound (CR-273 ruling 5)', async () => {
    phone('0020');
    const files = expoPhotoFiles(backupFlag(() => true).flag);
    const whole = makeJpeg({ width: 512, height: 384 });
    const headless = whole.slice(); // the same bytes with the start never written: the end and the frame still read fine
    headless[0] = headless[1] = 0;
    await files.write('m1-512.jpg', whole);
    await files.write('m2-512.jpg', headless);
    for (const n of ['m1-512.jpg', 'm2-512.jpg']) await files.excludeFromBackup?.(n);
    expect([await files.copyIsSound?.('m1-512.jpg', () => true), await files.copyIsSound?.('m2-512.jpg', () => true)]).toEqual([true, false]);
  });

  it('[BL-932] gate d: device.ts loads the backup flag from modules/scribe-files, and that module has both calls', () => {
    const src = readFileSync(join(__dirname, '../src/lib/photos/device.ts'), 'utf8');
    const required = [...src.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    const typed = [...src.matchAll(/typeof import\('([^']+)'\)/g)].map((m) => m[1]);
    const files = required.filter((r) => r.endsWith('/scribe-files'));
    expect(files).toEqual(['../../../modules/scribe-files']);
    expect(typed).toContain(files[0]); // the type checked is the module loaded
    const index = join(__dirname, '../src/lib/photos', `${files[0]}/index.ts`);
    expect(existsSync(index)).toBe(true);
    const mod = readFileSync(index, 'utf8');
    expect(mod).toMatch(/export const ScribeFiles = requireOptionalNativeModule<ScribeFilesNative>\('ScribeFiles'\)/);
    expect(mod).toMatch(/isExcludedFromBackup\(uri: string\): boolean;/);
    expect(mod).toMatch(/setExcludedFromBackup\(uri: string, excluded: boolean\): void;/);
  });

  it('[BL-932] gate d: the phone deps and the launch sweep use the backup flag the device loads', async () => {
    const db = phone('0017');
    const { flag } = backupFlag(() => true);
    deviceState.files = flag;
    try {
      entryMediaStore(db).put(row('e1', 'm1'));
      const files = expoPhotoFiles(flag);
      await files.write('m1.jpg', Uint8Array.of(1));
      await files.write('m1-512.jpg', makeJpeg()); // 4 x 4, as its picture: a copy is never enlarged
      await files.write('m1-1280.jpg', makeJpeg({ width: 3, height: 4 })); // long side off: not a copy the producer keeps
      await files.excludeFromBackup?.('m1-512.jpg');
      await files.excludeFromBackup?.('m1-1280.jpg');
      await sweepPhotosAtLaunch();
      expect((await files.list()).sort()).toEqual(['m1-512.jpg', 'm1.jpg']);
    } finally {
      deviceState.files = undefined;
    }
  });

  it('[BL-932][NS-37-R2][NS-37-R4] the phone deps wire the resizer, the take wait and the loaded backup flag (review A on #2407)', async () => {
    phone('0019');
    vi.resetModules(); // photoDeps() is built once per module: a fresh one, with the stand-ins in place first
    const { deviceState: state } = await import('../src/lib/photos/device-state');
    const gate = await import('../src/lib/speech-gate');
    state.native = { pickOne: async () => null, reencodeUpright: async (_s: string, d: string) => d, resizeStored: async (_s: string, d: string) => d };
    state.files = backupFlag(() => true).flag;
    const d = (await import('../src/lib/photos/device')).photoDeps();
    expect(d.resizer).toBeDefined();
    expect(d.busy?.()).toBe(false);
    const take = gate.openTake();
    expect(d.busy?.()).toBe(true); // no copy is decoded while a take is open
    gate.closeTake(take);
    expect(d.busy?.()).toBe(false);
    expect(await d.files.excludeFromBackup?.('m1-512.jpg')).toBe(true); // through the flag the device loaded
  });

  it('[BL-932][NS-01-R6] the phone deps still bake at Keep, with baker.ts loaded by import() on the first bake (CR-273, the baker pin)', async () => {
    phone('0020');
    vi.resetModules();
    const { deviceState: state } = await import('../src/lib/photos/device-state');
    const { pickerDestination } = await import('../src/lib/photos/files');
    const upright = makeJpeg({ width: 40, height: 30, seed: 4 });
    const asked: string[] = [];
    state.native = { pickOne: async () => null, reencodeUpright: async (s: string, d: string) => (asked.push(s), put(h.disk, d, upright), d) };
    const d = (await import('../src/lib/photos/device')).photoDeps();
    const picked = put(h.disk, pickerDestination('p1'), makeJpeg({ exif: true, orientation: 6, seed: 5 }));
    expect(await d.orientation?.bake(Uint8Array.of(1), { uri: picked })).toEqual(upright);
    expect(await d.orientation?.bake(Uint8Array.of(1), { uri: `${h.disk.documents}elsewhere.jpg` })).toBeNull(); // only a picked original
    expect(asked).toEqual([picked]);
    expect([...h.disk.files.keys()].filter((f) => f.includes('/ScribePhoto/'))).toEqual([]); // the temporary file went
  });
});

/** A stand-in for ScribeFiles' backup flag: `takes` says which files the set sticks on. */
function backupFlag(takes: (uri: string) => boolean): { flag: BackupFlag; asked: string[] } {
  const asked: string[] = [];
  const on = new Set<string>();
  const flag: BackupFlag = {
    setExcludedFromBackup: (uri, excluded) => {
      asked.push(uri);
      if (excluded && takes(uri)) on.add(uri);
    },
    isExcludedFromBackup: (uri) => on.has(uri),
  };
  return { flag, asked };
}

describe('[NS-01-R19][NX-39-R37] the switch decides what registers, never the data rights', () => {
  // A stand-in for the scribe-photo module: Node never has the native one, so without it every case looks the same.
  const native = { pickOne: async () => null, reencodeUpright: async (_s: string, d: string) => d };
  const fresh = (module: typeof native | null) => {
    resetPhotoDeviceForTest(module);
    registerPhotoPicker(null);
    registerPending(null);
  };
  afterEach(() => {
    resetPhotoDeviceForTest(undefined);
    setPhotosForTest(null);
    registerPhotoPicker(null);
    registerPending(null);
  });

  it('[NS-01-R19] with the switch off, a build that has the native picker registers nothing: no picker and no pending picture, so no photo start can draw', () => {
    expect(process.env.EXPO_PUBLIC_PHOTOS).toBeUndefined();
    fresh(native);
    registerPhotoDevice();
    expect([getPhotoPicker(), getPending()]).toEqual([null, null]);
  });

  it('[NS-01-R19] with the switch on and the native picker, the picker and the pending picture register', () => {
    fresh(native);
    setPhotosForTest(true);
    registerPhotoDevice();
    expect(getPhotoPicker()).not.toBeNull();
    expect(getPending()).not.toBeNull();
  });

  it('[NS-01-R19] with the switch on, a build without the native picker (Expo Go, web) still registers nothing', () => {
    fresh(null);
    setPhotosForTest(true);
    registerPhotoDevice();
    expect([getPhotoPicker(), getPending()]).toEqual([null, null]);
  });
});

describe('[BL-932] CR-273 ruling 3: no photo surface on a binary that cannot make the smaller copies', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('[BL-932][NS-37-R8] with the switch on, a scribe-photo without resizeStored (Android, an older dev client) draws no photo surface and registers no picker; with it, all draw', async () => {
    vi.stubEnv('EXPO_PUBLIC_PHOTOS', 'on'); // the build value, not the tests-only override, which skips the module
    vi.resetModules();
    const { deviceState: state } = await import('../src/lib/photos/device-state');
    const flag = await import('../src/lib/photos/flag');
    const device = await import('../src/lib/photos/device');
    const registry = await import('../src/lib/photos/registry');
    const surfaces = () => flag.photoSurfaces({ build: flag.photosBuildEnabled(), paused: false });
    const older = { pickOne: async () => null, reencodeUpright: async (_s: string, d: string) => d };
    for (const native of [null, older]) {
      state.registered = false;
      state.native = native;
      expect(surfaces(), String(native)).toEqual({ start: false, lens: false, addActions: false });
      device.registerPhotoDevice();
      expect(registry.getPhotoPicker()).toBeNull(); // so Home draws no photo start either
    }
    state.registered = false;
    state.native = { ...older, resizeStored: async (_s: string, d: string) => d };
    expect(surfaces()).toEqual({ start: true, lens: true, addActions: true });
    device.registerPhotoDevice();
    expect(registry.getPhotoPicker()).not.toBeNull();
  });

  it('[BL-932] photoCapability asks for the native module only with the switch on, and can only turn photos off', async () => {
    const { photoCapability } = await import('../src/lib/capabilities');
    const never = () => {
      throw new Error('the module was loaded with photos off');
    };
    expect(photoCapability(false, never)).toBe(false);
    expect(photoCapability(false, () => ({ resizeStored: async () => '' }))).toBe(false);
    expect(photoCapability(true, () => ({ resizeStored: async () => '' }))).toBe(true);
    for (const native of [null, undefined, {}, { resizeStored: 'yes' }]) expect(photoCapability(true, () => native), JSON.stringify(native)).toBe(false);
  });
});
