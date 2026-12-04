/**
 * Privacy guard: real family details never go in the repository (CLAUDE.md,
 * "Real family details never go in code, tests or fixtures"). Tests, fixtures
 * and docs use the fictional family "Asha" (nickname "Ashu"), born 2025-04-12.
 *
 * This test reads every tracked file (`git ls-files`) and fails if it finds a
 * real family name or the real birth date in a file's path or contents. The
 * names are the founder's child's name, in any listed spelling or script, and
 * another family member's first name. The guard must not leak what it guards,
 * so it stores only SHA-256 hashes:
 *  - names: hash of a lowercase NFC word token (letters, marks and digits);
 *  - dates: hash of the canonical YYYY-MM-DD form. ISO dates, slash dates
 *    (Y/M/D, M/D/Y, D/M/Y) and written dates ("12 April 2025",
 *    "April 12, 2025") are normalised to that form before hashing.
 *
 * To add a spelling: run
 *   node -e 'console.log(require("crypto").createHash("sha256").update("<token>".toLowerCase().normalize("NFC")).digest("hex"))'
 * and add the hex digest below. Never write the plain value in this file, a
 * commit message, a pull request or a comment.
 *
 * Binary-ish files (images, PDFs, fonts, media, or any file with a NUL byte)
 * are read as latin1, one character per byte. Dates are looked for in all of
 * it; names only in its text-like runs (BINARY_TEXT), since the rest is noise
 * that spells short words by chance. Files over 5 MB are skipped.
 *
 * Known gaps, recorded here and not fixed:
 *  - inside binaries: UTF-16 text (many audio tags, some PDF strings),
 *    compressed text (most PDF streams, zip contents), any non-ASCII spelling
 *    stored as UTF-8 (accented Latin too), a name in a short run without a
 *    NUL byte on each side, and a NUL-ended string whose last letter is
 *    accented;
 *  - dates (older than the binary scan): an ISO timestamp (YYYY-MM-DDThh:mm),
 *    a date followed by a letter, digit or underscore (YYYY-MM-DD_notes),
 *    EXIF dates in photos (YYYY:MM:DD), DD-Mon-YYYY, D/M/YY, YYYYMMDD and
 *    "YYYY Month D";
 *  - names glued to other letters or digits, anywhere;
 *  - a name split by a line break (or a hyphen at a wrap): the parts are
 *    separate tokens, so neither part hashes to the name.
 *
 * The scan fails when the file list lacks the root CLAUDE.md or this file at
 * its root path (an empty list, or the wrong root), and when a listed file
 * cannot be read (for example outside a sparse checkout). A failure prints a
 * path only as the first 8 hex digits of its SHA-256, plus a common extension,
 * so it never shows a name or date, even one glued into a file name. To find
 * the file:
 *   git ls-files -z | while IFS= read -r -d '' f; do printf '%s %s\n' "$(printf %s "$f" | sha256sum | cut -c1-8)" "$f"; done | grep '^<hex>'
 *
 * Exception (D-118, founder, 27 Oct 2026 Pacific, 28 Oct UTC): the child's first name, in exactly the
 * spelling whose hash is FIRST_NAME_HASH, may appear in the files listed in NAME_ALLOWED_IN, and in no other
 * file. "One spelling" means that one hash; the guard's hashing ignores letter case and accent marks.
 * A listed file is matched by its exact path from the repository root, never by its basename, a suffix or
 * another letter case. Paths, other spellings, the nickname, the other family member's name and the birth
 * date stay forbidden everywhere. The list is pinned by a test, so widening it is a deliberate edit of this
 * file in both copies.
 *
 * Skipped: the contents of package-lock.json (third-party names) and of this
 * file. Every path, theirs included, is still checked.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Real family names: the child's name (Latin spellings, nickname, short form,
 * Arabic and Devanagari script) and another family member's first name.
 */
