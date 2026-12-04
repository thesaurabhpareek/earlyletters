/// <reference types="node" />
/**
 * [BL-2378] Two pins for Tonight's room read (lib/tonight/room.ts `readRoom`, the one app/(tabs)/index.tsx calls).
 *
 * 1. Quiet-day mark: today's mark is written the way the "Not much today" tap writes it (start-capture.ts runs
 *    keepQuietDay against the store's listEntries and saveEntry), and readRoom().markToday is true on that day and
 *    false on a day without one. A `markToday: false` (or `true`) hard-coded in room.ts fails here.
 * 2. Log canary at unit level: readRoom on the fictional family Asha (child "Asha", letters and a typed draft that
 *    say "Asha") writes nothing to console, stdout or stderr that holds the child's name or any letter's or draft's
 *    words. Before this, only the web journeys' canary (e2e-web, BL-415) watched this read, and they are skipped
 *    in CI. The app has no logger module of its own: its log lines go to console (lib/resilience/global-errors.ts),
 *    so every console method (dir, dirxml and table too) plus stdout and stderr are the sinks, hooked here much as
 *    test/support/media-log-canary.ts hooks them (that harness is not imported: test/media-switches.test.ts allows
 *    one importer, because it names the media switches) and matched by the repo's rules (e2e-web/support/log-canary.ts),
 *    plus any 16-character run of a letter's or draft's words with the name taken out.
 *
 * Only Date is faked, on a fixed local noon, so the day never turns over mid-test in any time zone.
 *
 * [BL-2385] What the canary also covers, and what it cannot see:
 * - A log readRoom defers is still seen: the hooks stay on through a microtask and a setImmediate turn (so
 *   queueMicrotask, process.nextTick, a promise chain and process.emitWarning are caught), and they and the clock
 *   come off in a finally, so a failing read cannot leave them on for the next test. A log deferred to a timer
 *   (setTimeout or setInterval, at any delay, 0 included) or to a callback from native code is outside it: a timer
 *   may fire after the setImmediate turn, so this test does not claim it.
 * - Each stream hook proves itself: a name written to stdout alone and to stderr alone is found.
 * - A module that keeps its own handle on console (`const say = console.log`, `const { log } = console`,
 *   `console.log.bind(console)`) would log past the hooks, because the hooks replace console's properties and not a
 *   copy taken when the module loaded. That is pinned statically: outside tests, the app (apps/mobile/src), its
 *   native modules' JS (apps/mobile/modules) and the shipped code of every shared package (each package root) name
 *   console only to call a method on it, on any object and however the object is written (cast, asserted, wrapped
 *   or aliased), read with the TypeScript parser (so a "//" inside a string or a URL cannot hide a handle). An
 *   import of the 'console' or 'node:console' module counts too. Known limits: a name built at run time
 *   (`globalThis[key]`, `Reflect.get(g, k)` where `k` is not the literal 'console', a search of globalThis's
 *   values, code made with `Function(...)` or `eval`), and a handle on a stream's write
 *   (`const w = process.stdout.write`), which the stream hooks miss in the same way and this scan does not look for.
 * - The words check looks for runs of 16 characters or more. A shorter run is not a leak by this test, on purpose:
 *   15 characters or fewer of a letter ("on the window", "every time") are ordinary phrases the app's own copy and
 *   labels can hold, so a shorter floor would fail on text that is not a letter. The child's name, however short,
 *   is matched by the name rule above.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { inspect } from 'node:util';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));

import * as store from '../src/lib/store';
import { drafts, entries, settings } from '../src/lib/db/repos';
import { keepQuietDay } from '../src/lib/capture/quiet-day-save.logic';
import { readRoom } from '../src/lib/tonight/room';
import { CHILD_NAME, findLeaks, runtimeFixture } from '../e2e-web/support/log-canary';
import { fixture, insertBook, letter } from './helpers/store-fixture';

const ASHA = 'child-asha';
/** Local noon on 20 November 2026 (the local-time constructor, as todayISO reads local time). */
const MARK_DAY = new Date(2026, 10, 20, 12, 0, 0);
const NEXT_DAY = new Date(2026, 10, 21, 12, 0, 0);
/** The canary's own marked day and the day after, apart from the pin's, so either describe can run first. */
const CANARY_DAY = new Date(2026, 10, 22, 12, 0, 0);
const CANARY_NEXT = new Date(2026, 10, 23, 12, 0, 0);

