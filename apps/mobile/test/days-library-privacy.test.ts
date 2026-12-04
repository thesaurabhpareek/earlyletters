/// <reference types="node" />
/**
 * The days library is one file for every phone, and nothing about a parent's days leaves the phone (BL-1322; NS-46-R48,
 * FR-DAY-20, NS-46-R17; ADR 0032 item 10). Fictional data only. Mutants run by hand (see the PR): a fetch keyed by the
 * ticked ids; a `console.log` of a tick; an analytics property named for a day; the store refusing the library's ids.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { document: { uri: '' } } }));
vi.mock('../modules/scribe-files', () => ({ ScribeFiles: null }));

import { ALLOWED_SDK_PROPERTIES, EVENTS, GLOBAL_PROPS, reduceExceptionEvent, sanitizeEvent, type PropSpec } from '@scribe/analytics';
import { DAY_AUTHORITY_IDS, US_DAY_ROWS } from '@scribe/content';
import type { DaysPort } from '../src/lib/days/store-file';

const ROOT = join(__dirname, '..', '..', '..');
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const filesIn = (dir: string) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `${dir}/${f}`);
/** Every module that holds, reads or plans library days. */
const DAYS_MODULES = [
  ...filesIn('packages/content/src/days'),
  'packages/core/src/days.ts',
  ...filesIn('apps/mobile/src/lib/days'),
  'apps/mobile/src/lib/reminders/library-days.ts',
];
const code = (rel: string) => strip(readFileSync(join(ROOT, rel), 'utf8'));

const A = '1a2b3c4d5e6f7a8b';
const EVERY_ID = US_DAY_ROWS.map((r) => r.id);

/** A days file on a plain map, so the real store runs without a disk. */
function memoryPort(): DaysPort {
  const files = new Map<string, string>();
  const excluded = new Set<string>();
  return {
    exists: (n) => files.has(n),
    createEmpty: (n) => void files.set(n, ''),
    write: (n, t) => void files.set(n, t),
    read: (n) => files.get(n) ?? '',
    rename: async (a, b) => {
      files.set(b, files.get(a) ?? '');
      files.delete(a);
      if (excluded.delete(a)) excluded.add(b);
    },
    remove: (n) => void (files.delete(n), excluded.delete(n)),
    list: () => [...files.keys()],
    setExcluded: (n) => void excluded.add(n),
    isExcluded: (n) => excluded.has(n),
  };
}

type Sent = { via: string; url: string; method: string; headers: string; body: string };

/** Records every request the code under test makes, by fetch or by XMLHttpRequest, and answers none of them. */
function networkFake(sent: Sent[]) {
  vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string; headers?: unknown; body?: unknown }) => {
    sent.push({ via: 'fetch', url: String(input), method: init?.method ?? 'GET', headers: JSON.stringify(init?.headers ?? {}), body: String(init?.body ?? '') });
    throw new Error('offline');
  });
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      private req = { via: 'xhr', url: '', method: '', headers: '{}', body: '' };
      open(method: string, url: string) {
        this.req = { ...this.req, method, url };
      }
      setRequestHeader(k: string, v: string) {
        this.req.headers = JSON.stringify({ ...JSON.parse(this.req.headers), [k]: v });
      }
      send(body?: unknown) {
        sent.push({ ...this.req, body: String(body ?? '') });
      }
    },
  );
}