const NAME_HASHES = new Set([
  '177b773d483d3fe541cd127ca95b62d7099e80651206c6ab7d6aa63eaa3bdc2c',
  'dee25ccf29ed1665c936a0408d7deb6114740652b9957bb90bd008aeeff2ae22',
  '3c38aafb0579dafe18bb584dce2786ccaab6835245f2979af4bb7dd2b6b90775',
  '135916c7098cd3db913f1513826f60a601d834d55b8ce3199fba861d3299ea07',
  '7d084f36695b4a19b1904fd8e1c012b34bf695a4c22989c1997ad3dd32331fff',
  'c3136f593290df45b93c312c18c9c7ab815e9ab4a9fc7101b1eac66db868a200',
]);

/** Real birth date, canonical YYYY-MM-DD. */
const DATE_HASHES = new Set(['6f443d4600db4cc104a04cb56ec4925ab68dc5d3a4b850db32c51540e6d7a730']);

/** The one spelling of the child's first name the founder allows in the files below (D-118). A hash, never the value. */
const FIRST_NAME_HASH = '177b773d483d3fe541cd127ca95b62d7099e80651206c6ab7d6aa63eaa3bdc2c';
/** Files whose contents may hold an allowed name: path -> hashes allowed there. Contents only: a path is never exempt. */
export const NAME_ALLOWED_IN: Record<string, ReadonlySet<string>> = {
  'apps/web/src/content/site.ts': new Set([FIRST_NAME_HASH]),
};
const withoutAllowed = (names: Set<string>, allowed?: ReadonlySet<string>): Set<string> =>
  allowed ? new Set([...names].filter((h) => !allowed.has(h))) : names;

/** This file, by its path from the repository root. */
const SELF = 'packages/content/test/no-real-family-data.test.ts';
const SKIP = new Set(['package-lock.json', SELF]);
const MAX_BYTES = 5 * 1024 * 1024;
/** Images, PDFs, fonts and media: read as latin1, not skipped (the journey record holds ~150 of them). */
const BINARY_EXT = /\.(png|jpe?g|gif|webp|pdf|ttf|otf|woff2?|m4a|wav|mp3|mp4|mov|zip|ico)$/i;
/**
 * Text-like runs in a binary-ish file's latin1 text, the only part searched for names: 12 or more
 * printable characters (ASCII 0x20-0x7e, or a latin1 letter just before one, as in latin1 PDF
 * metadata), or a printable run of any length with a NUL byte on each side (a C string).
 */
const PRINTABLE = '(?:[\\x20-\\x7e]|[\\xc0-\\xd6\\xd8-\\xf6\\xf8-\\xff](?=[\\x20-\\x7e]))';
const BINARY_TEXT = new RegExp(`${PRINTABLE}{12,}|(?<=\\x00)${PRINTABLE}+(?=\\x00)`, 'g');
/** The list proves nothing without these: the root CLAUDE.md, and this file at its root path (so ROOT is the root). */
const LIST_MARKERS = ['CLAUDE.md', SELF];
/** Extensions a printed path may keep. None is a guarded token (tested below). */
const SHOWN_EXTS = [
  ...['md', 'mdx', 'txt', 'ts', 'tsx', 'js', 'mjs', 'cjs', 'json', 'yml', 'yaml', 'sql', 'html', 'css', 'svg', 'sh', 'toml', 'bin'],
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'ttf', 'otf', 'woff', 'woff2', 'm4a', 'wav', 'mp3', 'mp4', 'mov', 'zip', 'ico'],
];
const NONE = new Set<string>();

// BL-443: the same few thousand words recur across the repository's files; hashing each once is the same
// answer as hashing it every time.
const SHA_MEMO = new Map<string, string>();
const sha = (s: string) => {
  let h = SHA_MEMO.get(s);
  if (h === undefined) {
    h = createHash('sha256').update(s, 'utf8').digest('hex');
    SHA_MEMO.set(s, h);
  }
  return h;
};
const pad = (n: string | number) => String(n).padStart(2, '0');
const iso = (y: string | number, m: string | number, d: string | number) => `${y}-${pad(m)}-${pad(d)}`;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const MONTH_RE = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

