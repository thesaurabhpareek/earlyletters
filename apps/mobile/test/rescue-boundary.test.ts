/// <reference types="node" />
/**
 * [BL-2377] One reader, no exits (docs/privacy/proposed/bl-2377-rescue-file.md, "The folder and the file"; ADR 0032
 * item 7). Only the rescue module reads or writes `rescue/`: no other source file imports its disk code or its rules,
 * or names the folder. Every other module comes through lib/rescue (index.ts), and only from a closed list of callers.
 * The app export, the recovery export ZIP, the backup state, sync and the outbox never name it at all.
 * Source only; the behaviour is in rescue-file.test.ts.
 * Mutants run by hand (see the PR): an import of rescue/store-file from lib/export; the word rescue in lib/sync/outbox.ts;
 * a new caller of lib/rescue in a screen.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(tsx?|jsx?)$/.test(n) ? [join(d, n)] : []));
const all = walk(SRC).map((f) => ({ rel: relative(SRC, f).split('\\').join('/'), text: readFileSync(f, 'utf8') }));
const outside = all.filter((f) => !f.rel.startsWith('lib/rescue/'));

/** Every module specifier a file names: import, export from, dynamic import, require. */
const specifiers = (text: string) =>
  [/\bfrom\s+['"]([^'"]+)['"]/g, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, /^\s*import\s+['"]([^'"]+)['"]/gm].flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));

describe('[BL-2377] only the rescue module touches rescue/', () => {
  it('the rescue module is there, and its disk code is the only file under it that uses expo-file-system', () => {
    const own = all.filter((f) => f.rel.startsWith('lib/rescue/')).map((f) => f.rel).sort();
    expect(own).toEqual(['lib/rescue/index.ts', 'lib/rescue/rescue.logic.ts', 'lib/rescue/store-file.ts', 'lib/rescue/surfaces.ts']);
    expect(all.filter((f) => f.rel.startsWith('lib/rescue/') && specifiers(f.text).includes('expo-file-system')).map((f) => f.rel)).toEqual(['lib/rescue/store-file.ts']);
  });

  it('no other source file imports a file inside lib/rescue, or names the folder or its files', () => {
    const inside = /(^|\/)rescue\/(store-file|rescue\.logic|surfaces|index)/;
    const deep = outside.filter((f) => specifiers(f.text).some((s) => inside.test(s))).map((f) => f.rel);
    expect(deep).toEqual([]);
    // The folder's name, its file names and its constants appear only inside the module.
    const names = outside.filter((f) => /RESCUE_FOLDER|RESCUE_TMP_SUFFIX|['"]rescue['"]|['"`][wr]-\$\{|Application Support\/rescue|expoRescuePort|writeRescueFile|readRescueFile/.test(f.text)).map((f) => f.rel);
    expect(names).toEqual([]);
  });

  it('lib/rescue is reached only from its closed list of callers', () => {
    const isRescue = (s: string) => /^(@\/lib\/rescue|(\.\.?\/)+(lib\/)?rescue)$/.test(s);
    const callers = outside.filter((f) => specifiers(f.text).some(isRescue)).map((f) => f.rel).sort();
    expect(callers).toEqual([
      'app/review.tsx', // reviewRescue, holdOpen
      'app/write.tsx', // writeRescue, drop on cleared, holdOpen
      'lib/auth/local-claim.ts', // the third owner-bound store: setOwner and the apply, adoptLocal
      'lib/erase-everything.ts', // eraseRescueFolder
    ]);
  });

  it('the export, the recovery export ZIP, the backup state, sync and the outbox never name it', () => {
    const exits = outside.filter((f) => /^lib\/(export|backup|sync)\//.test(f.rel) || /^lib\/resilience\/recovery-export/.test(f.rel));
    expect(exits.map((f) => f.rel)).toEqual(expect.arrayContaining(['lib/export/index.ts', 'lib/backup/files.ts', 'lib/sync/outbox.ts', 'lib/sync/merge.ts', 'lib/resilience/recovery-export.ts']));
    expect(exits.filter((f) => /rescue/i.test(f.text)).map((f) => f.rel)).toEqual([]);
  });

  it('the rescue module reaches no exit either: it imports no export, sync, outbox or backup code but the flag read-back', () => {
    const own = all.filter((f) => f.rel.startsWith('lib/rescue/'));
    const reached = own.flatMap((f) => specifiers(f.text).filter((s) => /(export|sync|outbox|backup)/.test(s)).map((s) => `${f.rel} ${s}`));
    expect(reached).toEqual(['lib/rescue/store-file.ts ../backup/readback']);
  });
});