/** One phone: a fresh load of the library and the days code, with the store either empty or with every day ticked. */
async function phone(tickEvery: boolean) {
  const sent: Sent[] = [];
  vi.resetModules();
  networkFake(sent);
  const content = await import('../../../packages/content/src/days');
  const days = await import('../src/lib/days');
  const gate = await import('../src/lib/reminders/library-days');
  const port = memoryPort();
  const store = days.createDaysStore(() => port, A);
  if (tickEvery) for (const id of content.US_DAY_ROWS.map((r) => r.id)) expect(await store.tickDay(id)).toEqual({ ok: true });
  const read = store.load();
  gate.libraryDaysAllowed(null, true);
  await new Promise((r) => setTimeout(r, 0));
  return { sent, library: JSON.stringify(content.US_DAY_ROWS), authorities: JSON.stringify(content.DAY_AUTHORITIES), read };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('[NS-46-R48] the library fetch does not vary with the store', () => {
  it('is one bundled file, the same module for every phone, with no network call in any days module', () => {
    // The library rows live in one data file (us.ts); authorities.ts names who says each date, index.ts re-exports.
    expect(filesIn('packages/content/src/days').sort()).toEqual(['packages/content/src/days/authorities.ts', 'packages/content/src/days/index.ts', 'packages/content/src/days/us.ts']);
    for (const rel of DAYS_MODULES) {
      expect(code(rel), rel).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//);
    }
  });

  it('sends the same requests, byte for byte, with an empty store and with every day ticked', async () => {
    const empty = await phone(false);
    const every = await phone(true);
    // The second phone really is different: every library day is in its file.
    expect(empty.read.state).toBe('empty');
    expect(every.read.state === 'ok' && Object.keys(every.read.file.ticked).sort()).toEqual([...EVERY_ID].sort());
    // The default is bundled and refreshed by an app update, so both send nothing; were a fetch added, it must stay identical.
    expect(JSON.stringify(every.sent)).toBe(JSON.stringify(empty.sent));
    expect(every.sent).toEqual([]);
    // And both phones hold the one library, byte for byte.
    expect(every.library).toBe(empty.library);
    expect(every.authorities).toBe(empty.authorities);
  });

  it('a request that named a ticked day would be caught', () => {
    // The check above compares whole requests: a path, query, header or body that carries a tick makes them differ.
    const base: Sent = { via: 'fetch', url: 'https://example.invalid/days.json', method: 'GET', headers: '{}', body: '' };
    for (const leak of [{ url: `${base.url}?d=${EVERY_ID[0]}` }, { url: `https://example.invalid/${EVERY_ID[0]}.json` }, { headers: JSON.stringify({ 'x-days': '20' }) }, { body: EVERY_ID[0] }]) {
      expect(JSON.stringify([{ ...base, ...leak }])).not.toBe(JSON.stringify([base]));
    }
  });

  it('the store keeps every library id and every authority slug as typed', async () => {
    const days = await import('../src/lib/days/store.logic');
    for (const id of [...EVERY_ID, ...DAY_AUTHORITY_IDS]) expect(days.DAY_ID.test(id), id).toBe(true);
    const file = { v: 1, owner: A, ticked: Object.fromEntries(EVERY_ID.map((id) => [id, { authority: US_DAY_ROWS.find((r) => r.id === id)!.authority }])) };
    const back = days.parseDays(days.serializeDays(file));
    expect(back).toEqual({ kind: 'ok', file });
  });
});

describe('[FR-DAY-20] no analytics event, log line or crash report carries a day', () => {
  const NAMED = new Set<string>([...EVERY_ID, ...US_DAY_ROWS.map((r) => r.nameKey), ...DAY_AUTHORITY_IDS]);

  it('no days module logs, tracks or reports anything', () => {
    for (const rel of DAYS_MODULES) {
      const src = code(rel);
      expect(src, rel).not.toMatch(/\bconsole\s*\.|@scribe\/analytics|lib\/analytics|\btrack[A-Z]\w*\s*\(|\bcapture(Exception|Message)\s*\(|Sentry|posthog/i);
    }
  });

  it('no analytics property is a day id, a tradition, a country or a count of ticked days', () => {
    const props: [string, string, PropSpec][] = [
      ...Object.entries(GLOBAL_PROPS).map(([k, p]) => ['(global)', k, p as PropSpec] as [string, string, PropSpec]),
      ...Object.entries(EVENTS).flatMap(([e, spec]) => Object.entries(spec.props as Record<string, PropSpec>).map(([k, p]) => [e, k, p] as [string, string, PropSpec])),
    ];
    expect(props.length).toBeGreaterThan(20);
    for (const [event, key, p] of props) {
      // `days_since_*` counts elapsed days, not days a parent chose; any other key naming a day, tradition or country fails.
      expect(key, `${event}.${key}`).not.toMatch(/tradition|religio|faith|countr|holiday|observ|ticked|library|^day(s)?($|_(?!since_))|_days?$|_day_/);
      if (p.type === 'enum') for (const v of p.values) expect(NAMED.has(String(v)), `${event}.${key}=${String(v)}`).toBe(false);
      // A free number could carry a count of ticked days; only the bucketed and capped ones the catalogue lists exist.
    }
  });

  it('a day slipped into any sendable event is dropped before it is sent', () => {
    const names = Object.keys(EVENTS).filter((n) => sanitizeEvent(n, {}).violations.every((v) => v.kind !== 'unknown_event'));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const out = sanitizeEvent(name, { day_id: EVERY_ID[0], tradition: 'tradition', country: 'US', days_ticked: EVERY_ID.length });
      for (const k of ['day_id', 'tradition', 'country', 'days_ticked']) expect(out.props?.[k], `${name}.${k}`).toBeUndefined();
    }
  });

  it('a crash whose message names a day leaves the reducer without it', () => {
    const msg = `days write failed for ${EVERY_ID[0]} (tradition, US, ${EVERY_ID.length} ticked)`;
    const evt = {
      event: '$exception',
      properties: {
        $exception_message: msg,
        $exception_values: [msg],
        day_id: EVERY_ID[0],
        $exception_list: [{ type: 'DaysStoreError', value: msg, stacktrace: { frames: [{ filename: 'app.bundle', function: 'tickDay', context_line: msg }] } }],
      },
    };
    const wire = JSON.stringify(reduceExceptionEvent(evt, ALLOWED_SDK_PROPERTIES));
    for (const leak of [EVERY_ID[0]!, 'tradition', 'days write failed', 'day_id', `${EVERY_ID.length} ticked`]) expect(wire).not.toContain(leak);
  });

  it('a library note is planned under a date, never a day id', () => {
    const planner = code('apps/mobile/src/lib/reminders/planner.ts');
    expect(planner).toMatch(/id: `\$\{ID_PREFIX\}day\.\$\{l\.date\}`, kind: 'libraryDay'/);
    expect(planner).toMatch(/library: \{ date: l\.date \}/);
  });
});
