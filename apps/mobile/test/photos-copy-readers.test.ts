// BL-932 slice 2c: the Book's list and the letter page read a picture's smaller copy, never the stored copy (NS-37-R8).
// Read as source, since the screens need a phone to draw; the lens's fallback is in photos-lens-missing.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('[NS-37-R8] the Book\'s list and the letter page read a copy, never the stored copy', () => {
  it('[NS-37-R8] the lens draws the list copy, the letter page the page copy, and only export reads the stored copy', () => {
    const lens = read('src/components/photos/photos-lens.tsx');
    const page = read('src/components/photos/letter-photo.tsx');
    expect([...lens.matchAll(/uri=\{([^}]*)\}/g)].map((m) => m[1])).toEqual(['copyUri(picture, 512)']);
    expect([...page.matchAll(/<PhotoFrame uri=\{([^}]*)\}/g)].map((m) => m[1])).toEqual(['copyUri(photo, 1280)']);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && /storedPhotoFile\(/.test(read(p))) files.push(p);
      }
    };
    walk('src');
    // files.ts defines it; device.ts hands it to the resizer and asks whether a picture is still there; export copies it.
    expect(files.sort()).toEqual(['src/lib/export/device.ts', 'src/lib/photos/device.ts', 'src/lib/photos/files.ts']);
    expect(read('src/lib/photos/device.ts')).not.toMatch(/export const photoUri/);
  });
});
