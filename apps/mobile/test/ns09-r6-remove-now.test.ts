/// <reference types="node" />
/**
 * NS-09-R6 (BL-1446; `docs/product/prd/08-keeping-and-trust.md`): a let-go whose recording will not delete shows in
 * Storage once its delete has failed on 3 launches, and Remove now tries it once more through the launch sweep's own
 * path. Real SQLite engine, real store, the real sweep and the real line (components/settings/stuck-let-go-line.tsx)
 * on the disk stand-in of sweep.disk.test.ts; the line is run on the small stand-in for React's hooks, so a press is
 * a call of the button's onPress and the next render is what the page draws. The page itself, rendered, is
 * test/component/ns09-r6-storage-stuck-line.test.tsx. What VoiceOver says, and when, is a device check.
 * Fictional family Asha only.
 *
 * Mutants these tests were written to catch (each one failed a test here when it was made):
 *  R6 the line shown from the first failed delete (STUCK_AFTER_FAILURES 1), not after 3;
 *  R6 Remove now trying twice per press (the count moves by 2);
 *  R6 the line kept after Remove now worked (setStuck not called).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { en } from '@scribe/content';
import type { SqlDb } from '../src/lib/db/sql';
import { createDisk, iosContainer, layOutApp, put, recorderDir, type Disk } from './helpers/expo-fs-standin';
import { nodeDb } from './helpers/node-db';

const h = vi.hoisted(() => ({ disk: null as unknown as Disk, spoken: [] as string[], mini: null as null | typeof import('./helpers/mini-react') }));

// The hooks stand-in, kept: a mock outlives vi.resetModules, so renderHook must come from the same copy as useState.
vi.mock('react', async () => {
  h.mini = await import('./helpers/mini-react');
  return h.mini.reactStandIn;
});
vi.mock('expo-file-system', async () => (await import('./helpers/expo-fs-standin')).expoFileSystem(() => h.disk));
vi.mock('react-native', () => ({
  View: 'View',
  Platform: {
    get OS() {
      return h.disk?.os ?? 'ios';
    },
  },
}));
vi.mock('expo-crypto', async () => {
  const { createHash: hash } = await import('node:crypto');
  return {
    getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_alg: string, data: Uint8Array) => new Uint8Array(hash('sha256').update(data).digest()).buffer,
  };
});
vi.mock('expo-audio', () => ({
  AudioQuality: { HIGH: 96 },
  IOSOutputFormat: { MPEG4AAC: 'aac ' },
  setAudioModeAsync: async () => {},
  createAudioPlayer: ({ uri }: { uri: string }) => ({ isLoaded: true, duration: (h.disk.files.get(uri)?.data.length ?? 0) > 0 ? 1.5 : 0, remove() {} }),
}));
vi.mock('expo-sqlite', () => ({
  get defaultDatabaseDirectory() {
    return `${h.disk.documents.replace(/^file:\/\//, '')}SQLite`;
  },
}));
vi.mock('../src/lib/audio-enhance', () => ({ removeListeningCopy: () => {} }));
vi.mock('../src/lib/db/repos/open-native', () => ({
  openNativeDb: () => {
    throw new Error('native open must not be used in tests');
  },
}));
vi.mock('@/components/ui', () => ({ Button: 'Button', ListSection: 'ListSection', Text: 'Text' }));
vi.mock('@/lib/a11y', () => ({ announce: (m: string) => void h.spoken.push(m) }));

const CONTAINER = iosContainer('6F0C3A2E-R6R6-4C1B-9D55-ASHA00000006');
const NAME = 'recording-6A7B8C9D-0000-4000-8000-0000000D1446.m4a';
let seq = 0;
let db: SqlDb;
let closeDb: () => void = () => {};

/** One app process: fresh modules over the same database file and disk. */
async function launch() {
  vi.resetModules();
  const store = await import('../src/lib/store');
  const opened = store.openStore({
    open: () => ({ db, close: () => {} }),
    now: () => '2026-12-04T09:00:00.000Z',
    newId: () => `0199a5b0-0000-7000-8000-${String(++seq).padStart(12, '0')}`,
  });
  expect(opened.ok).toBe(true);
  const sweep = await import('../src/lib/capture/sweep');
  const { StuckLetGoLine } = await import('../src/components/settings/stuck-let-go-line');
  const { renderHook } = h.mini!;
  return { store, sweep, StuckLetGoLine, renderHook };
}
type App = Awaited<ReturnType<typeof launch>>;

