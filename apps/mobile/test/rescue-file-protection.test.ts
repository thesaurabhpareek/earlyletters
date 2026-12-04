/// <reference types="node" />
/**
 * [BL-2377] The rescue file keeps the app's default protection class (docs/privacy/proposed/bl-2377-rescue-file.md,
 * "Protection and backup"): NSFileProtectionCompleteUntilFirstUserAuthentication, the app-wide default that
 * app.config.ts declares (PSEC-05; config.test.ts holds the declaration), the same as scribe.db and the days file.
 * Privacy chose the default over Complete, which would refuse the write while the phone is locked, the background case
 * this file exists for. The class is not set per file, so what can drift is what days-file-protection.test.ts pins for
 * the days file, and this file pins the same two things for the rescue folder:
 *   (a) the folder moves out of the app's own Library/Application Support (on iOS: into Documents, Caches or tmp), or
 *       the folder rule stops failing closed on a layout it does not know;
 *   (b) the rescue code passes a protection option, weaker or otherwise: a protection key, an NSFileProtection string,
 *       or any option to create, write or move beyond where-and-whether-to-overwrite.
 * (a) and (b) run the real expoRescuePort over the expo-file-system stand-in and record every option and native call;
 * (b) also pins every source under src/lib/rescue by its syntax tree. A pin only proves the code asks for nothing
 * weaker; the class on a real file is a device check (the release gate in the doc). Fictional data only.
 * Mutants run by hand (see the PR): the iOS folder moved to Documents; a protection option added to create.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { androidContainer, createDisk, iosContainer, type Container, type Disk } from './helpers/expo-fs-standin';

const h = vi.hoisted(() => ({
  disk: null as unknown as Disk,
  excluded: new Set<string>(),
  /** Every call into expo-file-system that takes options, with its arguments after the content (if any). */
  calls: [] as { op: string; options: unknown[] }[],
  /** Every ScribeFiles method the rescue code reached for, by name. */
  native: [] as string[],
}));

vi.mock('expo-file-system', async () => {
  const fs = (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk);
  const wrap = (proto: Record<string, unknown>, method: string, op: string, skip: number) => {
    const real = proto[method] as (...a: unknown[]) => unknown;
    proto[method] = function (this: unknown, ...args: unknown[]) {
      h.calls.push({ op, options: args.slice(skip) });
      return real.apply(this, args);
    };
  };
  wrap(fs.File.prototype as never, 'create', 'File.create', 0);
  wrap(fs.File.prototype as never, 'write', 'File.write', 1);
  wrap(fs.File.prototype as never, 'moveSync', 'File.moveSync', 1);
  const { moveSync } = fs.File.prototype;
  fs.File.prototype.moveSync = function (this: { uri: string }, to: { uri: string }, o?: { overwrite?: boolean }) {
    moveSync.call(this, to, o);
    if (h.excluded.delete(this.uri)) h.excluded.add(to.uri); // a rename keeps the backup attribute on iOS
  };
  wrap(fs.File.prototype as never, 'delete', 'File.delete', 0);
  wrap(fs.Directory.prototype as never, 'create', 'Directory.create', 0);
  wrap(fs.Directory.prototype as never, 'delete', 'Directory.delete', 0);
  return fs;
});

vi.mock('../modules/scribe-files', () => {
  const real: Record<string, (...a: never[]) => unknown> = {
    setExcludedFromBackup: (uri: string, on: boolean) => (on ? h.excluded.add(uri) : h.excluded.delete(uri)),
    isExcludedFromBackup: (uri: string) => h.excluded.has(uri),
  };
  // A Proxy, so a call to a method the module does not have today (a protection setter) is seen, not just a TypeError.
  const ScribeFiles = new Proxy(real, {
    get(target, name) {
      if (typeof name === 'string') h.native.push(name);
      return typeof name === 'string' && name in target ? target[name] : () => undefined;
    },
  });
  return { ScribeFiles };
});

const { expoRescuePort, readRescueFile, removeRescueFile, sweepRescueTemp, writeRescueFile } = await import('../src/lib/rescue/store-file');
const { RESCUE_FOLDER } = await import('../src/lib/rescue/rescue.logic');

const NAME = 'w-0199a5b0-0000-7000-8000-0000000a5a01.json';
const TEXT = JSON.stringify({ v: 1, owner: 'local', surface: 'w', words: 'Asha, a synthetic line.' });
const strip = (u: string) => u.replace(/\/+$/, '');

