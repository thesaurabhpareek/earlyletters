// BL-932: names and sizes of a picture's smaller copies (NS-37), and the resizer port in commitPhoto. The copies are made
// on a later turn, after Keep returns (slice 2b), so each test lets them settle before it looks. Family: Asha.
import { describe, expect, it, vi } from 'vitest';
import { addPhotoToLetter, settlePhotoChange, undoPhotoChange } from '../src/lib/photos/attach';
import { derivativeSize } from '../src/lib/photos/derivatives';
import { commitPhoto } from '../src/lib/photos/session';
import { carriesMetadata } from '../src/lib/photos/strip';
import {
  derivativePath,
  isDerivativeName,
  isPhotoFileName,
  ownerIdsOf,
  photoFileNames,
  type PhotoDeps,
  type PhotoResizer,
} from '../src/lib/photos/types';
import { makeJpeg, memoryFiles, memoryStore } from './photos-helpers';

const ID = '0199a5b0-0000-7000-8000-0000000a0001'; // a UUIDv7, as uuidv7() makes

describe('[NS-37] the smaller copies are named from the picture\'s own id', () => {
  it('[NS-37] <id>-512.jpg is the list copy and <id>-1280.jpg the page copy; every file of a picture lists the copies before the stored copy', () => {
    expect(derivativePath({ mediaId: ID }, 512)).toBe(`${ID}-512.jpg`);
    expect(derivativePath({ mediaId: ID }, 1280)).toBe(`${ID}-1280.jpg`);
    expect(photoFileNames({ mediaId: ID })).toEqual([`${ID}-512.jpg`, `${ID}-1280.jpg`, `${ID}.jpg`]);
    for (const n of photoFileNames({ mediaId: ID })) expect([n, isPhotoFileName(n)]).toEqual([n, true]);
  });

  it('[NS-37-R5] a copy\'s name maps back to its picture; a name that reads both ways gives both ids; other names give none', () => {
    expect(ownerIdsOf(`${ID}-512.jpg`)).toEqual([`${ID}-512`, ID]);
    expect(ownerIdsOf(`${ID}-1280.jpg`)).toEqual([`${ID}-1280`, ID]);
    expect(ownerIdsOf(`${ID}.jpg`)).toEqual([ID]);
    const long = 'a'.repeat(64); // the longest id: its copies are longer than any stored name
    expect(ownerIdsOf(`${long}-1280.jpg`)).toEqual([long]);
    for (const n of [`${ID}-256.jpg`, `${ID}-512.png`, '-512.jpg', '../x-512.jpg', `${ID}-512.jpg.tmp`]) expect([n, isDerivativeName(n)]).toEqual([n, false]);
    expect(ownerIdsOf('notes.txt')).toEqual([]);
  });

  it('[NS-37-R5] an id that climbs out of photos/ makes no name at all', () => {
    expect(photoFileNames({ mediaId: '../../../Documents/notes' })).toEqual([]);
    expect(photoFileNames({ mediaId: 'a/b' })).toEqual([]);
  });
});