type El = ReactElement<{ children?: unknown; onPress?: () => void; accessibilityHint?: string }>;
/** Every element in a drawn tree, depth first. */
function elements(node: unknown): El[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const el = node as El;
  return [el, ...elements(el.props.children)];
}
const texts = (node: unknown) => elements(node).flatMap((e) => (typeof e.props.children === 'string' ? [e.props.children] : []));
const removeNow = (node: unknown) => elements(node).filter((e) => e.type === 'Button');

const exists = (uri: string) => h.disk.files.has(uri);
const failureKeys = () => db.all<{ key: string }>("SELECT key FROM settings WHERE key LIKE 'discard.failures.%'").map((r) => r.key);

/** Asha's take, let go in Review, whose recording will not delete: the first failed try (count 1). */
function stuckTake(app: App): { id: string; uri: string } {
  const asha = app.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
  const uri = put(h.disk, `${recorderDir(h.disk)}/${NAME}`, 20_000);
  const d = app.store.createDraft({ childId: asha, captureMode: 'spoken', promptKey: null, audioUri: uri, audioDurationMs: 4000, state: 'ready' });
  h.disk.undeletable.add(uri);
  expect(app.store.beginDiscard(d.id)).toBe(true);
  expect(app.store.noteDiscardFailure(d.id)).toBe(1); // what letItGo's onFailure records when Review's delete throws
  return { id: d.id, uri };
}

beforeEach(() => {
  seq = 0;
  h.spoken.length = 0;
  h.disk = createDisk(CONTAINER);
  layOutApp(h.disk);
  const n = nodeDb();
  db = n.db;
  closeDb = n.close;
});
afterEach(() => closeDb());