/** Letters inside "A month ago" (28 to 35 days before MARK_DAY), so the room reads them and holds their words. */
const LETTER_TEXTS = [
  'Asha, you tried to catch the drops on the window and laughed every time.',
  'Asha fell asleep on the swing with one shoe still on.',
] as const;
/** A waiting typed draft: listDrafts returns it, so the room holds these words too. */
const DRAFT_TEXT = 'Asha counted the ducks twice and got a new number each time.';

const f = fixture();

/** Every console method (dir, dirxml, table, assert, count and the rest, not a fixed list), stdout and stderr. */
const CONSOLE_METHODS = (Object.keys(console) as (keyof Console)[]).filter((m) => m !== 'Console' && typeof console[m] === 'function');

/** Every console method, stdout and stderr, recorded as text (objects walked to any depth). `restore()` in afterEach. */
class LogSinks {
  readonly logs: string[] = [];
  private restores: (() => void)[] = [];
  install(): this {
    const text = (a: unknown) => (typeof a === 'string' ? a : a instanceof Uint8Array ? Buffer.from(a).toString('utf8') : inspect(a, { depth: null, breakLength: Infinity, maxStringLength: null, maxArrayLength: null }));
    for (const m of CONSOLE_METHODS) {
      const spy = vi.spyOn(console, m as 'log').mockImplementation((...args: unknown[]) => void this.logs.push(args.map(text).join(' ')));
      this.restores.push(() => spy.mockRestore());
    }
    for (const stream of [process.stdout, process.stderr]) {
      const spy = vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => (this.logs.push(text(chunk)), true)) as typeof stream.write);
      this.restores.push(() => spy.mockRestore());
    }
    return this;
  }
  restore(): void {
    for (const r of this.restores.splice(0)) r();
  }
}

/**
 * Runs `read` with every sink hooked and keeps the hooks on through a microtask and a setImmediate turn, so a log
 * that the read defers is still caught. The hooks come off and the clock goes back to MARK_DAY in a finally, so a
 * read that throws leaves neither behind.
 */
async function captured<T>(sinks: LogSinks, read: () => T): Promise<T> {
  sinks.install();
  try {
    const out = read();
    // The microtask first, named for itself; the setImmediate turn after it also drains every microtask and tick.
    await Promise.resolve();
    await new Promise<void>((done) => setImmediate(done));
    return out;
  } finally {
    sinks.restore();
    vi.setSystemTime(MARK_DAY);
  }
}

function seed() {
  insertBook(f.db, { id: ASHA, name: CHILD_NAME, birthday: '2025-08-01' });
  settings.setSetting(f.ctx, 'activeChildId', ASHA);
  LETTER_TEXTS.forEach((text, i) => {
    const occurredOn = i === 0 ? '2026-10-20' : '2026-10-19';
    entries.upsert(
      f.ctx,
      letter({ id: `0199a5b0-0000-7000-8000-00000000010${i}`, occurredOn, capturedAt: `${occurredOn}T19:30:00.000Z`, finalText: text, rawTranscript: `um ${text}` }),
      { childId: ASHA, authorSignsAs: 'Mama' },
    );
  });
  drafts.insert(f.ctx, 'draft-asha-ducks', { childId: ASHA, captureMode: 'typed', promptKey: null, audioUri: null, audioDurationMs: null, typedText: DRAFT_TEXT });
}

/** The tap's own write: start-capture.ts calls keepQuietDay with exactly these store functions. */
const tapNotMuchToday = () =>
  keepQuietDay({ day: store.todayISO(), now: new Date().toISOString(), id: store.uuidv7, entries: store.listEntries, save: store.saveEntry });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MARK_DAY);
  seed();
  store.closeStore();
  expect(store.openStore({ open: () => ({ db: f.db, close: () => {} }), now: f.ctx.now, newId: f.ctx.newId }).ok).toBe(true);
});
afterAll(() => {
  store.closeStore();
  f.close();
  vi.useRealTimers();
});

describe("[BL-2378] Tonight's room reads today's quiet-day mark", () => {
  afterEach(() => vi.setSystemTime(MARK_DAY));

  it('[BL-2378] false before the tap, true on the day of the mark, false the next day', () => {
    expect(readRoom().markToday).toBe(false);

    expect(tapNotMuchToday().kind).toBe('quietDay');
    // The mark is in the active child's book on this day (the room's own read, not a copy of it).
    expect(store.readTonight(ASHA, '2026-11-20').markToday).toBe(true);
    const room = readRoom();
    expect(store.todayISO(room.at)).toBe('2026-11-20');
    expect(room.markToday).toBe(true);

    vi.setSystemTime(NEXT_DAY);
    const next = readRoom();
    expect(store.todayISO(next.at)).toBe('2026-11-21');
    expect(next.markToday).toBe(false);
  });
});