/** Every date-like substring, as canonical YYYY-MM-DD candidates. */
export function dateCandidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) out.push(iso(m[1], m[2], m[3]));
  for (const m of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g)) out.push(iso(m[3], m[1], m[2]), iso(m[3], m[2], m[1]));
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?,?\\s+(\\d{4})\\b`, 'gi'))) {
    out.push(iso(m[3], monthOf(m[2]), m[1]));
  }
  for (const m of text.matchAll(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'))) {
    out.push(iso(m[3], monthOf(m[1]), m[2]));
  }
  return out;
}

const ASCII_WORD = /^[\x00-\x7f]+$/;

/** Lowercase NFC word tokens, plus a copy with combining marks removed. */
export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.normalize('NFC').matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const t = m[0].toLowerCase();
    out.push(t);
    // BL-443: an ASCII word has no combining marks, so its bare copy is itself; this skips three string passes
    // for nearly every word of the repository.
    if (ASCII_WORD.test(t)) continue;
    const bare = t.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
    if (bare !== t) out.push(bare);
  }
  return out;
}

export function findings(text: string, names = NAME_HASHES, dates = DATE_HASHES): string[] {
  const hits = new Set<string>();
  for (const t of new Set(tokens(text))) if (names.has(sha(t))) hits.add('real family name');
  for (const d of dateCandidates(text)) if (dates.has(sha(d))) hits.add('real birth date');
  return [...hits];
}

/**
 * Findings in a file's contents. A text file is read as UTF-8 and every word counts. A binary-ish
 * file (BINARY_EXT, or any file with a NUL byte) is read as latin1, one character per byte: dates
 * are looked for in all of it, names only in its text-like runs (BINARY_TEXT).
 */
export function contentFindings(file: string, bytes: Buffer, names = NAME_HASHES, dates = DATE_HASHES): string[] {
  if (!BINARY_EXT.test(file)) {
    const text = bytes.toString('utf8');
    if (!text.includes('\0')) return findings(text, names, dates);
  }
  const text = bytes.toString('latin1');
  const hits = findings((text.match(BINARY_TEXT) ?? []).join('\n'), names, NONE);
  if (dateCandidates(text).some((d) => dates.has(sha(d)))) hits.push('real birth date');
  return hits;
}

/**
 * A path as a failure may print it: the first 8 hex digits of its SHA-256, plus its extension when
 * that is a common one (SHOWN_EXTS). Masking only what the guard recognises would still
 * print a name glued into a file name, or a date form the matcher misses; a hash prints neither.
 */
export function shown(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return sha(path).slice(0, 8) + (SHOWN_EXTS.includes(ext) ? `.${ext}` : '');
}

/**
 * Every finding, as "<path>: <kind>", never the value. `read` returns a file's bytes, or null to
 * skip it on purpose (over MAX_BYTES), and throws when the file cannot be read. Throws when the list
 * lacks a LIST_MARKERS entry or a listed file cannot be read: the scan would prove less than it says.
 */
export function scan(
  files: string[],
  read: (file: string) => Buffer | null,
  names = NAME_HASHES,
  dates = DATE_HASHES,
  allowed: Record<string, ReadonlySet<string>> = NAME_ALLOWED_IN,
): string[] {
  const absent = LIST_MARKERS.filter((m) => !files.includes(m));
  if (absent.length) {
    throw new Error(`The file list (${files.length} files) lacks ${absent.join(' and ')}: it is empty or not the repository root's, so the scan would prove nothing.`);
  }
  const bad: string[] = [];
  const unread: string[] = [];
  for (const f of files) {
    const hits = findings(f, names, dates).map((kind) => `${kind} in the path`);
    if (!SKIP.has(f)) {
      let bytes: Buffer | null = null;
      try {
        bytes = read(f);
      } catch {
        unread.push(shown(f));
      }
      if (bytes) {
        // An own key only: a file named constructor, __proto__ or toString gets no allowance, and no crash.
        const allowedHere = Object.hasOwn(allowed, f) ? allowed[f] : undefined;
        hits.push(...contentFindings(f, bytes, withoutAllowed(names, allowedHere), dates));
      }
    }
    if (hits.length) bad.push(`${shown(f)}: ${hits.join(', ')}`);
  }
  if (unread.length) {
    const rest = bad.length ? ` Findings in the rest: ${bad.join('; ')}` : '';
    throw new Error(
      `The scan is incomplete: ${unread.length} listed file(s) could not be read (a sparse checkout, a file deleted in the working tree, or a submodule): ${unread.slice(0, 10).join(', ')}.${rest}`,
    );
  }
  return bad;
}