describe('[NS-37] a copy\'s size comes from the long edge, keeps the aspect and never enlarges', () => {
  it('[NS-37] landscape, portrait and square come down to the edge with the aspect kept', () => {
    expect(derivativeSize(4032, 3024, 512)).toEqual({ width: 512, height: 384 });
    expect(derivativeSize(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
    expect(derivativeSize(3024, 4032, 512)).toEqual({ width: 384, height: 512 });
    expect(derivativeSize(2000, 2000, 1280)).toEqual({ width: 1280, height: 1280 });
    expect(derivativeSize(4032, 1000, 512)).toEqual({ width: 512, height: 127 }); // 126.98 rounds to 127
  });

  it('[NS-37] a picture within the edge keeps its own size; a sliver keeps at least one pixel', () => {
    expect(derivativeSize(300, 200, 512)).toEqual({ width: 300, height: 200 });
    expect(derivativeSize(512, 100, 512)).toEqual({ width: 512, height: 100 });
    expect(derivativeSize(1000, 900, 1280)).toEqual({ width: 1000, height: 900 });
    expect(derivativeSize(4032, 2, 512)).toEqual({ width: 512, height: 1 });
  });

  it('[NS-37] no size without two real sides', () => {
    for (const [w, h] of [[0, 10], [10, 0], [-1, 10], [Number.NaN, 10], [10, Number.POSITIVE_INFINITY]]) expect(derivativeSize(w, h, 512)).toBeNull();
  });
});

/** A stand-in resizer: a clean JPEG of the asked size, with Exif planted unless `clean`. */
const resizerOf = (make: (size: { width: number; height: number }) => Uint8Array | null): PhotoResizer & { asked: { width: number; height: number }[]; from: string[] } => {
  const r = { asked: [] as { width: number; height: number }[], from: [] as string[], resize: async (s: { mediaId: string }, size: { width: number; height: number }) => (r.from.push(s.mediaId), r.asked.push(size), make(size)) };
  return r;
};
function deps(over: Partial<PhotoDeps> = {}, excluded = true) {
  const files = memoryFiles();
  const excludedPaths: string[] = [];
  const withExclusion = Object.assign(files, { excludeFromBackup: async (p: string) => (excludedPaths.push(p), excluded) });
  let n = 0;
  const d: PhotoDeps = { store: memoryStore(), files: withExclusion, newId: () => `${ID.slice(0, -1)}${++n}`, now: () => new Date('2026-12-04T09:00:00Z'), sha256: async () => 'ab', ...over };
  return { d, files, excludedPaths };
}
const input = { entryId: 'e1', finalText: 'Asha in the rain boots.', bytes: makeJpeg({ width: 2000, height: 1500, exif: true }), text: null };
const media = `${ID.slice(0, -1)}1`;
/** The copies are made after Keep returns, on a later turn: let them finish. */
const copiesMade = () => new Promise<void>((r) => setTimeout(r, 20));

describe('[BL-932] the resizer port in commitPhoto', () => {
  it('[BL-932] with no resizer (every build today) only the stored copy is written, as before', async () => {
    const { d, files, excludedPaths } = deps();
    expect((await commitPhoto(d, input)).status).toBe('stored');
    await copiesMade();
    expect([...files.disk.keys()]).toEqual([`${media}.jpg`]);
    expect(excludedPaths).toEqual([]);
  });

  it('[NS-37-R4] with a resizer, both copies are written at their sizes, carry no metadata and are excluded from the backup', async () => {
    const resizer = resizerOf((s) => makeJpeg({ ...s, exif: true, xmp: true }));
    const { d, files, excludedPaths } = deps({ resizer });
    const r = await commitPhoto(d, input);
    expect(r.status).toBe('stored');
    await copiesMade();
    expect(resizer.asked).toEqual([{ width: 512, height: 384 }, { width: 1280, height: 960 }]);
    expect(resizer.from).toEqual([media, media]); // made from the stored copy of this picture, by its id (BL-932 slice 2a)
    expect([...files.disk.keys()].sort()).toEqual([`${media}-1280.jpg`, `${media}-512.jpg`, `${media}.jpg`]);
    for (const p of [`${media}-512.jpg`, `${media}-1280.jpg`]) expect([p, carriesMetadata(files.disk.get(p)!)]).toEqual([p, false]);
    expect(excludedPaths).toEqual([`${media}-512.jpg`, `${media}-1280.jpg`]);
  });

  it('[NS-37-R4] a copy whose exclusion does not read back is removed; the stored copy and its row stay', async () => {
    const { d, files } = deps({ resizer: resizerOf((s) => makeJpeg(s)) }, false);
    expect((await commitPhoto(d, input)).status).toBe('stored');
    await copiesMade();
    expect([...files.disk.keys()]).toEqual([`${media}.jpg`]);
    expect(d.store.get('e1')?.mediaId).toBe(media);
  });

  it('[BL-932] a copy of the wrong size, a sideways one, no copy or a throw writes no copy and never fails the commit', async () => {
    for (const make of [(s: { width: number; height: number }) => makeJpeg({ width: s.width + 1, height: s.height }), (s: { width: number; height: number }) => makeJpeg({ ...s, exif: true, orientation: 6 }), () => null, () => { throw new Error('decode'); }]) {
      const { d, files } = deps({ resizer: resizerOf(make) });
      expect((await commitPhoto(d, input)).status).toBe('stored');
      await copiesMade();
      expect([...files.disk.keys()]).toEqual([`${media}.jpg`]);
    }
  });

  it('[BL-932] a copy whose short side is a pixel off (ImageIO rounds it) is kept; one whose long side is off, or whose short side is two off or zero, is not', async () => {
    const odd = { ...input, bytes: makeJpeg({ width: 3000, height: 2000 }) }; // 512 x 341.33 and 1280 x 853.33
    const kept = async (dw: number, dh: number) => {
      const { d, files } = deps({ resizer: resizerOf((s) => makeJpeg({ width: s.width + dw, height: s.height === 0 ? 0 : s.height + dh })) });
      await commitPhoto(d, odd);
      await copiesMade();
      return files.disk.has(`${media}-512.jpg`) && files.disk.has(`${media}-1280.jpg`);
    };
    expect([await kept(0, 1), await kept(0, -1), await kept(1, 0), await kept(0, 2), await kept(0, -341)]).toEqual([true, true, false, false, false]);
  });

  it('[BL-932] a portrait picture keeps both copies; a copy that comes back with no short side is never kept (review B on #2405)', async () => {
    const copies = async (width: number, height: number, make: (s: { width: number; height: number }) => Uint8Array) => {
      const resizer = resizerOf(make);
      const { d, files } = deps({ resizer });
      await commitPhoto(d, { ...input, bytes: makeJpeg({ width, height }) });
      await copiesMade();
      return { asked: resizer.asked, kept: [...files.disk.keys()].filter((k) => k !== `${media}.jpg`).sort() };
    };
    const portrait = await copies(1500, 2000, (s) => makeJpeg(s));
    expect(portrait).toEqual({ asked: [{ width: 384, height: 512 }, { width: 960, height: 1280 }], kept: [`${media}-1280.jpg`, `${media}-512.jpg`] });
    // 4032 x 7: the list copy is 512 x 1, so a pixel off would be 0; a copy with no short side is not a picture.
    expect((await copies(4032, 7, (s) => makeJpeg({ width: s.width, height: s.height === 1 ? 0 : s.height }))).kept).toEqual([`${media}-1280.jpg`]);
  });

  it('[BL-932] without the exclusion port no copy is made at all, so none can reach the backup', async () => {
    const resize = vi.fn(async () => makeJpeg());
    const files = memoryFiles();
    const d: PhotoDeps = { store: memoryStore(), files, newId: () => media, now: () => new Date(), sha256: async () => 'ab', resizer: { resize } };
    expect((await commitPhoto(d, input)).status).toBe('stored');
    await copiesMade();
    expect(resize).not.toHaveBeenCalled();
    expect([...files.disk.keys()]).toEqual([`${media}.jpg`]);
  });
});

describe('[NS-37-R5] Undo and settle after a replace remove a picture\'s copies with its stored copy', () => {
  const second = `${ID.slice(0, -1)}2`;
  const three = (m: string) => [`${m}-512.jpg`, `${m}-1280.jpg`, `${m}.jpg`];
  const replaced = async () => {
    const { d, files } = deps({ resizer: resizerOf((s) => makeJpeg(s)) });
    await commitPhoto(d, input);
    await copiesMade();
    const done = await addPhotoToLetter(d, input, true);
    if (done.status !== 'replaced' || !done.ticket) throw new Error('no ticket');
    await copiesMade();
    expect([...files.disk.keys()].sort()).toEqual([...three(media), ...three(second)].sort()); // both pictures have all three files
    return { d, files, ticket: done.ticket };
  };

  it('[NS-37-R5] Undo removes the replacement\'s three files and keeps the first picture\'s three', async () => {
    const { d, files, ticket } = await replaced();
    expect(await undoPhotoChange(d, ticket)).toBe(true);
    expect([...files.disk.keys()].sort()).toEqual(three(media).sort());
  });

  it('[NS-37-R5] settle removes the first picture\'s three files and keeps the replacement\'s three', async () => {
    const { d, files, ticket } = await replaced();
    await settlePhotoChange(d, ticket);
    expect([...files.disk.keys()].sort()).toEqual(three(second).sort());
  });
});
