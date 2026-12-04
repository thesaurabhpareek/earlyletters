// BL-932 slice 2b: when a picture's smaller copies are made (NS-37). The copies are made after Keep returns, never while
// a take is open, never by anything the capture path imports, and go again if the picture went while they were made.
// The fictional family is Asha.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COPY_WAIT_MS } from '../src/lib/photos/derivatives';
import { createPhotoResizer } from '../src/lib/photos/resizer';
import { commitPhoto } from '../src/lib/photos/session';
import type { PhotoDeps, PhotoResizer } from '../src/lib/photos/types';
import { makeJpeg, memoryFiles, memoryStore } from './photos-helpers';

const ID = '0199a5b0-0000-7000-8000-0000000b0001';
const input = { entryId: 'e1', finalText: 'Asha found a snail.', bytes: makeJpeg({ width: 2000, height: 1500 }), text: null };
const ID2 = '0199a5b0-0000-7000-8000-0000000b0002';
const copies = [`${ID}-512.jpg`, `${ID}-1280.jpg`];
const settle = () => new Promise<void>((r) => setTimeout(r, 20));

/** A stand-in resizer whose answers wait until `release` is called, one call at a time. */
const heldAll: { release: () => void }[] = [];
function heldResizer(): PhotoResizer & { asked: number; release: () => void } {
  const open: (() => void)[] = [];
  const r = {
    asked: 0,
    release: () => open.splice(0).forEach((go) => go()),
    resize: async (_s: { mediaId: string }, size: { width: number; height: number }) => (r.asked++, await new Promise<void>((go) => open.push(go)), makeJpeg(size)),
  };
  heldAll.push(r);
  return r;
}
function deps(resizer: PhotoResizer, over: Partial<PhotoDeps> = {}) {
  const files = Object.assign(memoryFiles(), { excludeFromBackup: async () => true });
  const d: PhotoDeps = { store: memoryStore(), files, newId: () => ID, now: () => new Date('2026-12-04T09:00:00Z'), sha256: async () => 'ab', resizer, ...over };
  return { d, files };
}

// The copy jobs run one after another for the whole app (derivatives.ts), so a job a test leaves held would hold up
// the next test's: every held resize is let go before the next test.
afterEach(async () => {
  for (let i = 0; i < 4; i++) {
    for (const r of heldAll) r.release();
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(COPY_WAIT_MS);
    else await settle();
  }
  heldAll.length = 0;
  vi.useRealTimers();
});

describe('[BL-932] gate c: Keep never waits for the copies', () => {
  it('[BL-932] commitPhoto returns with the stored copy and its row before any copy is asked for; the copies come after', async () => {
    const resizer = heldResizer();
    const { d, files } = deps(resizer);
    expect((await commitPhoto(d, input)).status).toBe('stored');
    expect(resizer.asked).toBe(0); // not even started inside Keep
    expect([...files.disk.keys()]).toEqual([`${ID}.jpg`]);
    await settle();
    expect(resizer.asked).toBe(1); // started on a later turn, and Keep never waited for it
    resizer.release();
    await settle();
    resizer.release();
    await settle();
    expect([...files.disk.keys()].sort()).toEqual([...copies, `${ID}.jpg`].sort());
  });
});

describe('[BL-932] gate a: a copy made for a picture that went while it was made goes too', () => {
  it('[NS-37-R5] the eraser runs while the list copy is being made: no copy is left, and the page copy is never asked for', async () => {
    const resizer = heldResizer();
    const { d, files } = deps(resizer);
    await commitPhoto(d, input);
    await settle();
    expect(resizer.asked).toBe(1);
    // The eraser: every file it finds, then the row (it finds no copy yet).
    for (const n of [...files.disk.keys()]) await files.remove(n);
    d.store.remove('e1');
    resizer.release();
    await settle();
    expect([...files.disk.keys()]).toEqual([]);
    expect(resizer.asked).toBe(1);
  });

  it('[NS-37-R5] a replace while the copies are made: the first picture\'s copies go, the new picture keeps its own row', async () => {
    const resizer = heldResizer();
    const { d, files } = deps(resizer);
    await commitPhoto(d, input);
    await settle();
    resizer.release();
    await settle(); // the list copy is written; the page copy is being made
    expect(files.disk.has(copies[0])).toBe(true);
    d.store.put({ ...d.store.get('e1')!, mediaId: 'another' });
    resizer.release();
    await settle();
    expect([...files.disk.keys()]).toEqual([`${ID}.jpg`]); // the stored copy is the replace's to settle, not this one's
  });
});

describe('[NS-37-R2] no copy is made while a take is open', () => {
  it('[NS-37-R2] the copies wait for the end of the take, then are made', async () => {
    vi.useFakeTimers();
    let taking = true;
    const asked: number[] = [];
    const resizer: PhotoResizer = { resize: async (_s, size) => (asked.push(size.width), makeJpeg(size)) };
    const { d, files } = deps(resizer, { busy: () => taking });
    await commitPhoto(d, input);
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS * 30);
    expect(asked).toEqual([]);
    taking = false;
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS);
    expect(asked).toEqual([512, 1280]);
    expect([...files.disk.keys()].sort()).toEqual([...copies, `${ID}.jpg`].sort());
  });
});