function use(c: Container): Disk {
  h.disk = createDisk(c);
  h.excluded = new Set();
  h.calls = [];
  h.native = [];
  return h.disk;
}

function added(before: { files: Set<string>; dirs: Set<string> }): string[] {
  return [...[...h.disk.files.keys()].filter((u) => !before.files.has(u)), ...[...h.disk.dirs].filter((u) => !before.dirs.has(u))];
}
const snapshot = () => ({ files: new Set(h.disk.files.keys()), dirs: new Set(h.disk.dirs) });

/** One full life of a file through the real port: write, read back, sweep, write over it, remove, erase. */
function cycle(): void {
  const port = expoRescuePort();
  expect(port).not.toBeNull();
  expect(writeRescueFile(port!, NAME, TEXT)).toBe(true);
  expect(readRescueFile(port!, NAME)).toEqual({ state: 'text', text: TEXT });
  sweepRescueTemp(port!);
  expect(writeRescueFile(port!, NAME, TEXT)).toBe(true); // a second write moves over the first
  expect(removeRescueFile(port!, NAME)).toBe(true);
  expect(writeRescueFile(port!, NAME, TEXT)).toBe(true);
  expect(port!.removeAll()).toBe(true);
}

const IOS = iosContainer('6F0C3A2E-ASHA-4C1B-9D55-RESC00002377');
const iosRoot = strip(IOS.documents).replace(/\/Documents$/, '');
const IOS_RESCUE = `${iosRoot}/Library/Application%20Support/${RESCUE_FOLDER}`;

describe('[BL-2377] the rescue folder stays in the app\'s own Application Support folder', () => {
  beforeEach(() => {
    use(IOS);
  });

  it('on iOS every file and folder it makes is under <container>/Library/Application Support/rescue, never Documents or Caches', () => {
    const before = snapshot();
    expect(writeRescueFile(expoRescuePort()!, NAME, TEXT)).toBe(true);
    expect(h.disk.files.has(`${IOS_RESCUE}/${NAME}`)).toBe(true);
    const made = added(before);
    expect(made.length).toBeGreaterThan(0);
    for (const u of made) expect(u === IOS_RESCUE || u.startsWith(`${IOS_RESCUE}/`) || IOS_RESCUE.startsWith(`${u}/`)).toBe(true);
    for (const u of h.disk.files.keys()) {
      expect(u.startsWith(strip(IOS.documents))).toBe(false);
      expect(u.startsWith(strip(IOS.caches))).toBe(false);
    }
  });

  it('on Android the file is under the app\'s own files/rescue', () => {
    const disk = use(androidContainer());
    const files = strip(disk.documents);
    const before = snapshot();
    expect(writeRescueFile(expoRescuePort()!, NAME, TEXT)).toBe(true);
    expect(h.disk.files.has(`${files}/${RESCUE_FOLDER}/${NAME}`)).toBe(true);
    for (const u of added(before)) expect(u === `${files}/${RESCUE_FOLDER}` || u.startsWith(`${files}/${RESCUE_FOLDER}/`)).toBe(true);
  });

  it('an unknown layout gives no port and makes nothing on disk (fail closed)', () => {
    const odd: Container[] = [
      { documents: 'file:///var/mobile/Containers/Shared/AppGroup/ASHA-0000/', caches: 'file:///var/mobile/Containers/Shared/AppGroup/ASHA-0000/Caches/', os: 'ios' },
      { documents: `${IOS.documents}inner/`, caches: IOS.caches, os: 'ios' },
      { documents: 'file:///data/user/0/org.example.standin/files/inner/', caches: 'file:///data/user/0/org.example.standin/cache/', os: 'android' },
    ];
    for (const c of odd) {
      use(c);
      const before = snapshot();
      expect(expoRescuePort()).toBeNull();
      expect(added(before)).toEqual([]);
    }
  });
});

/** Options that only say where and whether to replace. Anything else (a protection key above all) is a review question. */
const ALLOWED: Record<string, readonly string[]> = {
  'File.create': ['overwrite', 'intermediates'],
  'Directory.create': ['intermediates', 'idempotent', 'overwrite'],
  'File.move': ['overwrite'],
  'File.moveSync': ['overwrite'],
  'Directory.delete': [],
  'File.write': [],
  'File.delete': [],
};
const NATIVE_ALLOWED = ['setExcludedFromBackup', 'isExcludedFromBackup'];
const PROTECTION = /protect/i; // protection, NSFileProtection*, FileProtectionType, completeFileProtection, dataProtection