describe('[BL-2378] readRoom logs no child name and no letter words (unit-level canary)', () => {
  let sinks = new LogSinks();
  afterEach(() => {
    sinks.restore();
    sinks = new LogSinks();
    vi.setSystemTime(MARK_DAY);
  });

  const words = [...LETTER_TEXTS, DRAFT_TEXT];
  /** Leak labels and positions only, never the text (as the journeys report them). */
  const leaksIn = (logs: readonly string[]) => {
    const typed = words.map((w) => runtimeFixture(w)).filter((w): w is string => w !== null);
    const byRule = findLeaks(logs, typed).map((l) => `${l.label}@line${l.line}`);
    const all = logs.join('\n').toLowerCase().replace(/\s+/g, ' ');
    // Any run of WINDOW characters of a letter's or draft's words, with the name taken out, is a leak too: a log of
    // part of a letter without the name still carries the letter.
    const WINDOW = 16;
    const plain = words
      .map((w, i) => {
        const bare = w.replace(CHILD_NAME, '').replace(/^[\s,]+/, '').toLowerCase();
        for (let at = 0; at + WINDOW <= bare.length; at++) if (all.includes(bare.slice(at, at + WINDOW))) return `words:${i}`;
        return null;
      })
      .filter((x) => x !== null);
    return [...byRule, ...plain];
  };

  it('[BL-2378] the harness sees a planted name, letter or draft line, so a clean run below is not vacuous', () => {
    sinks.install();
    // eslint-disable-next-line no-console
    console.debug(`room for ${CHILD_NAME}`);
    process.stderr.write(`${LETTER_TEXTS[1]}\n`);
    // eslint-disable-next-line no-console
    console.warn({ drafts: [{ typedText: DRAFT_TEXT.replace(CHILD_NAME, 'she') }] });
    sinks.restore();
    // The name rule wins on a line that holds the name; the words are still found, inside an object too.
    expect(leaksIn(sinks.logs)).toEqual(['child-name@line0', 'child-name@line1', 'words:1', 'words:2']);
  });

  it('[BL-2378] every console method is hooked: a name or a slice of a letter planted through each one is found', () => {
    expect(CONSOLE_METHODS).toEqual(expect.arrayContaining(['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'dirxml', 'table', 'assert', 'count', 'group', 'timeLog']));
    for (const m of CONSOLE_METHODS) {
      sinks.install();
      (console[m] as (...a: unknown[]) => void)(`room for ${CHILD_NAME}`);
      (console[m] as (...a: unknown[]) => void)(LETTER_TEXTS[0].slice(20, 44));
      sinks.restore();
      expect(leaksIn(sinks.logs), m).toEqual(['child-name@line0', 'words:0']);
      sinks = new LogSinks();
    }
  });

  it('[BL-2385] stdout and stderr are each hooked: a name written to either one alone is found', () => {
    for (const stream of [process.stdout, process.stderr]) {
      sinks.install();
      stream.write(`room for ${CHILD_NAME}\n`);
      sinks.restore();
      expect(leaksIn(sinks.logs), stream === process.stdout ? 'stdout' : 'stderr').toEqual(['child-name@line0']);
      sinks = new LogSinks();
    }
  });

  it('[BL-2385] a log deferred to a microtask, the next tick, a warning or setImmediate is still found', async () => {
    await captured(sinks, () => {
      // eslint-disable-next-line no-console
      queueMicrotask(() => console.log(`room for ${CHILD_NAME}`));
      process.nextTick(() => process.stdout.write(`${LETTER_TEXTS[0].slice(20, 44)}\n`));
      process.emitWarning(LETTER_TEXTS[1].slice(10, 40));
      setImmediate(() => process.stderr.write(`${DRAFT_TEXT.slice(5, 30)}\n`));
    });
    expect(leaksIn(sinks.logs)).toEqual(expect.arrayContaining(['child-name@line0', 'words:0', 'words:1', 'words:2']));
  });

  it('[BL-2385] a read that throws leaves no hook on and puts the clock back', async () => {
    const log = console.log;
    const write = process.stdout.write;
    await expect(
      captured(sinks, () => {
        vi.setSystemTime(CANARY_NEXT);
        throw new Error('planted');
      }),
    ).rejects.toThrow('planted');
    expect(Date.now()).toBe(MARK_DAY.getTime());
    expect(console.log).toBe(log);
    expect(process.stdout.write).toBe(write);
    expect(CONSOLE_METHODS.filter((m) => vi.isMockFunction(console[m]))).toEqual([]);
    expect(vi.isMockFunction(process.stderr.write)).toBe(false);
  });

  it('[BL-2378] a room read with the name, letters, a draft and a quiet-day mark writes none of them to any log', async () => {
    // Its own quiet-day mark on its own day, so this test leans on no other test and no other test on it.
    vi.setSystemTime(CANARY_DAY);
    expect(tapNotMuchToday().kind).toBe('quietDay');
    const [room, next] = await captured(sinks, () => {
      const today = readRoom();
      vi.setSystemTime(CANARY_NEXT);
      return [today, readRoom()] as const;
    });

    expect(room.markToday).toBe(true);

    // The reads held every secret the canary looks for, so a leak was possible.
    expect(room.family?.childName).toBe(CHILD_NAME);
    expect(room.window.map((e) => e.finalText).sort()).toEqual([...LETTER_TEXTS].sort());
    expect(room.drafts.map((d) => d.typedText)).toEqual([DRAFT_TEXT]);
    expect(next.window.length).toBeGreaterThan(0);

    expect(leaksIn(sinks.logs)).toEqual([]);
  });
});

/** The app's source, its native modules' JS and every shared package's shipped code (each package root), outside tests. */
const ROOT = resolve(__dirname, '..', '..', '..');
const SCANNED = [join(ROOT, 'apps', 'mobile', 'src'), join(ROOT, 'apps', 'mobile', 'modules'), ...readdirSync(join(ROOT, 'packages')).map((p) => join(ROOT, 'packages', p))];
/** Not shipped in the app: tests, build tools, generated output and dependencies. */
const NOT_SHIPPED = new Set(['node_modules', 'test', 'tests', 'scripts', 'dist', '__tests__', '__mocks__']);
function sourcesIn(dir: string): { file: string; code: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const path = join(dir, d.name);
    if (d.isDirectory()) return NOT_SHIPPED.has(d.name) ? [] : sourcesIn(path);
    if (!/\.(ts|tsx)$/.test(d.name) || /\.(test|spec)\.(ts|tsx)$/.test(d.name) || d.name.endsWith('.d.ts') || /^vitest\..*config\.ts$/.test(d.name)) return [];
    return [{ file: relative(ROOT, path), code: readFileSync(path, 'utf8') }];
  });
}
/** True when `n` sits inside the left side of `=` or a for-of/for-in head, where `{ console: x }` reads console. */
const inAssignmentTarget = (n: ts.Node): boolean => {
  let c = n;
  while (
    ts.isObjectLiteralExpression(c.parent) || ts.isArrayLiteralExpression(c.parent) || ts.isPropertyAssignment(c.parent) ||
    ts.isShorthandPropertyAssignment(c.parent) || ts.isSpreadAssignment(c.parent) || ts.isSpreadElement(c.parent) || ts.isParenthesizedExpression(c.parent)
  )
    c = c.parent;
  const p = c.parent;
  return (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left === c) || ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === c);
};
/**
 * `console` declared as a key of our own (`{ console: [] }`, a type member, a class field), not a read of anything.
 * The same key in a destructuring assignment (`({ console: c } = globalThis)`) is a read, so it is not a declaration.
 */
