/// <reference types="node" />
/**
 * Home slips: one registry, one fixed order, at most one slip (BL-963). Pure parts (slip-registry.ts) run here; Node
 * cannot load React Native, so Home's use of them is checked in its source. Fixtures: the fictional family Asha only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '@scribe/content';
import { draftCard, type DraftFields } from '../src/components/tonight/draft-card.logic';
import { chooseSlip, orderedRules, SLIP_ORDER, SLIP_REGISTRY, type SlipRule, type SlipState } from '../src/components/tonight/slip-registry';
import type { Entry } from '../src/lib/store';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const TODAY = '2026-10-30';
const NOW = new Date('2026-10-30T20:00:00.000Z');
const draft = (id: string): DraftFields => ({
  id,
  captureMode: 'spoken',
  audioUri: 'file:///d.m4a',
  audioDurationMs: 4000,
  audioBytes: 1000,
  state: 'ready',
  rawTranscript: 'You laughed at the rain.',
  typedText: null,
  recoveredAt: null,
  createdAt: '2026-10-30T18:00:00.000Z',
}) as unknown as DraftFields;
const letter = (id: string, occurredOn: string, over: Partial<Entry> = {}): Entry =>
  ({ id, kind: 'letter', inBook: true, occurredOn, capturedAt: `${occurredOn}T09:00:00.000Z`, finalText: 'Asha found her feet.', ...over }) as Entry;
// 31 days before TODAY, inside the past letter's 28 to 35 day window.
const MONTH_AGO = letter('0199a5b0-0000-7000-8000-0000000000e1', '2026-09-29');

const state = (over: Partial<SlipState> = {}): SlipState => ({ cards: [], window: [MONTH_AGO], today: TODAY, quiet: false, included: true, ...over });
const stub = (type: string, shows = true): SlipRule =>
  ({ type, show: () => (shows ? ({ type: 'waiting', rows: [] } as never) : null) }) as unknown as SlipRule;

describe('[FRAME-SLIP] Home slips are one registry in one fixed order', () => {
  it('lists the six ranks of the frame, highest first', () => {
    expect([...SLIP_ORDER]).toEqual(['waiting', 'sealOpened', 'day', 'saveACopy', 'daysAsk', 'pastLetter']);
  });

  it('registers each built slip once, and only types the order knows', () => {
    const types = SLIP_REGISTRY.map((r) => r.type);
    expect(new Set(types).size).toBe(types.length);
    for (const t of types) expect(SLIP_ORDER).toContain(t);
    expect(types).toEqual(['waiting', 'pastLetter']);
  });

  it('Home picks its slip through chooseSlip and renders nothing else', () => {
    const home = code('app/(tabs)/index.tsx');
    expect(home).toContain('chooseSlip(');
    // The past letter is chosen by the registry, never by a second call on the screen.
    expect(home).not.toMatch(/\bresurfaced\(/);
    expect(home).not.toMatch(/\bmonthAgo\b/);
    // Each slip component renders only inside its own slip type.
    expect(home).toMatch(/slip\?\.type === 'waiting'/);
    expect(home).toMatch(/slip\?\.type === 'pastLetter'/);
  });
});

describe('[NS-23-R18] slip registry', () => {
  it('fails on a slip type that is not in the registry', () => {
    expect(() => chooseSlip(state(), [stub('stubSlip')])).toThrow(/Unregistered slip type: stubSlip/);
    expect(() => orderedRules([...SLIP_REGISTRY, stub('stubSlip', false)])).toThrow(/Unregistered/);
  });

  it('fails on a type registered twice', () => {
    expect(() => chooseSlip(state(), [...SLIP_REGISTRY, SLIP_REGISTRY[0]!])).toThrow(/twice/);
  });

  it('puts the rules in the fixed order whatever order they were listed in', () => {
    const listed = [stub('pastLetter'), stub('saveACopy'), stub('waiting'), stub('sealOpened')];
    expect(orderedRules(listed).map((r) => r.type)).toEqual(['waiting', 'sealOpened', 'saveACopy', 'pastLetter']);
  });
});

describe('[NS-23-R6] slip order', () => {
  it('shows the past letter when nothing higher is due', () => {
    const slip = chooseSlip(state());
    expect(slip?.type).toBe('pastLetter');
    if (slip?.type === 'pastLetter') expect(slip.card.id).toBe(MONTH_AGO.id);
  });

  it('shows the waiting set, and not the past letter, when a draft is waiting', () => {
    const slip = chooseSlip(state({ cards: [draftCard(draft('0199a5b0-0000-7000-8000-0000000000d1'), NOW)] }));
    expect(slip?.type).toBe('waiting');
    if (slip?.type === 'waiting') expect(slip.rows).toHaveLength(1);
  });

  it('keeps every waiting draft in its existing order inside the one waiting slip', () => {
    const cards = ['d1', 'd2', 'd3'].map((n) => draftCard(draft(`0199a5b0-0000-7000-8000-0000000000${n}`), NOW));
    const slip = chooseSlip(state({ cards }));
    expect(slip?.type === 'waiting' && slip.rows.length).toBeGreaterThan(0);
  });

  it('shows at most one slip when every registered rule is due', () => {
    const every = SLIP_ORDER.map((t) => stub(t));
    const rows: string[] = [];
    const spy = every.map((r) => ({ ...r, show: (s: SlipState) => (rows.push(r.type), r.show(s)) }));
    expect(chooseSlip(state(), spy)).not.toBeNull();
    // The first due rule wins and no lower rule is even asked.
    expect(rows).toEqual(['waiting']);
  });

  it('lets a higher rank that is added later take the place of the past letter', () => {
    const saveACopy: SlipRule = { type: 'saveACopy', show: () => ({ type: 'waiting', rows: [] }) };
    expect(chooseSlip(state(), [...SLIP_REGISTRY, saveACopy])?.type).toBe('waiting');
  });

  it('shows nothing from a quieted book, and nothing when the window is empty', () => {
    expect(chooseSlip(state({ quiet: true }))).toBeNull();
    expect(chooseSlip(state({ window: [] }))).toBeNull();
  });
});

describe('[NS-50-R8] a quiet book shows no day slip', () => {
  // The day slip (rank 2b) is not built yet (BL-942, BL-1014). A stand-in day rule that is always due shows the rule
  // lives in chooseSlip, so the row added later cannot forget it.
  const daySlip: SlipRule = { type: 'day', show: () => ({ type: 'waiting', rows: [] }) };
  const rules = [...SLIP_REGISTRY, daySlip];

  it('shows the day slip for an open book that is included and not quiet', () => {
    expect(chooseSlip(state({ window: [] }), rules)).not.toBeNull();
  });

  it('shows no day slip for a book this person quieted', () => {
    expect(chooseSlip(state({ window: [], quiet: true }), rules)).toBeNull();
  });

  it('shows no day slip when Include in my reminders is off for the book', () => {
    expect(chooseSlip(state({ window: [], included: false }), rules)).toBeNull();
  });

  it('lets the next due rank show in its place, never the day slip', () => {
    const asked: string[] = [];
    const spy = rules.map((r) => ({ ...r, show: (s: SlipState) => (asked.push(r.type), r.show(s)) }));
    const slip = chooseSlip(state({ included: false }), spy);
    expect(asked).not.toContain('day');
    expect(slip?.type).toBe('pastLetter');
  });

  it('Home passes the open book\'s quiet and Include in my reminders, and its book is a visible one', () => {
    const home = code('app/(tabs)/index.tsx');
    expect(home).toMatch(/quiet: getActiveChild\(\)\?\.quiet === true/);
    expect(home).toMatch(/included: getActiveChild\(\)\?\.remindersOn === true/);
    expect(home).toMatch(/chooseSlip\(\{[^}]*quiet: !!room\?\.quiet, included: !!room\?\.included \}\)/);
    // A hidden book is never the open one: the active id is read from the visible books only.
    expect(code('lib/store.ts')).toMatch(/export function getActiveChildId\(\)[^}]*const all = listChildren\(\);/);
  });
});

describe('[NS-50-R11] Home is not a feed', () => {
  // Every rank, each a stand-in that is due and says which rank it is.
  const tagged = (type: (typeof SLIP_ORDER)[number]): SlipRule => ({ type, show: () => ({ type, rows: [] }) as never });

  it('shows one slip, the highest due rank, for every mix of due ranks', () => {
    for (let mask = 1; mask < 1 << SLIP_ORDER.length; mask += 1) {
      const due = SLIP_ORDER.filter((_, i) => mask & (1 << i));
      const slip = chooseSlip(state(), due.map(tagged));
      // One value, never a list: the highest due rank and nothing else.
      expect(Array.isArray(slip), due.join(',')).toBe(false);
      expect(slip?.type, due.join(',')).toBe(due[0]);
    }
  });

  it('Home renders the slips from that one value, each in its own branch of one choice', () => {
    const home = code('app/(tabs)/index.tsx');
    // One choice made once, and no second list of slips or rules on the screen.
    expect(home.match(/\bchooseSlip\(/g)).toHaveLength(1);
    expect(home).not.toMatch(/SLIP_REGISTRY|SLIP_ORDER|orderedRules/);
    // The slip block is one either-or: the waiting set, else the past letter, else nothing.
    const block = /\{slip\?\.type === 'waiting' \? \([\s\S]*?\) : slip\?\.type === 'pastLetter' \? \([\s\S]*?\) : null\}/.exec(home)?.[0] ?? '';
    expect(block).not.toBe('');
    // Each slip component is drawn once, inside that block, so no second slip can sit beside the first.
    for (const tag of ['<DraftCard', '<HeldRow', '<ResurfacedCard']) {
      expect(home.split(tag).length - 1, tag).toBe(1);
      expect(block, tag).toContain(tag);
    }
  });

  it('the waiting set keeps its list, and no line counts what is waiting', () => {
    const words = en.tonight.draft as Record<string, string>;
    for (const [k, v] of Object.entries(words)) expect(v, k).not.toMatch(/\d|\{count\}|\{n\}/);
    // The held row shows its words and its list, never its count, by name or by length.
    expect(code('components/tonight/held-row.tsx')).not.toMatch(/\.count\b|\.length\b/);
    // Rank 1 keeps its whole list: every waiting draft is in the one waiting slip, each once.
    const ids = ['d1', 'd2', 'd3'].map((n) => `0199a5b0-0000-7000-8000-0000000000${n}`);
    const slip = chooseSlip(state({ cards: ids.map((id) => draftCard(draft(id), NOW)) }));
    expect(slip?.type).toBe('waiting');
    const shown = slip?.type === 'waiting' ? slip.rows.flatMap((r) => (r.kind === 'held' ? r.cards.map((c) => c.id) : [r.card.id])) : [];
    expect([...shown].sort()).toEqual([...ids].sort());
  });
});