const ROOT = join(__dirname, '../../..');

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
}

/** A tracked file's bytes, or null when it is over MAX_BYTES. Throws when it cannot be read. */
function readTracked(file: string): Buffer | null {
  const path = join(ROOT, file);
  return statSync(path).size > MAX_BYTES ? null : readFileSync(path);
}

/**
 * [FR-AIS-35] The engine's golden and regression corpora (docs/qa/ENGINE_REGRESSION.md): the golden cases and their
 * recorded outputs, and the hand-written regression corpus with its snapshots and per-language files. They are the
 * engine's own record of what it was given, so they hold the fictional family only. The whole-repository scan below
 * already reads them; this is the corpus check on its own, so a corpus folder that moves or empties fails here.
 */
export const CORPUS_DIRS = ['packages/core/test/golden/', 'packages/core/test/regression/'] as const;
export const CORPUS_FILES = ['packages/core/test/golden.test.ts'] as const;
export const isCorpusFile = (f: string): boolean => CORPUS_DIRS.some((d) => f.startsWith(d)) || (CORPUS_FILES as readonly string[]).includes(f);

/**
 * Findings in the corpus files of `files`, as "<hashed path>: <kind>". No allowance applies (D-118 covers only the
 * website copy). Throws when the list holds no corpus file or a corpus file cannot be read in full.
 */
export function corpusScan(files: string[], read: (file: string) => Buffer | null, names = NAME_HASHES, dates = DATE_HASHES): string[] {
  const corpus = files.filter(isCorpusFile);
  if (!corpus.length) throw new Error('No golden or regression corpus file in the list: the corpus check would prove nothing.');
  const bad: string[] = [];
  for (const f of corpus) {
    const bytes = read(f);
    if (!bytes) throw new Error(`A corpus file is over ${MAX_BYTES} bytes and was not read: ${shown(f)}.`);
    const hits = [...findings(f, names, dates).map((kind) => `${kind} in the path`), ...contentFindings(f, bytes, names, dates)];
    if (hits.length) bad.push(`${shown(f)}: ${hits.join(', ')}`);
  }
  return bad;
}