const isKeyDeclaration = (n: ts.Identifier) => {
  const p = n.parent;
  if (ts.isPropertyAssignment(p) && p.name === n) return !inAssignmentTarget(p);
  return (ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isEnumMember(p)) && p.name === n;
};
/**
 * Each mention of console that is not a direct call of one of its methods, as file:line. The file is parsed with
 * TypeScript, so comments, strings, templates and regexes are read as what they are. Every `console` counts, on any
 * object and however the object is written (`console`, `x.console`, `(globalThis as T).console`, `g.console` for an
 * alias of the global, `x['console']`, a destructured `{ console }`, the string 'console' passed anywhere), unless
 * it is a key we declare or its method is called on the spot: `console.log(x)`, `console?.warn(x)`,
 * `(globalThis as T).console.error(x)`. A call reaches the same console object the canary hooks; any other mention
 * could keep a copy.
 */
function consoleHandles(sources: readonly { file: string; code: string }[]): string[] {
  return sources.flatMap(({ file, code }) => {
    const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const found: string[] = [];
    const visit = (n: ts.Node) => {
      const named = ts.isIdentifier(n) || ts.isPrivateIdentifier(n) ? n.text === 'console' && !(ts.isIdentifier(n) && isKeyDeclaration(n)) : false;
      // The string 'console' anywhere, the module specifiers 'console' and 'node:console' included (an import of it is a handle).
      const quoted = (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && (n.text === 'console' || n.text === 'node:console');
      if (named || quoted) {
        // The console itself: the bare name, or the `x.console` / `x['console']` it is the key of.
        const it = (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isElementAccessExpression(n.parent) && n.parent.argumentExpression === n) ? n.parent : n;
        const member = it.parent;
        const called = (ts.isPropertyAccessExpression(member) || ts.isElementAccessExpression(member)) && member.expression === it && ts.isCallExpression(member.parent) && member.parent.expression === member;
        if (!called) found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
  });
}

describe('[BL-2385] no module keeps its own handle on console, so the canary hooks reach every log', () => {
  it('[BL-2385] the scan finds a handle taken at load, by destructuring, by bind or by name, wherever it sits', () => {
    const planted = [
      'const say = console.log;',
      'const { log } = console;',
      'export const warn = console.warn.bind(console);',
      "const c = globalThis['console'];",
      'const t = typeof console;',
      'const g = globalThis.console;',
      'const o = { console };',
      // What a comment-stripping pattern would hide: a "//" or "/*" inside a string, a URL, a template or a regex.
      "const sep = ' // '; const say = console.log;",
      "const u = 'file:///tmp'; const say = console.log;",
      "const a = '/*'; const say = console.log; const b = '*/';",
      'const re = /\\/\\//; const say = console.log;',
      'const t = `${1} // ${2}`; const say = console.info;',
      // The global object cast, asserted, wrapped or aliased, and console read by name.
      'const c = (globalThis as unknown as { console: Console }).console;',
      'const c = globalThis!.console;',
      'const c = (globalThis).console;',
      'const g = globalThis; const c = g.console;',
      "const c = Reflect.get(globalThis, 'console');",
      'const { log: say } = globalThis.console;',
      'const { console: c } = globalThis;',
      'const n = settings.console;',
      // A destructuring assignment reads console, though its key looks like a declaration.
      '({ console: { log: say } } = globalThis);',
      'for ({ console: c } of [globalThis]);',
      // A key whose value is console: the key is ours, the value is a read.
      'const o = { k: console };',
      // The console module, imported.
      "import { log } from 'console';",
      "import * as c from 'node:console';",
      // The pattern walk through an array, a spread and a nested pattern; and a class field whose value is console.
      '[{ console: c }] = [globalThis];',
      '[...[{ console: c }]] = [[globalThis]];',
      '({ a: { console: c } } = { a: globalThis });',
      'class D { k = console; }',
    ].map((code, i) => ({ file: `planted${i}.ts`, code }));
    expect(consoleHandles(planted)).toEqual(['planted0.ts:1', 'planted1.ts:1', 'planted2.ts:1', 'planted2.ts:1', ...planted.slice(3).map((p) => `${p.file}:1`)]);
    // A .tsx file is parsed as TSX, so JSX around a handle does not hide it.
    expect(consoleHandles([{ file: 'planted.tsx', code: 'const say = console.log;\nexport const A = () => <div>{say.name}</div>;' }])).toEqual(['planted.tsx:1']);
    const calls = [
      "console.error('x');",
      'console?.warn(y);',
      'globalThis.console.info(z);',
      '(globalThis as unknown as { console: Console }).console.debug(z);',
      '// const say = console.log',
      '/* const { log } = console */',
      "const s = 'console.log';",
      'const o = { console: [] as never[] };',
      'interface Options { console: never[] }',
      'x = { console: [] };',
      'class C { console = []; }',
    ].join('\n');
    expect(consoleHandles([{ file: 'calls.ts', code: calls }])).toEqual([]);
  });

  // Parsing about 900 files takes about 1 to 2 s alone and past vitest's 5 s default on a busy CI runner (5.7 s and
  // 5.9 s seen at 17a1f6af), so this test has its own limit.
  it('[BL-2385] outside tests, the app and the shared packages name console only to call a method on it', { timeout: 30_000 }, () => {
    const sources = SCANNED.flatMap((dir) => sourcesIn(dir));
    const files = new Set(sources.map((x) => x.file));
    // The files readRoom loads are among those read, .tsx included.
    for (const f of [join('apps', 'mobile', 'src', 'lib', 'tonight', 'room.ts'), join('apps', 'mobile', 'modules', 'scribe-store', 'index.ts'), join('packages', 'brand', 'index.ts'), join('packages', 'core', 'src', 'index.ts')]) expect(files.has(f), f).toBe(true);
    expect([...files].some((f) => f.endsWith('.tsx'))).toBe(true);
    expect(consoleHandles(sources)).toEqual([]);
  });
});
