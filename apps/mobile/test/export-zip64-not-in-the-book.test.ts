/// <reference types="node" />
/**
 * [BL-388] A not-in-the-book/ recording packed with ZIP64 records in use reads back byte for byte and checks clean.
 * packExport is run for real on the Asha snapshot (one orphan recording on the phone, one gone); the only change is
 * that every ZipWriter it makes has `forceZip64` on, so each entry and the end carry ZIP64 records on a small file.
 * The 4 GiB boundary itself is export-zip64.test.ts. Fictional family Asha only.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import type { Manifest, NotInTheBookFile } from '../src/lib/export/schema';
import { readCentralDirectory, verifyExport, type RandomAccess } from '../src/lib/export/verify';
import { ASHA_FILES, ASHA_STRAY, ASHA_STRAY_AUDIO, ashaSnapshot, sha256Hex } from './helpers/asha-export';

const made = vi.hoisted(() => ({ writers: 0 }));
vi.mock('../src/lib/export/zip-writer', async (load) => {
  const m = await load<typeof import('../src/lib/export/zip-writer')>();
  class ForcedZip64 extends m.ZipWriter {
    constructor(...args: ConstructorParameters<typeof m.ZipWriter>) {
      const [sink, opts] = args;
      super(sink, { ...opts, forceZip64: true });
      made.writers += 1;
    }
  }
  return { ...m, ZipWriter: ForcedZip64 };
});
const { packExport } = await import('../src/lib/export/pack');

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const sigsAt = (b: Uint8Array, sig: number) => b.reduce<number[]>((at, _, i) => (u32(b, i) === sig ? [...at, i] : at), []);
const access = (zip: Uint8Array): RandomAccess => ({ size: zip.length, read: (o, l) => zip.subarray(o, o + l) });

async function packed() {
  const chunks: Uint8Array[] = [];
  const result = await packExport(ashaSnapshot(), {
    readFile: async (uri) => ASHA_FILES[uri] ?? Promise.reject(new Error('missing')),
    sha256: async (d) => sha256Hex(d),
    renderPdf: async () => new TextEncoder().encode('%PDF-1.4\n%%EOF\n'),
    sink: { write: (c) => chunks.push(c.slice()) },
  });
  const zip = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((o, c) => (zip.set(c, o), o + c.length), 0);
  return { zip, result };
}

describe('[BL-388] a not-in-the-book/ recording with ZIP64 records in use', () => {
  it('the archive carries the ZIP64 end record, its locator and a ZIP64 extra on the recording', async () => {
    made.writers = 0;
    const { zip } = await packed();
    expect(made.writers).toBe(1); // the export was written by the forced writer, not around it
    const eocd = sigsAt(zip, 0x06054b50).at(-1)!;
    expect(u16(zip, eocd + 10)).toBe(0xffff); // entry count deferred to the ZIP64 end record
    expect(sigsAt(zip, 0x06064b50)).toHaveLength(1); // ZIP64 end of central directory record
    expect(sigsAt(zip, 0x07064b50)).toHaveLength(1); // its locator
    const entries = await readCentralDirectory(access(zip));
    const stray = entries.find((e) => e.name.startsWith('not-in-the-book/'));
    expect(stray?.name).toBe(`not-in-the-book/${ASHA_STRAY}`);
    // The central directory header of that entry has a ZIP64 extra (id 0x0001).
    const at = sigsAt(zip, 0x02014b50).find((i) => strFromU8(zip.subarray(i + 46, i + 46 + u16(zip, i + 28))) === stray!.name)!;
    const extra = zip.subarray(at + 46 + u16(zip, at + 28), at + 46 + u16(zip, at + 28) + u16(zip, at + 30));
    expect(u16(extra, 0)).toBe(0x0001);
    // Its local header too: version 4.5, sizes deferred to a ZIP64 extra, and an 8-byte-size data descriptor after the data.
    const local = stray!.localOffset;
    expect(u32(zip, local)).toBe(0x04034b50);
    expect(u16(zip, local + 4)).toBe(45);
    expect([u32(zip, local + 18), u32(zip, local + 22)]).toEqual([0xffffffff, 0xffffffff]);
    expect(u16(zip, local + 30 + u16(zip, local + 26))).toBe(0x0001);
    const descriptor = local + 30 + u16(zip, local + 26) + u16(zip, local + 28) + ASHA_STRAY_AUDIO.length;
    expect(u32(zip, descriptor)).toBe(0x08074b50);
    expect([u32(zip, descriptor + 8), u32(zip, descriptor + 12)]).toEqual([ASHA_STRAY_AUDIO.length, 0]); // low and high words
  });

  it('the recording reads back byte for byte, the list names it with its hash, and the archive checks clean', async () => {
    const { zip, result } = await packed();
    const files = unzipSync(zip);
    expect(files[`not-in-the-book/${ASHA_STRAY}`]).toEqual(ASHA_STRAY_AUDIO);
    const list = JSON.parse(strFromU8(files['data/not_in_the_book.json'])) as NotInTheBookFile;
    expect(list.recordings.find((r) => r.file_name === ASHA_STRAY)).toMatchObject({
      path: `not-in-the-book/${ASHA_STRAY}`, bytes: ASHA_STRAY_AUDIO.length, sha256: sha256Hex(ASHA_STRAY_AUDIO),
    });
    expect(result.manifest.files.find((f) => f.path === `not-in-the-book/${ASHA_STRAY}`)).toMatchObject({
      bytes: ASHA_STRAY_AUDIO.length, sha256: sha256Hex(ASHA_STRAY_AUDIO), media_type: 'audio/mp4',
    });
    const report = await verifyExport(access(zip), result.manifest as Manifest, result.manifestSha256, async (d) => sha256Hex(d));
    expect(report).toMatchObject({ ok: true, problems: [] });
  });
});
