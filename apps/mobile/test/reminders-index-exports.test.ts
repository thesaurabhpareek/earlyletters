/// <reference types="node" />
/**
 * BL-1152 item 4: `lib/reminders/index.ts` exports only what other files import through it. Each value it exports must
 * be read through the index by at least one other file: a named import, a member or destructured name of the index
 * imported as a namespace (tests do this), or a key of a mock of it. The planner, the budget and the session key are reached by their own files, so an export nobody reads
 * through the index is dead surface and should go. Type exports are left out: they cost nothing at run time.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const INDEX = join(ROOT, 'src/lib/reminders/index.ts');
const OWN_DIR = join(ROOT, 'src/lib/reminders');
const SELF = __filename;

// A path that names the reminders index: '@/lib/reminders', '../lib/reminders', '../../src/lib/reminders', './reminders'.
const INDEX_PATH = String.raw`(?:@\/lib\/reminders|(?:\.\.\/)+(?:src\/)?lib\/reminders|\.{1,2}\/reminders)(?:\/index)?`;
const IMPORTS_INDEX = new RegExp(String.raw`(?:from|import\(|vi\.mock\()\s*['"]${INDEX_PATH}['"]`);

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

/** The value names the index exports: re-exports (types left out) and its own functions and constants. */
function exportedValues(src: string): string[] {
  const names = new Set<string>();
  for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t || t.startsWith('type ')) continue;
      names.add(t.split(/\s+as\s+/).pop()!.trim());
    }
  }
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+(\w+)/g)) names.add(m[1]);
  return [...names].sort();
}

/** The names a file reads through the index: named imports, a namespace's members or destructuring, and mock keys. */
function namesReadThroughIndex(text: string): Set<string> {
  const out = new Set<string>();
  const add = (list: string) => {
    for (const part of list.split(',')) {
      const t = part.trim().replace(/^type\s+/, '');
      if (t) out.add(t.split(/\s*(?:as|:)\s*/)[0].trim());
    }
  };
  for (const m of text.matchAll(new RegExp(String.raw`import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]${INDEX_PATH}['"]`, 'g'))) add(m[1]);
  const spaces = [
    ...text.matchAll(new RegExp(String.raw`(?:const|let)\s+(\w+)\s*=\s*await\s+import\(\s*['"]${INDEX_PATH}['"]\s*\)`, 'g')),
    ...text.matchAll(new RegExp(String.raw`import\s*\*\s*as\s+(\w+)\s+from\s*['"]${INDEX_PATH}['"]`, 'g')),
  ].map((m) => m[1]);
  for (const v of spaces) {
    for (const m of text.matchAll(new RegExp(String.raw`\b${v}\.(\w+)`, 'g'))) out.add(m[1]);
    for (const m of text.matchAll(new RegExp(String.raw`\{([^{}]*)\}\s*=\s*${v}\b`, 'g'))) add(m[1]);
  }
  for (const m of text.matchAll(new RegExp(String.raw`vi\.mock\(\s*['"]${INDEX_PATH}['"][\s\S]*?\}\)\s*\)`, 'g'))) {
    for (const k of m[0].matchAll(/(\w+)\s*:/g)) out.add(k[1]);
  }
  return out;
}

describe('[BL-1152] the reminders index exports only what other files read through it', () => {
  const index = readFileSync(INDEX, 'utf8');
  const names = exportedValues(index);
  const readers = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'test'))]
    .filter((f) => !f.startsWith(OWN_DIR) && f !== SELF)
    .map((f) => ({ f, text: readFileSync(f, 'utf8') }))
    .filter(({ text }) => IMPORTS_INDEX.test(text));

  it('finds the index, its exports and the files that import it, so the check below is not empty', () => {
    expect(names.length).toBeGreaterThan(10);
    expect(names).toContain('startReminders');
    expect(readers.length).toBeGreaterThan(5);
    expect(readers.map(({ f }) => relative(ROOT, f))).toContain('src/app/_layout.tsx');
  });

  it('every value it exports is named by at least one file that imports the index', () => {
    const read = new Set(readers.flatMap(({ text }) => [...namesReadThroughIndex(text)]));
    const unread = names.filter((n) => !read.has(n));
    expect(unread, 'exported by lib/reminders/index.ts but read by no file through it').toEqual([]);
  });
});