/** Calls whose options could carry a protection class: expo-file-system's create, write, move, copy and the port's rename. */
const OPTION_CALLS = new Set(['create', 'write', 'move', 'moveSync', 'copy', 'rename', 'createFile', 'writeAsStringAsync', 'moveAsync', 'copyAsync', 'makeDirectoryAsync']);
const OPTION_KEYS = new Set(['overwrite', 'intermediates', 'idempotent', 'encoding', 'append']);

/** What the syntax of one source says about protection: names and strings that mention it, and option keys outside the allow-list. */
function findings(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const visit = (n: ts.Node) => {
    if ((ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) && PROTECTION.test(n.text)) out.push(`${at(n)} name ${n.text}`);
    if ((ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n)) && PROTECTION.test(n.text)) out.push(`${at(n)} string ${n.text}`);
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : '';
      if (OPTION_CALLS.has(name)) {
        for (const a of n.arguments) {
          if (!ts.isObjectLiteralExpression(a)) continue;
          for (const p of a.properties) {
            const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
            if (key === null || !OPTION_KEYS.has(key)) out.push(`${at(p)} option ${key ?? p.getText(sf)} on ${name}`);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe('[BL-2377] the rescue code passes no protection option, so the file takes the app-wide default', () => {
  for (const [name, c] of [['iOS', IOS], ['Android', androidContainer()]] as const) {
    it(`a full write, read, sweep, remove and erase on ${name} passes only where-and-overwrite options and calls no protection setter`, () => {
      use(c);
      cycle();
      expect(h.calls.map((x) => x.op)).toEqual(expect.arrayContaining(['Directory.create', 'File.create', 'File.write', 'File.moveSync']));
      for (const { op, options } of h.calls) {
        expect(Object.keys(ALLOWED)).toContain(op);
        for (const o of options) {
          if (o === undefined) continue;
          expect(typeof o, `${op} took a non-object option`).toBe('object');
          const keys = Object.keys(o as object);
          expect(keys.filter((k) => !ALLOWED[op].includes(k)), `${op} options`).toEqual([]);
          expect(JSON.stringify(o)).not.toMatch(PROTECTION);
        }
      }
      for (const m of h.native) expect(NATIVE_ALLOWED, `ScribeFiles.${m}`).toContain(m);
    });
  }
});

const RESCUE_SRC = join(__dirname, '..', 'src', 'lib', 'rescue');
function walk(dir: string, out: string[] = []): string[] {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, d.name);
    if (d.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(d.name)) out.push(p);
  }
  return out;
}

describe('[BL-2377] source pin: no code under src/lib/rescue names a protection class or passes a protection option', () => {
  it('the pin reads the rescue code (not an empty folder) and finds nothing', () => {
    const files = walk(RESCUE_SRC);
    expect(files.map((f) => f.slice(RESCUE_SRC.length + 1)).sort()).toEqual(expect.arrayContaining(['index.ts', 'rescue.logic.ts', 'store-file.ts', 'surfaces.ts']));
    expect(readFileSync(join(RESCUE_SRC, 'store-file.ts'), 'utf8')).toMatch(/from 'expo-file-system'/);
    expect(files.flatMap((f) => findings(f.slice(RESCUE_SRC.length + 1), readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('the pin itself catches each shape of a protection option, the synchronous move included', () => {
    const shapes = [
      "f.create({ overwrite: true, protection: 'none' });",
      "f.write(t, { encoding: 'utf8', fileProtection: x });",
      "f.moveSync(g, { overwrite: true, attributes: a });",
      "const c = 'NSFileProtectionNone';",
      'ScribeFiles?.setFileProtection(f.uri, c);',
      'f.create({ overwrite: true, ...opts });',
    ];
    for (const s of shapes) expect(findings('mutant.ts', s), s).not.toEqual([]);
    expect(findings('ok.ts', "f.create({ overwrite: true }); f.moveSync(g, { overwrite: true }); dir.create({ intermediates: true, idempotent: true });")).toEqual([]);
  });
});