describe('[FR-AIS-35] the golden and regression corpora are fictional', () => {
  // Invented for these tests and hashed the way a real name is; not anyone's name or birthday.
  const PLANT = new Set([sha('Plantedname'.toLowerCase().normalize('NFC'))]);
  const PLANT_DATE = new Set([sha('1999-09-09')]);
  const tree = (files: Record<string, string>) => (f: string) => {
    if (!(f in files)) throw new Error(`ENOENT: ${f}`);
    return Buffer.from(files[f]);
  };

  it('[FR-AIS-35] the corpus check reads every golden and regression file and finds no string on the real-family hash list', () => {
    const tracked = trackedFiles();
    const corpus = tracked.filter(isCorpusFile);
    for (const f of ['packages/core/test/golden/cases.ts', 'packages/core/test/golden.test.ts', 'packages/core/test/regression/engine-corpus.ts', 'packages/core/test/regression/snapshots/engine-v8.json']) {
      expect(corpus, f).toContain(f);
    }
    expect(corpus.length).toBeGreaterThanOrEqual(15);
    // Fictional and hand-typed: the corpus is written about the Asha family.
    for (const f of ['packages/core/test/golden/cases.ts', 'packages/core/test/regression/engine-corpus.ts']) {
      expect(readFileSync(join(ROOT, f), 'utf8'), f).toMatch(/\bAsha\b/);
    }
    expect(corpusScan(tracked, readTracked), 'Replace with the fictional family "Asha" (CLAUDE.md); paths are hashed, see the header to find them').toEqual([]);
  });

  it('[FR-AIS-35] a planted real-family string in a golden or regression file fails the corpus check, by hashed path only', () => {
    const files: Record<string, string> = {
      'packages/core/test/golden/cases.ts': "export const CASES = [{ raw: 'Asha laughed at the rain.' }];\n",
      'packages/core/test/golden/engine-v9.json': '{"items":{"a":{"text":"Plantedname laughed at the rain."}}}\n',
      'packages/core/test/regression/engine-corpus.ts': "export const ITEMS = [{ raw: 'Asha was born on 1999-09-09.' }];\n",
      'packages/core/test/regression/plantedname.test.ts': "it('x', () => {});\n",
      'packages/core/test/golden.test.ts': '// Asha only\n',
      // Outside the corpus: the whole-repository scan's business, not this check's.
      'packages/core/test/verify.test.ts': 'Plantedname\n',
    };
    const out = corpusScan(Object.keys(files), tree(files), PLANT, PLANT_DATE);
    expect(out).toEqual([
      `${shown('packages/core/test/golden/engine-v9.json')}: real family name`,
      `${shown('packages/core/test/regression/engine-corpus.ts')}: real birth date`,
      `${shown('packages/core/test/regression/plantedname.test.ts')}: real family name in the path`,
    ]);
    expect(out.join('\n')).not.toMatch(/planted|1999/i);
    // The same corpus with the fictional family only passes.
    const clean: Record<string, string> = { ...files, 'packages/core/test/golden/engine-v9.json': '{}\n', 'packages/core/test/regression/engine-corpus.ts': '[]\n' };
    delete clean['packages/core/test/regression/plantedname.test.ts'];
    expect(corpusScan(Object.keys(clean), tree(clean), PLANT, PLANT_DATE)).toEqual([]);
  });

  it('[FR-AIS-35] the corpus check fails closed: no corpus file in the list, or one it cannot read', () => {
    expect(() => corpusScan(['CLAUDE.md'], tree({ 'CLAUDE.md': '#\n' }), PLANT)).toThrow(/No golden or regression corpus file/);
    expect(() => corpusScan(['packages/core/test/golden/cases.ts'], tree({}), PLANT)).toThrow(/ENOENT/);
    expect(() => corpusScan(['packages/core/test/golden/cases.ts'], () => null, PLANT)).toThrow(/was not read/);
  });

  it('[FR-AIS-35] ENGINE_REGRESSION.md states the corpus is text only, what it cannot prove, and that expectations are hand-written', () => {
    const doc = readFileSync(join(ROOT, 'docs', 'qa', 'ENGINE_REGRESSION.md'), 'utf8');
    expect(doc).toMatch(/^## What the corpus cannot prove$/m);
    expect(doc).toMatch(/It is text only\./);
    expect(doc).toMatch(/hand-written expectation on each corpus item is not copied from engine output/);
  });
});

describe('no real family details in tracked files', () => {
  it('the guard recognises the fictional family as safe', () => {
    expect(findings('Asha (Ashu) was born 2025-04-12, on 12 April 2025.')).toEqual([]);
    expect(findings('आशा, آشا, Nina, Tara, Neela')).toEqual([]);
  });

  describe('the scan, proved with an invented token hashed the way a real name is', () => {
    // Not anyone's name or birthday: made up for these tests, hashed as the header says.
    const PLANT = new Set([sha('Plantedname'.toLowerCase().normalize('NFC'))]);
    const PLANT_DATE = new Set([sha('1999-09-09')]);
    const tree = (files: Record<string, Buffer>) => (f: string) => {
      if (!(f in files)) throw new Error(`ENOENT: ${f}`);
      return files[f];
    };
    const base = { 'CLAUDE.md': Buffer.from('# CLAUDE.md\n') };
    const list = (...more: string[]) => [...LIST_MARKERS, ...more];

    it('catches a name or a date that is in a path, and prints every path as a hash', () => {
      const files: Record<string, Buffer> = {
        'docs/plantedname-notes.md': Buffer.from('Asha slept.\n'),
        'docs/plantedname-both.md': Buffer.from('Plantedname\n'),
        'docs/1999-09-09-notes.md': Buffer.from('Asha woke.\n'),
        // Forms the matcher does not know, in files whose contents hit, so their paths are printed.
        'docs/plantedname2-glued.md': Buffer.from('Plantedname\n'),
        'docs/19990909-compact.md': Buffer.from('Plantedname\n'),
        'docs/1999-09-09_underscore.md': Buffer.from('Plantedname\n'),
      };
      const out = scan(list(...Object.keys(files)), tree({ ...base, ...files }), PLANT, PLANT_DATE);
      expect(out.map((line) => line.replace(/^[0-9a-f]{8}\.md: /, '<hash>.md: '))).toEqual([
        '<hash>.md: real family name in the path',
        '<hash>.md: real family name in the path, real family name',
        '<hash>.md: real birth date in the path',
        '<hash>.md: real family name',
        '<hash>.md: real family name',
        '<hash>.md: real family name',
      ]);
      expect(out.join('\n')).not.toMatch(/planted|1999|0909|09-09/i);
      expect(out[0]).toBe(`${sha('docs/plantedname-notes.md').slice(0, 8)}.md: real family name in the path`);
    });

    it('lets a listed file carry an allowed name, and nothing else: not another name, file, path or date', () => {
      // Two invented names, the allowance covering only the first, as the real one covers one of several hashes.
      const TWO = new Set([...PLANT, sha('Secondplant'.toLowerCase().normalize('NFC'))]);
      const ALLOW = { 'docs/ok.md': PLANT, 'docs/plantedname-path.md': PLANT, 'docs/dated.md': PLANT };
      const files: Record<string, Buffer> = {
        'docs/ok.md': Buffer.from('Plantedname\n'),
        'docs/other.md': Buffer.from('Plantedname\n'),
        'docs/plantedname-path.md': Buffer.from('Fine words.\n'),
        'docs/dated.md': Buffer.from('1999-09-09\n'),
      };
      const withOk = (text: string) =>
        scan(list(...Object.keys(files)), tree({ ...base, ...files, 'docs/ok.md': Buffer.from(text) }), TWO, PLANT_DATE, ALLOW);
      const rest = [
        `${shown('docs/other.md')}: real family name`,
        `${shown('docs/plantedname-path.md')}: real family name in the path`,
        `${shown('docs/dated.md')}: real birth date`,
      ];
      expect(withOk('Plantedname\n')).toEqual(rest);
      // The second name stays blocked inside the allowed file, alone or next to the allowed one.
      expect(withOk('Secondplant\n')).toEqual([`${shown('docs/ok.md')}: real family name`, ...rest]);
      expect(withOk('Plantedname and Secondplant\n')).toEqual([`${shown('docs/ok.md')}: real family name`, ...rest]);
    });

    it('matches a listed file by its exact path only: not its basename, a suffix or another letter case', () => {
      const ALLOW = { 'docs/ok.md': PLANT };
      const near = ['other/ok.md', 'ok.md', 'x/docs/ok.md', 'docs/OK.md', 'Docs/ok.md'];
      const files: Record<string, Buffer> = Object.fromEntries(['docs/ok.md', ...near].map((f) => [f, Buffer.from('Plantedname\n')]));
      expect(scan(list(...Object.keys(files)), tree({ ...base, ...files }), PLANT, PLANT_DATE, ALLOW)).toEqual(
        near.map((f) => `${shown(f)}: real family name`),
      );
    });

    it('gives a file named like an Object.prototype member no allowance, and does not throw', () => {
      const odd = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];
      // fromEntries makes each one an own key, so '__proto__' is a file here, not the prototype.
      const files: Record<string, Buffer> = Object.fromEntries(odd.map((f) => [f, Buffer.from('Plantedname\n')]));
      for (const allowed of [{ 'docs/ok.md': PLANT }, NAME_ALLOWED_IN]) {
        expect(scan(list(...odd), tree({ ...base, ...files }), PLANT, PLANT_DATE, allowed)).toEqual(
          odd.map((f) => `${shown(f)}: real family name`),
        );
      }
    });

    it('the real allowance is one file and one spelling (D-118), and scan applies it by default', () => {
      const KEY = 'apps/web/src/content/site.ts';
      expect(Object.keys(NAME_ALLOWED_IN)).toEqual([KEY]);
      expect([...NAME_ALLOWED_IN[KEY]]).toEqual([FIRST_NAME_HASH]);
      expect(NAME_HASHES.has(FIRST_NAME_HASH)).toBe(true);
      // The real spelling is never written here, so the invented name joins the real allowance for one scan
      // with the default arguments: it must then pass in that file, and only there.
      const [plant] = PLANT;
      const real = NAME_ALLOWED_IN[KEY] as Set<string>;
      real.add(plant);
      try {
        const files: Record<string, Buffer> = { [KEY]: Buffer.from('Plantedname\n'), 'docs/other.md': Buffer.from('Plantedname\n') };
        expect(scan(list(...Object.keys(files)), tree({ ...base, ...files }), PLANT)).toEqual([`${shown('docs/other.md')}: real family name`]);
      } finally {
        real.delete(plant);
      }
      expect([...NAME_ALLOWED_IN[KEY]]).toEqual([FIRST_NAME_HASH]);
    });

    it('keeps only extensions that are not guarded tokens', () => {
      expect(SHOWN_EXTS.flatMap((ext) => findings(ext))).toEqual([]);
      expect(shown('docs/notes.plantedname')).toMatch(/^[0-9a-f]{8}$/);
    });

    it('catches a name in a text-like run of a binary-ish file, read as latin1', () => {
      // A latin1 PDF field: under UTF-8 the accented byte would split the token.
      const pdf = Buffer.concat([
        Buffer.from([0x25, 0x50, 0x44, 0x46, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]),
        Buffer.from('<< /Author (Plant\u00e9dname) >>\n', 'latin1'),
      ]);
      expect(findings(pdf.toString('utf8'), PLANT)).toEqual([]);
      // A C string: a short run with a NUL byte on each side.
      const bin = Buffer.from([0x01, 0xff, 0x00, ...Buffer.from('Plantedname'), 0x00, 0x89]);
      const read = tree({ ...base, 'docs/letter.pdf': pdf, 'data/cache.bin': bin });
      expect(scan(list('docs/letter.pdf', 'data/cache.bin'), read, PLANT)).toEqual([
        `${shown('docs/letter.pdf')}: real family name`,
        `${shown('data/cache.bin')}: real family name`,
      ]);
    });

    it('ignores a word in a binary that is not in a text-like run, and reads text files as before', () => {
      // 11 printable bytes with no NUL on either side: treated as noise, so a name here is missed.
      const noise = Buffer.from([0x89, ...Buffer.from('Plantedname'), 0x1f, 0x8b]);
      expect(contentFindings('docs/photo.png', noise, PLANT)).toEqual([]);
      expect(contentFindings('docs/notes.txt', Buffer.from('Plantedname'), PLANT)).toEqual(['real family name']);
    });

    it('fails on an empty list, a list from the wrong root, or a listed file it cannot read', () => {
      expect(() => scan([], tree(base), PLANT)).toThrow(`lacks CLAUDE.md and ${SELF}`);
      // Listed from a folder that has its own CLAUDE.md: this file's root path is missing.
      expect(() => scan(['CLAUDE.md', 'test/no-real-family-data.test.ts'], tree(base), PLANT)).toThrow(`lacks ${SELF}:`);
      // Outside a sparse checkout, or deleted in the working tree.
      expect(() => scan(list('docs/plantedname-outside.md'), tree(base), PLANT)).toThrow(/1 listed file\(s\) could not be read [^:]*: [0-9a-f]{8}\.md\./);
    });
  });

  it('no tracked file has a real family name or the real birth date in its path or contents', () => {
    // The message names the file and the kind of detail, never the value.
    expect(scan(trackedFiles(), readTracked), 'Replace with the fictional family "Asha" / 2025-04-12 (CLAUDE.md); paths are hashed, see the header to find them').toEqual([]);
  }, 60_000);
});