describe('[NS-09-R6] a recording that will not delete shows in Storage with Remove now', () => {
  it('[NS-09-R6] nothing shows until the delete has failed 3 times, then one line and Remove now', async () => {
    let app = await launch();
    const t = stuckTake(app);
    expect(app.store.stuckLetGoIds()).toEqual([]);
    expect(app.renderHook(() => app.StuckLetGoLine()).result.current).toBeNull();

    app = await launch(); // the next launch's sweep fails too: 2
    await app.sweep.runLaunchSweep();
    expect(app.store.discardFailures(t.id)).toBe(2);
    expect(app.renderHook(() => app.StuckLetGoLine()).result.current).toBeNull(); // mutant: shown from the first failure

    app = await launch(); // and again: 3, the card's threshold
    await app.sweep.runLaunchSweep();
    expect(app.store.discardFailures(t.id)).toBe(3);
    expect(app.store.stuckLetGoIds()).toEqual([t.id]);
    const drawn = app.renderHook(() => app.StuckLetGoLine()).result.current;
    expect(texts(drawn)).toEqual([en.listen.letGoStuck, en.listen.removeNowButton]);
    expect(removeNow(drawn)).toHaveLength(1);
    expect(removeNow(drawn)[0].props.accessibilityHint).toBe(en.listen.removeNowA11yHint);
    expect(h.spoken).toEqual([]); // there on arrival, not said over the page
  });

  it('[NS-09-R6] Remove now retries once, and the line goes when the delete succeeds', async () => {
    let app = await launch();
    const t = stuckTake(app);
    for (let i = 0; i < 2; i++) {
      app = await launch();
      await app.sweep.runLaunchSweep();
    }
    expect(app.store.discardFailures(t.id)).toBe(3);
    const r = app.renderHook(() => app.StuckLetGoLine());

    // Still will not delete: one more try, the same line stays and is said again for the press.
    removeNow(r.result.current)[0].props.onPress!();
    expect(app.store.discardFailures(t.id)).toBe(4); // mutant: two tries per press
    expect(exists(t.uri)).toBe(true);
    expect(app.store.getDraft(t.id)?.state).toBe('discarding');
    expect(texts(r.result.current)).toEqual([en.listen.letGoStuck, en.listen.removeNowButton]);
    expect(h.spoken).toEqual([en.listen.letGoStuck]);

    // The phone lets go of the file: the next press removes the recording, then the row, and the line goes.
    h.disk.undeletable.clear();
    removeNow(r.result.current)[0].props.onPress!();
    expect(exists(t.uri)).toBe(false);
    expect(app.store.getDraft(t.id)).toBeNull();
    expect(failureKeys()).toEqual([]);
    expect(app.store.stuckLetGoIds()).toEqual([]);
    expect(r.result.current).toBeNull(); // mutant: the line kept after it worked
    expect(h.spoken).toEqual([en.listen.letGoStuck]); // nothing more said
  });

  it('[NS-09-R6] one press tries every stuck recording once, and the line stays while one is left', async () => {
    const app = await launch();
    const asha = app.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
    const take = (n: string) => {
      const uri = put(h.disk, `${recorderDir(h.disk)}/recording-6A7B8C9D-0000-4000-8000-00000000${n}.m4a`, 20_000);
      const d = app.store.createDraft({ childId: asha, captureMode: 'spoken', promptKey: null, audioUri: uri, audioDurationMs: 4000, state: 'ready' });
      h.disk.undeletable.add(uri);
      app.store.beginDiscard(d.id);
      for (let i = 0; i < 3; i++) app.store.noteDiscardFailure(d.id);
      return { id: d.id, uri };
    };
    const a = take('0A01');
    const b = take('0B01');
    const r = app.renderHook(() => app.StuckLetGoLine());
    expect(texts(r.result.current)).toEqual([en.listen.letGoStuck, en.listen.removeNowButton]); // one line for two

    h.disk.undeletable.delete(a.uri);
    removeNow(r.result.current)[0].props.onPress!();
    expect(app.store.getDraft(a.id)).toBeNull();
    expect(app.store.discardFailures(b.id)).toBe(4); // b was tried once too
    expect(texts(r.result.current)).toEqual([en.listen.letGoStuck, en.listen.removeNowButton]);
  });

  it('[NS-09-R6] a draft that is not being let go is never shown or touched, whatever count it carries', async () => {
    const app = await launch();
    const asha = app.store.addChild({ name: 'Asha', birthday: '2026-03-01', dueDate: null, signsAs: 'Mama' }).id;
    const uri = put(h.disk, `${recorderDir(h.disk)}/${NAME}`, 20_000);
    const d = app.store.createDraft({ childId: asha, captureMode: 'spoken', promptKey: null, audioUri: uri, audioDurationMs: 4000, state: 'ready' });
    // A count with no let-go behind it (the row is not discarding) is not read as stuck.
    db.run('INSERT INTO settings (key, value) VALUES (?, ?)', `discard.failures.${d.id}`, '9');
    expect(app.store.stuckLetGoIds()).toEqual([]);
    expect(app.renderHook(() => app.StuckLetGoLine()).result.current).toBeNull();
    expect(app.sweep.removeStuckLetGoNow()).toBe(true);
    expect(exists(uri)).toBe(true);
    expect(app.store.getDraft(d.id)?.state).toBe('ready');
  });

  it('[NS-09-R6] Remove now reads no remote switch (as NS-09-R17 holds for the rest of a let-go)', () => {
    const code = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const sweep = code('lib/capture/sweep.ts');
    const fn = sweep.slice(sweep.indexOf('export function removeStuckLetGoNow('));
    expect(fn.length).toBeGreaterThan(80);
    for (const text of [fn, code('components/settings/stuck-let-go-line.tsx')]) {
      expect(text).not.toMatch(/serverFeaturesEnabled|buildFlagEnabled|killSwitch|remoteConfig|remote-config|capabilities|getFlag|featureFlag|isEnabled\(/i);
    }
    expect(fn).toMatch(/for \(const id of stuckLetGoIds\(\)\) finishLetGo\(id\);/); // the sweep's own path, once each
  });
});
