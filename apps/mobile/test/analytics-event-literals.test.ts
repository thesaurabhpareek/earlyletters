/// <reference types="node" />
/**
 * BL-1261 (ER-B08; rule V3 of docs/analytics/instrumentation/00-event-standard.md): the app names an event only through
 * the registry. A track call in apps/mobile/src passes `EV.<name>` (packages/analytics/src/registry.ts) or goes through a
 * typed helper from `@/lib/analytics/track`; it never writes the name as a string, a template or a concatenation.
 *
 * The scan reads every source file with the TypeScript parser, so a call split over lines or a name in a comment is read
 * as the code says. A name with no registry row yet (a held catalogue name, `HELD_EVENTS` in catalog.ts) has no `EV`
 * constant, so its call sites stay literal until its row lands: those are pinned below, one line per call site. The pin
 * fails on a new literal, on a pinned call site that has gone, and on a pinned name that has since gained a registry row
 * (its call sites then move to `EV`). Adding a row is registry work (ER-B02), not this file's.
 *
 * The second half is the funnel-step inventory: every step of `FUNNELS` and the four basics candidates privacy advised on
 * 24 Nov 2026 (wire-names.ts, note 1) has one named trigger in the app, and the ones that run as plain functions are
 * run here and fire once. Nothing here sends anything: analytics stay off in every profile.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { EV, FUNNELS, HELD_EVENTS, REGISTRY, ROUTE_MAP } from '@scribe/analytics';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stripComments } from './helpers/strip-comments';

const SRC = join(__dirname, '../src');

type Finding = { file: string; line: number; name: string; kind: 'literal' | 'built' | 'constant' | 'other' };

/** Track calls in one file: the callee is `track` or `<anything>.track`, and the first argument names the event. */
export function trackCallNames(file: string, text: string): Finding[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Finding[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.arguments.length > 0) {
      const callee = n.expression;
      const isTrack = (ts.isIdentifier(callee) && callee.text === 'track') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'track');
      if (isTrack) {
        const a = n.arguments[0];
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) out.push({ file, line, name: a.text, kind: 'literal' });
        else if (ts.isTemplateExpression(a) || (ts.isBinaryExpression(a) && a.operatorToken.kind === ts.SyntaxKind.PlusToken)) out.push({ file, line, name: a.getText(sf), kind: 'built' });
        else if (ts.isPropertyAccessExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === 'EV') out.push({ file, line, name: a.name.text, kind: 'constant' });
        // Fail closed: a variable, a conditional, a call, `EV['x']` or anything else is recorded, so a name passed
        // through an alias cannot slip past the scan. The non-analytics `.track` calls are pinned below.
        else out.push({ file, line, name: a.getText(sf), kind: 'other' });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && !n.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const files = sourceFiles(SRC);
const findings = files.flatMap((p) => trackCallNames(relative(SRC, p), readFileSync(p, 'utf8')));
const site = (f: Finding) => `${f.file} ${f.name}`;

/** `.track` calls that are not analytics (the recorder's finalising queue). Each is pinned so a new one is looked at. */
const NON_ANALYTICS_TRACK: readonly string[] = ['lib/capture/recorder.ts draftId'];

/**
 * Held catalogue names still written as literals, one entry per call site (file, then name). Each is a gap for the
 * registry (ER-B02): it has no row in registry.ts, so validate.ts drops it, and no `EV` constant exists for it.
 * Shrink only: remove an entry in the PR that moves its name into the registry and its call site onto `EV`.
 */
const KNOWN_GAPS = [
  'app/(auth)/sign-in/index.tsx onboarding:sign_in_dismiss',
  'app/invite/index.tsx family:invite_fail',
  'app/invite/index.tsx family:invite_open',
  'app/invite/index.tsx family:invite_open',
  'app/invite/new.tsx family:invite_fail',
  'app/letter/[id].tsx me:setting_update',
  'app/review.tsx book:playback_start',
  'app/review.tsx capture:edit_restore',
  'app/review.tsx capture:review_update',
  'app/review.tsx capture:review_update',
  'app/review.tsx capture:review_update',
  'app/review.tsx capture:review_update',
  'app/settings/appearance.tsx me:setting_update',
  'app/settings/appearance.tsx me:setting_update',
  'app/settings/plus.tsx plus:code_submit',
  'app/settings/plus.tsx plus:restore_complete',
  'app/settings/reminders.tsx me:setting_update',
  'app/settings/reminders.tsx notifications:permission_submit',
  'app/settings/storage.tsx me:setting_update',
  'components/asks/reminder-prime-ask.tsx notifications:permission_submit',
  'components/asks/reminder-prime-ask.tsx notifications:reminder_prime_submit',
  'components/asks/reminder-prime-ask.tsx notifications:reminder_prime_submit',
  'components/asks/reminder-prime-ask.tsx notifications:reminder_prime_view',
  'components/child/child-switcher.tsx capture:child_update',
  'components/child/plus-gate.tsx plus:code_submit',
  'components/player/audio-player.tsx book:playback_start',
  'components/player/audio-player.tsx me:setting_update',
  'lib/analytics/observers.ts system:sync_fail',
];

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

describe('[V3] no event name is written as a literal at a track call (BL-1261)', () => {
  it('the scan reads the app: many files, and the registry calls it finds are EV constants', () => {
    expect(files.length).toBeGreaterThan(200);
    const constants = findings.filter((f) => f.kind === 'constant');
    expect(constants.length).toBeGreaterThanOrEqual(10);
    // Every constant used is a real EV key, so a typo cannot pass as a constant.
    for (const f of constants) expect(has(EV, f.name), site(f)).toBe(true);
  });

  it('no name is built from a template or a concatenation', () => {
    expect(findings.filter((f) => f.kind === 'built').map(site)).toEqual([]);
  });

  it('fails closed: any other first argument is a pinned non-analytics call, so an aliased name is caught', () => {
    const others = findings.filter((f) => f.kind === 'other').map((f) => `${f.file} ${f.name}`).sort();
    expect(others).toEqual([...NON_ANALYTICS_TRACK].sort());
    expect(trackCallNames('alias.ts', "const n = 'system:error_view';\ntrack(n, {});").map((f) => f.kind)).toEqual(['other']);
    expect(trackCallNames('cond.ts', "track(ok ? EV.screenView : 'x', {});").map((f) => f.kind)).toEqual(['other']);
  });

  it('every literal left is a pinned held name: a new literal or a stale pin fails', () => {
    const literals = findings.filter((f) => f.kind === 'literal').map(site).sort();
    expect(literals).toEqual([...KNOWN_GAPS].sort());
  });

  it('no literal names a registry event: a registry name has an EV constant and must use it', () => {
    const registryLiterals = findings.filter((f) => f.kind === 'literal' && has(REGISTRY, f.name)).map(site);
    expect(registryLiterals).toEqual([]);
  });

  it('each pinned gap is a held catalogue name with no registry row (once a row lands, the pin fails and the site moves to EV)', () => {
    for (const g of new Set(KNOWN_GAPS)) {
      const name = g.slice(g.lastIndexOf(' ') + 1);
      expect(has(REGISTRY, name), g).toBe(false);
      expect(has(HELD_EVENTS, name), g).toBe(true);
    }
  });

  it('control: a planted literal, template and concatenation are each found; an EV constant and a helper are not literals', () => {
    const planted = [
      "track('plus:offer_view', { trigger: 'settings' });",
      'analytics.track(`plus:${kind}_view`, {});',
      "a.track('plus:' + kind, {});",
      'track(`screen_view`, { route });',
      'track(EV.plusOfferViewed, { trigger: "settings" });',
      'trackLetterSaved({ mode: "typed" });',
      'finalizing.track(draftId, job);',
      "// track('commented_out', {});",
    ].join('\n');
    expect(trackCallNames('planted.ts', planted).map((f) => [f.kind, f.name])).toEqual([
      ['literal', 'plus:offer_view'],
      ['built', '`plus:${kind}_view`'],
      ['built', "'plus:' + kind"],
      ['literal', 'screen_view'],
      ['constant', 'plusOfferViewed'],
      ['other', 'draftId'],
    ]);
  });

  it('control: putting a literal back into a real file is caught on the line it was planted', () => {
    const real = readFileSync(join(SRC, 'lib/billing/keep-step.ts'), 'utf8');
    expect(trackCallNames('keep-step.ts', real).filter((f) => f.kind === 'literal')).toEqual([]);
    const planted = real.replace('track(EV.keepGateShown,', "track('plus:keep_gate_view',");
    expect(planted).not.toBe(real);
    const found = trackCallNames('keep-step.ts', planted).filter((f) => f.kind === 'literal');
    expect(found.map((f) => f.name)).toEqual(['plus:keep_gate_view']);
    expect(planted.split('\n')[found[0].line - 1]).toContain("track('plus:keep_gate_view',");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Funnel steps: one named trigger in the app for each
// ---------------------------------------------------------------------------------------------------------------------

/** Privacy's advice on the basics candidates (CPrivO-52, 24 Nov 2026; wire-names.ts note 1). Advice only: the tier stays `consented`. */
const PRIVACY_FUNNEL_CANDIDATES = ['capture:letter_save', 'capture:take_start', 'plus:offer_view', 'keeping:export_complete'];

/** Each funnel step, the file that fires it and the call that does, read from comment-free source. */
const FUNNEL_TRIGGERS: Record<string, { file: string; call: RegExp }> = {
  'onboarding:book_create': { file: 'app/onboarding.tsx', call: /track\(EV\.childAdded, \{/ },
  'capture:take_start': { file: 'lib/capture/start-capture.ts', call: /trackCaptureStarted\(\{/ },
  'capture:transcript_complete': { file: 'lib/transcription-queue/index.ts', call: /trackTranscriptionCompleted\(\{/ },
  'capture:letter_save': { file: 'app/review.tsx', call: /trackLetterSaved\(\{/ },
  'plus:allowance_reach': { file: 'lib/billing/keep-step.ts', call: /track\(EV\.freeAllowanceReached, \{/ },
  'plus:keep_gate_view': { file: 'lib/billing/keep-step.ts', call: /track\(EV\.keepGateShown, \{/ },
  'plus:keep_gate_plan_start': { file: 'components/child/plus-gate.tsx', call: /track\(EV\.plusStartedFromGate, \{/ },
  'plus:offer_view': { file: 'components/child/plus-gate.tsx', call: /track\(EV\.plusOfferViewed, \{/ },
  'plus:offer_end': { file: 'components/child/plus-gate.tsx', call: /track\(EV\.plusOfferClosed, \{/ },
  'plus:plan_update': { file: 'lib/analytics/observers.ts', call: /createPlanObserver\(analytics\)/ },
  'system:app_open': { file: 'lib/analytics/index.ts', call: /await lifecycle\.launch\(/ },
  'book:book_screen_view': { file: 'lib/analytics/use-screen-views.ts', call: /analytics\.track\(EV\.screenView, \{ route \}\)/ },
  'book:letter_detail_screen_view': { file: 'lib/analytics/use-screen-views.ts', call: /analytics\.track\(EV\.screenView, \{ route \}\)/ },
  'family:invite_create': { file: 'app/invite/new.tsx', call: /trackInviteCreated\(\{/ },
  'family:invite_accept': { file: 'lib/analytics/observers.ts', call: /trackers\.trackInviteAccepted\(/ },
  'keeping:export_complete': { file: 'app/settings/export.tsx', call: /trackExportCompleted\(\{/ },
};

describe('funnel steps each have a trigger in the app (BL-1261)', () => {
  it('the table covers every FUNNELS step and the privacy candidates, and nothing else', () => {
    const steps = new Set<string>([...Object.values(FUNNELS).flat(), ...PRIVACY_FUNNEL_CANDIDATES]);
    expect(Object.keys(FUNNEL_TRIGGERS).sort()).toEqual([...steps].sort());
  });

  it('each trigger call is in its file, outside comments', () => {
    for (const [step, t] of Object.entries(FUNNEL_TRIGGERS)) {
      const src = stripComments(readFileSync(join(SRC, t.file), 'utf8'));
      expect(src, `${step} in ${t.file}`).toMatch(t.call);
    }
  });

  it('the two screen-view steps are the Book and letter routes the router hook sends', () => {
    expect(ROUTE_MAP['book']).toBe('book');
    expect(ROUTE_MAP['letter/[id]']).toBe('letter_detail');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Fires once on its trigger: the funnel steps whose trigger is a plain function
// ---------------------------------------------------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  started: [] as unknown[],
  tracked: [] as { name: string; props: unknown }[],
  pushed: [] as unknown[],
  segments: [] as string[],
}));

vi.mock('expo-router', () => ({
  router: { push: (to: unknown) => void h.pushed.push(to) },
  useSegments: () => h.segments,
}));
vi.mock('react', () => ({ useEffect: (fn: () => void) => void fn() }));
vi.mock('../src/lib/analytics/track', () => ({
  childIndexOf: () => 0,
  promptKindOf: () => null,
  trackCaptureStarted: (i: unknown) => void h.started.push(i),
}));
vi.mock('../src/lib/analytics/index', () => ({
  analytics: { track: (name: string, props: unknown) => void h.tracked.push({ name, props }) },
}));
vi.mock('../src/lib/resilience/start-intent', () => ({ armListenStart: () => {} }));
vi.mock('../src/lib/store', () => ({
  getActiveChildId: () => null,
  listEntries: () => [],
  saveEntry: () => {},
  todayISO: () => '2026-11-20',
  uuidv7: () => '0199a5b0-0000-7000-8000-000000000001',
}));
vi.mock('../src/lib/capture/quiet-day-save.logic', () => ({ keepQuietDay: () => ({ kind: 'quietDayNotSaved' }) }));

const { startCapture } = await import('../src/lib/capture/start-capture');
const { useScreenViews } = await import('../src/lib/analytics/use-screen-views');

beforeEach(() => {
  h.started.length = 0;
  h.tracked.length = 0;
  h.pushed.length = 0;
});

describe('capture:take_start fires once per capture that opens a screen', () => {
  it('Speak and Type each send one, with the mode of the screen they open', () => {
    startCapture({ source: 'speak' });
    expect(h.started).toEqual([{ mode: 'spoken', source: 'tonight', promptKind: null, childIndex: 0, role: 'parent' }]);
    startCapture({ source: 'type' });
    expect(h.started).toHaveLength(2);
    expect(h.started[1]).toMatchObject({ mode: 'typed' });
    expect(h.pushed).toHaveLength(2);
  });

  it('the photo start, Not much today and the reserved doorways send none', () => {
    for (const source of ['photo', 'notMuchToday', 'widget', 'controlCenterControl', 'actionButton', 'siri'] as const) startCapture({ source });
    expect(h.started).toEqual([]);
  });
});

describe('the Book and letter screen views fire once per route shown, by template', () => {
  it('Book and a letter each send one screen_view with the route value, never the id', () => {
    h.segments = ['(tabs)', 'book'];
    useScreenViews();
    h.segments = ['letter', '[id]'];
    useScreenViews();
    expect(h.tracked).toEqual([
      { name: EV.screenView, props: { route: 'book' } },
      { name: EV.screenView, props: { route: 'letter_detail' } },
    ]);
  });

  it('a route with no analytics route sends nothing', () => {
    h.segments = ['not-a-route'];
    useScreenViews();
    expect(h.tracked).toEqual([]);
  });
});
