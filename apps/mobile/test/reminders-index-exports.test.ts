/// <reference types="node" />
/**
 * BL-1152 item 4: `lib/reminders/index.ts` exports only what other files read through it. Each value it exports must
 * be read through the index by at least one other file in src or test: a named import, a destructured name of
 * `await import(index)`, or a member or destructured name of the index imported as a namespace. Tests count as readers
 * (Karma's reading of "what other modules import": the index is the reminders module's surface, and the tests use it).
 * A mock key is not a read. Type exports are left out: they cost nothing at run time. The index may not use
 * `export *`, which would hide what it exports from this check.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const SRC = join(ROOT, 'src');
const OWN_DIR = join(SRC, 'lib/reminders');
const INDEX = join(OWN_DIR, 'index.ts');
const SELF = __filename;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** True when an import specifier, written in `file`, names the reminders index. */
function isIndex(spec: string, file: string): boolean {
  const target = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(file), spec) : null;
  return target === OWN_DIR || target === join(OWN_DIR, 'index') || target === INDEX;
}

/** Splits `a, b as c, type T, d: e` into the names read: a, b, d (types left out). */
function namesIn(list: string): string[] {
  return list
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith('type '))
    .map((p) => p.split(/\s+as\s+|\s*:\s*/)[0].trim())
    .filter((p) => /^\w+$/.test(p));
}

/** The value names the index exports: re-exports and local export lists (types left out), functions, classes, constants. */
function exportedValues(src: string): string[] {
  const names = new Set<string>();
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (t && !t.startsWith('type ')) names.add(t.split(/\s+as\s+/).pop()!.trim());
    }
  }
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class|enum)\s+(\w+)/g)) names.add(m[1]);
  return [...names].sort();
}

/** The names a file reads through the index, or null when it does not import the index at all. */
function namesReadThroughIndex(text: string, file: string): Set<string> | null {
  const out = new Set<string>();
  let imports = false;
  for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!isIndex(m[2], file)) continue;
    imports = true;
    for (const n of namesIn(m[1])) out.add(n);
  }
  for (const m of text.matchAll(/(?:const|let)\s*\{([^{}]*)\}\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (!isIndex(m[2], file)) continue;
    imports = true;
    for (const n of namesIn(m[1])) out.add(n);
  }
  const spaces: string[] = [];
  for (const m of text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g)) if (isIndex(m[2], file)) spaces.push(m[1]);
  for (const m of text.matchAll(/import\s*\*\s*as\s+(\w+)\s+from\s*['"]([^'"]+)['"]/g)) if (isIndex(m[2], file)) spaces.push(m[1]);
  for (const v of spaces) {
    imports = true;
    // A member read `v.name`, not inside a string ('reminders.session') and not deep in a chain (a.reminders.help).
    for (const m of text.matchAll(new RegExp(String.raw`(?<![\w.'"\x60/-])${v}\.(\w+)`, 'g'))) out.add(m[1]);
    for (const m of text.matchAll(new RegExp(String.raw`\{([^{}]*)\}\s*=\s*${v}\b`, 'g'))) for (const n of namesIn(m[1])) out.add(n);
  }
  return imports ? out : null;
}

describe('[BL-1152] the reminders index exports only what other files read through it', () => {
  const index = readFileSync(INDEX, 'utf8');
  const names = exportedValues(index);
  const readers = [...sourceFiles(SRC), ...sourceFiles(join(ROOT, 'test'))]
    .filter((f) => !f.startsWith(OWN_DIR + '/') && f !== SELF)
    .map((f) => ({ f, read: namesReadThroughIndex(readFileSync(f, 'utf8'), f) }))
    .filter((r): r is { f: string; read: Set<string> } => r.read !== null);

  it('finds the index, its exports and the files that import it, so the check below is not empty', () => {
    expect(names.length).toBeGreaterThan(10);
    expect(names).toContain('startReminders');
    expect(readers.length).toBeGreaterThan(5);
    const files = readers.map(({ f }) => relative(ROOT, f));
    expect(files).toContain('src/app/_layout.tsx'); // a named import
    expect(files).toContain('test/reminders-session.test.ts'); // a namespace
  });

  it('the index has no `export *`, so every name it exports is listed and checked', () => {
    expect(index).not.toMatch(/export\s*\*/);
  });

  it('every value it exports is read through the index by at least one other file', () => {
    const read = new Set(readers.flatMap(({ read }) => [...read]));
    const unread = names.filter((n) => !read.has(n));
    expect(unread, 'exported by lib/reminders/index.ts but read by no file through it').toEqual([]);
  });
});