// The accepted limit of NS-37-R2 (CR-273 ruling 6): the take is checked before each native resize, never during one, and a
// native call cannot be cancelled. So a take that opens while a resize is running overlaps it by at most that one decode.
// That holds for every picture at once: the copy jobs run one picture after another (derivatives.ts), and the resizer
// starts no native call while one is still running, even one past its timeout (resizer.ts). No new resize starts while
// the take is open. These tests pin all three. Revisit trigger: "a device run on an SE 3 showing a dropped start or a
// glitch in the take".
describe('[NS-37-R2] a take that opens while copies are made starts no new resize', () => {
  it('[NS-37-R2] a take opens during the list copy: that native call runs out, and the page copy waits for the end of the take', async () => {
    vi.useFakeTimers();
    let taking = false;
    const resizer = heldResizer();
    const { d } = deps(resizer, { busy: () => taking });
    await commitPhoto(d, input);
    await vi.advanceTimersByTimeAsync(1);
    expect(resizer.asked).toBe(1);
    taking = true;
    resizer.release();
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS * 10);
    expect(resizer.asked).toBe(1);
    taking = false;
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS);
    expect(resizer.asked).toBe(2);
  });

  it('[NS-37-R2] two pictures kept close together: the second\'s copies start only after the first\'s, so a take overlaps one decode (review A on #2407)', async () => {
    vi.useFakeTimers();
    let taking = false;
    const resizer = heldResizer();
    const a = deps(resizer, { busy: () => taking });
    const b = deps(resizer, { busy: () => taking, newId: () => ID2 });
    await commitPhoto(a.d, input);
    await commitPhoto(b.d, { ...input, entryId: 'e2' });
    await vi.advanceTimersByTimeAsync(1);
    expect(resizer.asked).toBe(1); // the second picture's list copy is not asked for alongside the first's
    taking = true;
    resizer.release();
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS * 10);
    expect(resizer.asked).toBe(1); // the take is open: neither picture starts another resize
    taking = false;
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(COPY_WAIT_MS);
      resizer.release();
    }
    await vi.advanceTimersByTimeAsync(COPY_WAIT_MS);
    expect(resizer.asked).toBe(4);
    expect([...b.files.disk.keys()].sort()).toEqual([`${ID2}-1280.jpg`, `${ID2}-512.jpg`, `${ID2}.jpg`]);
  });

  it('[NS-37-R2] the native resize starts in the same turn as the take check, so no take can open between them', async () => {
    let taking = false;
    const seen: boolean[] = [];
    const tmp = new Map<string, Uint8Array>();
    const native = { resizeStored: async (_s: string, out: string, edge: number) => (seen.push(taking), tmp.set(out, makeJpeg(edge === 512 ? { width: 512, height: 384 } : { width: 1280, height: 960 })), out) };
    const files = { destination: () => `tmp${tmp.size}`, read: async (u: string) => tmp.get(u)!, remove: async (u: string) => void tmp.delete(u) };
    // Each check finds no take, and one opens on the very next microtask: an await before the native call would see it.
    const busy = () => (queueMicrotask(() => (taking = true)), (taking = false));
    const { d, files: disk } = deps(createPhotoResizer(native, files, (id) => `file:///a/photos/${id}.jpg`)!, { busy });
    await commitPhoto(d, input);
    await settle();
    expect(seen).toEqual([false, false]);
    expect(disk.disk.size).toBe(3);
  });
});

describe('[BL-932] the deferred copies never reject (review A on #2407)', () => {
  it('[BL-932] a copy job that fails never stops the next picture\'s copies (review A on #2407 at 6208094)', async () => {
    const resizer: PhotoResizer = { resize: async (_s, size) => makeJpeg(size) };
    const a = deps(resizer, { busy: () => { throw new Error('gate'); } });
    const b = deps(resizer, { newId: () => ID2 });
    await commitPhoto(a.d, input);
    await commitPhoto(b.d, { ...input, entryId: 'e2' });
    await settle();
    expect([...a.files.disk.keys()]).toEqual([`${ID}.jpg`]);
    expect([...b.files.disk.keys()].sort()).toEqual([`${ID2}-1280.jpg`, `${ID2}-512.jpg`, `${ID2}.jpg`]);
  });
  it('[BL-932] derivatives.ts failing to load after Keep: Keep still stored, and no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const count = (e: unknown) => void unhandled.push(e);
    process.on('unhandledRejection', count);
    vi.resetModules();
    vi.doMock('../src/lib/photos/derivatives', () => { throw new Error('load'); });
    try {
      const { commitPhoto: commit } = await import('../src/lib/photos/session');
      const { d, files } = deps({ resize: async (_s, size) => makeJpeg(size) });
      expect((await commit(d, input)).status).toBe('stored');
      await settle();
      expect(unhandled).toEqual([]);
      expect([...files.disk.keys()]).toEqual([`${ID}.jpg`]);
    } finally {
      vi.doUnmock('../src/lib/photos/derivatives');
      vi.resetModules();
      process.off('unhandledRejection', count);
    }
  });

  it('[BL-932] a store that fails once the list copy is written, or a take check that throws: no unhandled rejection and no copy left', async () => {
    const unhandled: unknown[] = [];
    const count = (e: unknown) => void unhandled.push(e);
    process.on('unhandledRejection', count);
    try {
      const resizer: PhotoResizer = { resize: async (_s, size) => makeJpeg(size) };
      const a = deps(resizer);
      const get = a.d.store.get.bind(a.d.store);
      let broken = false;
      a.d.store.get = (id) => {
        if ((broken ||= a.files.disk.has(copies[0]))) throw new Error('db');
        return get(id);
      };
      await commitPhoto(a.d, input);
      const b = deps(resizer, { busy: () => { throw new Error('gate'); } });
      await commitPhoto(b.d, input);
      await settle();
      expect(unhandled).toEqual([]);
      expect([[...a.files.disk.keys()], [...b.files.disk.keys()]]).toEqual([[`${ID}.jpg`], [`${ID}.jpg`]]);
    } finally {
      process.off('unhandledRejection', count);
    }
  });
});

