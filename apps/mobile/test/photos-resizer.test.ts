// BL-932 slice 2a: the PhotoResizer adapter over scribe-photo's resizeStored (NS-37). Node has no ImageIO, so a
// stand-in native step writes a JPEG of the asked size; the Swift side is read as source in photos-device.test.ts.
// The fictional family is Asha.
import { describe, expect, it, vi } from 'vitest';
import { derivativeSize, makeDerivatives } from '../src/lib/photos/derivatives';
import { createPhotoResizer } from '../src/lib/photos/resizer';
import type { StoredPhoto } from '../src/lib/photos/types';
import { makeJpeg, memoryFiles, memoryStore } from './photos-helpers';

const ID = '0199a5b0-0000-7000-8000-0000000a0001';
const STORED = (id: string) => (/^[\w-]{1,64}$/.test(id) ? `file:///a/photos/${id}.jpg` : null);

function baked() {
  const disk = new Map<string, Uint8Array>();
  let n = 0;
  return {
    disk,
    destination: () => `file:///c/ScribePhoto/out${++n}.jpg`,
    read: async (uri: string) => disk.get(uri) ?? Promise.reject(new Error('gone')),
    remove: async (uri: string) => void disk.delete(uri),
  };
}
/** A stand-in resizeStored: a JPEG whose long side is `longEdge`, from a 4,032 x 3,024 stored copy. */
function native(files: ReturnType<typeof baked>, calls: [string, string, number][] = []) {
  return {
    calls,
    resizeStored: async (s: string, d: string, longEdge: number) => {
      calls.push([s, d, longEdge]);
      files.disk.set(d, makeJpeg({ ...derivativeSize(4032, 3024, longEdge)!, exif: true }));
      return d;
    },
  };
}

describe('[BL-932] the resizer adapter over resizeStored', () => {
  it('[NS-37] it hands the stored copy\'s own file and the long edge to the native step, reads its JPEG once and removes it', async () => {
    const files = baked();
    const n = native(files);
    const resizer = createPhotoResizer(n, files, STORED)!;
    const out = await resizer.resize({ mediaId: ID }, { width: 512, height: 384 });
    expect(out && out.length).toBeGreaterThan(10);
    expect(n.calls).toEqual([[`file:///a/photos/${ID}.jpg`, 'file:///c/ScribePhoto/out1.jpg', 512]]);
    expect(files.disk.size).toBe(0);
    await resizer.resize({ mediaId: ID }, { width: 960, height: 1280 }); // portrait: the long edge is the height
    expect(n.calls[1][2]).toBe(1280);
  });

  it('[BL-932] no module, or a binary built before resizeStored (an over-the-air update), gives no resizer', () => {
    expect(createPhotoResizer(null, baked(), STORED)).toBeUndefined();
    expect(createPhotoResizer({}, baked(), STORED)).toBeUndefined();
  });

  it('[BL-932] an id that makes no stored name, a refused destination, an answer naming another file, a failure or a hang is null, and nothing is left behind', async () => {
    const files = baked();
    const n = native(files);
    expect(await createPhotoResizer(n, files, STORED)!.resize({ mediaId: '../../Documents/x' }, { width: 4, height: 4 })).toBeNull();
    expect(n.calls).toEqual([]); // never asked
    const refused = createPhotoResizer(n, { ...files, destination: () => { throw new Error('photo_temp_name_refused'); } }, STORED)!;
    expect(await refused.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull();
    const other = 'file:///a/photos/another.jpg';
    files.disk.set(other, Uint8Array.of(1));
    expect(await createPhotoResizer({ resizeStored: async (_s: string, d: string) => (files.disk.set(d, makeJpeg()), other) }, files, STORED)!.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull();
    expect(files.disk.has(other)).toBe(true); // never read
    files.disk.delete(other);
    const spies = (['error', 'warn', 'log', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const bad = createPhotoResizer({ resizeStored: async (_s: string, d: string) => { files.disk.set(d, Uint8Array.of(9)); throw new Error(`CANARY ${d}`); } }, files, STORED)!;
      expect(await bad.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull();
      const hung = createPhotoResizer({ resizeStored: () => new Promise<string>(() => {}) }, files, STORED, 20)!;
      expect(await hung.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull();
      expect(spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).filter((l) => l.includes('CANARY'))).toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(files.disk.size).toBe(0);
  });

  it('[NS-37-R2] no native call starts while one is still running, even one past its timeout (review A on #2407)', async () => {
    const files = baked();
    const answers: (() => void)[] = [];
    let calls = 0;
    const slow = { resizeStored: (_s: string, d: string) => (calls++, new Promise<string>((ok) => answers.push(() => (files.disk.set(d, makeJpeg()), ok(d))))) };
    const resizer = createPhotoResizer(slow, files, STORED, 20)!;
    expect(await resizer.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull(); // timed out; the native call runs on
    expect(await resizer.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull(); // left unmade, not queued behind it
    expect(calls).toBe(1);
    answers.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    const next = resizer.resize({ mediaId: ID }, { width: 4, height: 4 });
    expect(calls).toBe(2); // the first has answered: the next one starts, in the same turn
    answers.shift()!();
    expect(await next).not.toBeNull();
    // A native step that throws at once is not left running.
    let first = true;
    const thrower = createPhotoResizer({ resizeStored: (_s: string, d: string) => { if (first) { first = false; throw new Error('x'); } files.disk.set(d, makeJpeg()); return Promise.resolve(d); } }, files, STORED)!;
    expect(await thrower.resize({ mediaId: ID }, { width: 4, height: 4 })).toBeNull();
    expect(await thrower.resize({ mediaId: ID }, { width: 4, height: 4 })).not.toBeNull();
  });

  it('[NS-37-R4] through makeDerivatives, the adapter\'s JPEGs become both copies, stripped of the Exif the native writer adds', async () => {
    const tmp = baked();
    const files = Object.assign(memoryFiles(), { excludeFromBackup: async () => true });
    const photo = { entryId: 'e1', mediaId: ID, width: 4032, height: 3024 } as StoredPhoto;
    const store = memoryStore();
    store.put(photo);
    await makeDerivatives({ files, store, resizer: createPhotoResizer(native(tmp), tmp, STORED) }, photo);
    expect([...files.disk.keys()]).toEqual([`${ID}-512.jpg`, `${ID}-1280.jpg`]);
    for (const b of files.disk.values()) expect(new TextDecoder('latin1').decode(b)).not.toContain('Exif');
    expect(tmp.disk.size).toBe(0);
  });
});
