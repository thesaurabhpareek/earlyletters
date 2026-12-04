// BL-932 slice 2b: when a picture's smaller copies are made (NS-37). The copies are made after Keep returns, never while
// a take is open, never by anything the capture path imports, and go again if the picture went while they were made.
// The fictional family is Asha.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COPY_WAIT_MS } from '../src/lib/photos/derivatives';
import { commitPhoto } from '../src/lib/photos/session';
import type { PhotoDeps, PhotoResizer } from '../src/lib/photos/types';
import { makeJpeg, memoryFiles, memoryStore } from './photos-helpers';

const ID = '0199a5b0-0000-7000-8000-0000000b0001';
const input = { entryId: 'e1', finalText: 'Asha found a snail.', bytes: makeJpeg({ width: 2000, height: 1500 }), text: null };
const copies = [`${ID}-512.jpg`, `${ID}-1280.jpg`];
const settle = () => new Promise<void>((r) => setTimeout(r, 20));

/** A stand-in resizer whose answers wait until `release` is called, one call at a time. */
function heldResizer(): PhotoResizer & { asked: number; release: () => void } {
  const open: (() => void)[] = [];
  const r = {
    asked: 0,
    release: () => open.splice(0).forEach((go) => go()),
    resize: async (_s: { mediaId: string }, size: { width: number; height: number }) => (r.asked++, await new Promise<void>((go) => open.push(go)), makeJpeg(size)),
  };
  return r;
}
function deps(resizer: PhotoResizer, over: Partial<PhotoDeps> = {}) {
  const files = Object.assign(memoryFiles(), { excludeFromBackup: async () => true });
  const d: PhotoDeps = { store: memoryStore(), files, newId: () => ID, now: () => new Date('2026-12-04T09:00:00Z'), sha256: async () => 'ab', resizer, ...over };
  return { d, files };
}

afterEach(() => vi.useRealTimers());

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

const ROOT = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('[NS-37-R2] the capture path imports no decoder', () => {
  // A decoder: the code that makes the copies (photos/derivatives.ts), the native picture module as a value, or an image
  // library. photos/baker.ts (BL-953) re-encodes the stored copy at Keep, after the take has closed, and is not one.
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
});