const ROOT = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('[NS-37-R2] the capture path imports no decoder', () => {
  // A decoder: the code that makes the copies (photos/derivatives.ts), the native picture module as a value, or an image
  // library. photos/baker.ts (BL-953) re-encodes the picture at Keep, after the take has closed, and is not one, on the
  // condition CR-273 set (the baker pin): the capture path reaches it by no static import, only by Keep's import().
  const DECODER = /(src\/lib\/photos\/derivatives\.ts$|modules\/scribe-photo\/|node_modules\/(expo-image-manipulator|jpeg-js|sharp|jimp|pngjs))/;
  function resolveSpec(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith('@/')) base = join(ROOT, 'src', spec.slice(2));
    else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
    else return join(ROOT, 'node_modules', spec);
    for (const c of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) if (existsSync(base + c) && (c || /\.tsx?$/.test(base))) return base + c;
    return null;
  }
  /** Every file reached by static value imports from `entries`; `import type` and `import()` are not followed. */
  function graph(entries: string[]): Map<string, string | null> {
    const seen = new Map<string, string | null>();
    const visit = (f: string, via: string | null) => {
      if (seen.has(f)) return;
      seen.set(f, via);
      if (f.includes('/node_modules/')) return;
      for (const m of readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
        if (m[1]) continue;
        const r = resolveSpec(f, m[2]);
        if (r) visit(r, f);
      }
    };
    for (const e of entries) visit(join(ROOT, e), null);
    return seen;
  }

  it('[NS-37-R2] nothing Listen or the capture code imports can make a copy; the copies are loaded only after Keep', () => {
    const capture = readdirSync(join(ROOT, 'src/lib/capture')).filter((n) => /\.tsx?$/.test(n)).map((n) => `src/lib/capture/${n}`);
    const seen = graph(['src/app/listen.tsx', ...capture]);
    expect(seen.size).toBeGreaterThan(50); // the walk reached the app, so an empty answer means something
    expect(seen.has(join(ROOT, 'src/lib/photos/session.ts'))).toBe(true); // Keep's code is reached; the copies are not
    const chains = [...seen.keys()].filter((f) => DECODER.test(f)).map((f) => {
      const chain = [f];
      for (let v = seen.get(f); v; v = seen.get(v)) chain.unshift(v);
      return chain.map((p) => relative(ROOT, p)).join(' -> ');
    });
    expect(chains).toEqual([]);
    expect(read('src/lib/photos/session.ts')).toMatch(/void import\('\.\/derivatives'\)\.then\(\(m\) => m\.makeDerivativesLater\(deps, photo\)/);
  });

  it('[NS-37-R2] photos/baker.ts is reached from the capture path by no static import; Keep loads it by import() (CR-273)', () => {
    const capture = readdirSync(join(ROOT, 'src/lib/capture')).filter((n) => /\.tsx?$/.test(n)).map((n) => `src/lib/capture/${n}`);
    const seen = graph(['src/app/listen.tsx', ...capture]);
    expect(seen.has(join(ROOT, 'src/lib/photos/device.ts'))).toBe(true); // the walk reaches the phone's wiring, which bakes
    expect(seen.has(join(ROOT, 'src/lib/photos/baker.ts'))).toBe(false);
    // The one load of baker.ts is the import() inside the bake device.ts gives commitPhoto, the only caller of bake (Keep).
    const device = read('src/lib/photos/device.ts');
    expect(device).toMatch(/import\('\.\/baker'\)\.then\(\s*\(m\) => m\.createOrientationBaker\(native, /);
    expect(device).toMatch(/orientation: keepBaker\(\),/);
    const src = (readdirSync(join(ROOT, 'src'), { recursive: true }) as string[]).filter((n) => /\.tsx?$/.test(n));
    const bakes = src.filter((n) => /\.orientation\??\.bake\(/.test(read(join('src', n)))).map((n) => join('src', n));
    expect(bakes).toEqual([join('src', 'lib', 'photos', 'session.ts')]);
  });
});
