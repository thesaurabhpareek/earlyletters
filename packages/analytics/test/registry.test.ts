/**
 * ER-A07 (BL-1242), P6 of the adapter split (BL-2149): the static validator rules V1 to V10 and V16 of
 * `registry-rules.ts`. Each rule passes on the shipped registry, code and TRACKING_PLAN.md, and fails under its planted
 * case (a positive and a negative self-test per rule). The shipped-registry canary stays for BL-2123.
 *
 * The rules are strict. Where the shipped data does not meet a check yet, the check is named in `REMAINDER` below with the
 * row that closes it, and a test pins exactly what still fails, so the list can only shrink: a fixed item fails the pin
 * until it is taken off. Planted rows use the fictional family Asha only. Nothing here sends or turns analytics on.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as barrel from '../src';
import { GLOBAL_PROPS, HELD_EVENTS, ROUTE } from '../src/catalog';
import { AREAS, ID_ROWS } from '../src/ids';
import { PLAN_BEGIN, PLAN_END } from '../src/plan-doc';
import { EV, FUNNELS, PROP, REGISTRY } from '../src/registry';
import {
  blankComments,
  checkRegistry,
  generatedNames,
  RULES,
  scanTrackCalls,
  trackCallArgs,
  type CheckId,
  type RegistryInput,
  type RuleFailure,
  type RuleId,
  type RuleRow,
} from '../src/registry-rules';
import { bool, int, oneOf, type PropSpec } from '../src/schema';
import { WIRE_ROWS, WIRE_VERBS, type RowKind } from '../src/wire-names';

const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** Files whose `track(` calls V3 and V10 read: the app's sources and the package's send path, without tests and the data and generator modules. */
function sources(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, skip: (f: string) => boolean) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel, skip);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !skip(rel)) out[rel] = read(rel);
    }
  };
  walk('packages/analytics/src', (f) => /\/(registry|registry-rules|catalog|values|plan-doc|wire-names)\.ts$/.test(f) || f.includes('/insights/'));
  walk('apps/mobile/src', () => false);
  return out;
}

/** The sendable event names in the generated tables of TRACKING_PLAN.md: every table row, less the "Held, not sendable" line. */
function planEventNames(): string[] {
  const plan = read('docs/analytics/TRACKING_PLAN.md');
  const block = plan.slice(plan.indexOf(PLAN_BEGIN), plan.indexOf(PLAN_END));
  const heldLine = block.split('\n').find((l) => l.startsWith('Held, not sendable')) ?? '';
  const held = new Set([...heldLine.matchAll(/`([^`]+)`/g)].map((m) => m[1]!));
  return [...block.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!).filter((n) => !held.has(n));
}

const patterns = Object.fromEntries(
  Object.entries(WIRE_ROWS).flatMap(([k, r]: [string, RowKind]) => (r.status === 'pattern' ? [[k, { suffix: r.suffix, idKind: r.idKind }]] : [])),
);
const roster: string[] = (JSON.parse(read('agents/roster.json')) as { agents: { handle: string }[] }).agents.map((a) => a.handle);

/** The shipped registry, code and docs, as the rules read them. */
const SHIPPED: RegistryInput = {
  registry: REGISTRY,
  ev: EV,
  prop: PROP,
  globalProps: GLOBAL_PROPS,
  funnels: FUNNELS,
  funnelWindows: {},
  areas: AREAS,
  verbs: WIRE_VERBS,
  patterns,
  ids: ID_ROWS,
  // `surface` ids are element ids (wire-names.ts: `surface_impressed` is the `<area>:<element_id>_view` pattern).
  // `surface` is a plain enum on two other events, so the id-ref one is named by its event.
  idRefProps: { route: 'screen', control: 'control', 'surface_impressed.surface': 'element', metric: 'metric' },
  heldNames: Object.keys(HELD_EVENTS),
  sources: sources(),
  wrappers: { 'packages/analytics/src/trackers.ts': ['name'] },
  // `finalizing.track(draftId, job)` holds a draft's save job open (lib/capture/finishing.ts); it is not analytics.
  otherReceivers: { 'apps/mobile/src/lib/capture/recorder.ts': ['finalizing'] },
  planEventNames: planEventNames(),
  roster,
  // CR-186: analytics are off in every profile, so no build has sent a name yet.
  shippedNames: [],
};

/**
 * Checks the shipped data does not meet yet (BL-1242 remainder). Each one changes what the registry ships or needs a
 * product or privacy call, so this PR names it instead of guessing. The pin below lists every subject that still fails.
 */
const REMAINDER: Readonly<Partial<Record<CheckId, string>>> = {
  'V4.id_registered': 'CONTROL, SURFACE and PERF_METRIC values (registry.ts) are not in the id registry: ids.ts seeds screens only; each needs an area and an IA-FINAL id (ER-B01 follow-on)',
  'V4.id_ends_in_verb': 'screen id `invite` (ids.ts) and metric `cold_start` (registry.ts PERF_METRIC) end in a verb token; renaming changes generated names',
  'V5.standard_fields': 'RegistryRow has none of owner, side, consent_gate, v, supersedes, funnels, sampling, status (ER-A07)',
  'V5.area_is_category': 'row `area` is the catalogue grouping (app, consent, entry, children, errors, moments), not the category; changing it re-renders TRACKING_PLAN.md',
  'V6.bool_prefix': 'bool renames of posthog-standard.md 2.7 (signed_in, had_local_data, came_from_invite, from_notification_2h, added_together, in_first_run, shared, ok)',
  'V9.area': 'funnel ids f_keep_plus_started and f_return_book_read name a stage, not one of the nine areas',
  'V9.window': 'FUNNELS rows carry no window (session, d1, d7, d30)',
};

const key = (f: RuleFailure) => `${f.check}|${f.subject}|${f.detail}`;
const shippedFailures = (rule: RuleId) => RULES[rule](SHIPPED);
/** What a rule reports on the shipped data beyond the named remainder. Must be empty. */
const beyondRemainder = (rule: RuleId) => shippedFailures(rule).filter((f) => !(f.check in REMAINDER));
/** The findings a planted input adds to the shipped ones, as `check subject` lines. */
function planted(rule: RuleId, input: RegistryInput): string[] {
  const before = new Set(shippedFailures(rule).map(key));
  return RULES[rule](input).filter((f) => !before.has(key(f))).map((f) => `${f.check} ${f.subject}`);
}
const checks = (rule: RuleId, input: RegistryInput) => [...new Set(planted(rule, input).map((l) => l.split(' ')[0]))].sort();

/** A complete row in the shape of posthog-standard.md 6.1, for planted cases. */
const row = (over: Partial<RuleRow> = {}): RuleRow => ({
  stage: 'capture',
  decision: 'Whether the Asha test family finishes a planted letter, so we decide what to fix first.',
  area: 'capture',
  when: 'A planted letter is saved',
  reqs: ['PRD-REQ-016'],
  level: 'L2',
  tier: 'consented',
  props: {},
  owner: roster[0],
  side: 'phone',
  consent_gate: 'analytics_consent',
  v: 1,
  supersedes: 'none',
  funnels: [],
  sampling: 'always',
  status: 'built',
  ...over,
});
/** The shipped input with one planted row (and its EV constant and plan line, so V8 stays quiet unless the test wants it). */
const withRow = (name: string, r: RuleRow, extra: Partial<RegistryInput> = {}): RegistryInput => ({
  ...SHIPPED,
  registry: { ...SHIPPED.registry, [name]: r },
  ev: r.side && r.side !== 'phone' ? SHIPPED.ev : { ...SHIPPED.ev, planted: name },
  planEventNames: [...SHIPPED.planEventNames, name],
  ...extra,
});
const withProps = (props: Record<string, PropSpec>) => withRow('capture:planted_save', row({ props }));

describe('the rules module', () => {
  it('is exported from the barrel (one export line, P6) and imports only schema and registry', () => {
    expect(barrel.checkRegistry).toBe(checkRegistry);
    const src = readFileSync(resolve(__dirname, '../src/registry-rules.ts'), 'utf8');
    expect([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort()).toEqual(['./registry', './schema']);
  });

  it('finds nothing on the shipped registry, code and TRACKING_PLAN.md beyond the named remainder', () => {
    expect(checkRegistry(SHIPPED).filter((f) => !(f.check in REMAINDER)).map((f) => `${f.check} ${f.subject}: ${f.detail}`)).toEqual([]);
  });

  it('the remainder is real and shrink-only: exactly these subjects still fail each named check', () => {
    const by = (c: string) => [...new Set(checkRegistry(SHIPPED).filter((f) => f.check === c).map((f) => f.subject))].sort();
    expect(Object.fromEntries(Object.keys(REMAINDER).map((c) => [c, by(c)]))).toEqual({
      'V4.id_registered': [
        ...['tonight_speak', 'tonight_write', 'review_keep', 'review_play_back', 'book_read_together', 'keep_sheet_start_plus', 'keep_sheet_hold', 'invite_share'].map((v) => `control_tapped.control=${v}`),
        ...['cold_start', 'speak_to_mic', 'save_commit', 'book_first_render', 'transcription_ready'].map((v) => `perf_measured.metric=${v}`),
        ...['tonight_prompt', 'keep_sheet', 'reminder_card', 'invite_card'].map((v) => `surface_impressed.surface=${v}`),
      ].sort(),
      'V4.id_ends_in_verb': ['metric:cold_start', 'screen:invite'],
      'V5.standard_fields': Object.keys(REGISTRY).sort(),
      'V5.area_is_category': [
        'onboarding:book_create', 'onboarding:sign_in_complete', 'system:analytics_consent_accept', 'system:app_open', 'system:error_view',
        'book:moments_card_open', 'book:moments_card_view',
      ].sort(),
      'V6.bool_prefix': [
        'capture:letter_save.from_notification_2h', 'family:invite_create.shared', 'onboarding:book_create.added_together', 'onboarding:book_create.in_first_run',
        'onboarding:sign_in_complete.had_local_data', 'perf_measured.ok', 'system:analytics_consent_accept.came_from_invite', 'system:analytics_consent_accept.signed_in',
      ].sort(),
      'V9.area': ['f_keep_plus_started', 'f_return_book_read'],
      'V9.window': Object.keys(FUNNELS).sort(),
    });
  });
});

describe('V1: every phone name matches the colon grammar', () => {
  it('passes on the shipped registry, and the four bare keys are exactly the pattern keys (no grandfathered list)', () => {
    expect(beyondRemainder('V1')).toEqual([]);
    expect(Object.keys(REGISTRY).filter((n) => !n.includes(':')).sort()).toEqual(Object.keys(patterns).sort());
  });

  it('accepts a wire name, a versioned category and a server row with a dotted name', () => {
    expect(planted('V1', withRow('capture_v2:letter_save', row()))).toEqual([]);
    expect(planted('V1', withRow('capture.letter.counted', row({ side: 'server', consent_gate: 'none_server_aggregate' })))).toEqual([]);
  });

  it('fails on planted names that break it, and on a generated name from an id with no area of the nine', () => {
    for (const bad of ['capture:LetterSave', 'capture.letter.saved', 'garden:letter_save', 'capture:letter_save_', '$exception', `capture:${'a'.repeat(60)}_save`, 'letter_saved', 'capture:asha_save_v2']) {
      expect(checks('V1', withRow(bad, row())), bad).toEqual(['V1.grammar']);
    }
    const ids = [...ID_ROWS, { kind: 'screen', id: 'asha_garden', area: 'garden', ia: 'A-S01' }];
    expect(planted('V1', { ...SHIPPED, ids })).toEqual(['V1.generated garden:asha_garden_screen_view']);
  });
});

describe('V2: a listed verb last, and click, measure and screen_view only on generated names', () => {
  it('passes on the shipped registry', () => {
    expect(beyondRemainder('V2')).toEqual([]);
  });

  it('accepts a domain verb and the four pattern pairings', () => {
    expect(planted('V2', withRow('plus:planted_reach', row()))).toEqual([]);
    expect(planted('V2', { ...SHIPPED, patterns: { ...patterns, screen_view: { suffix: 'screen_view', idKind: 'screen' } } })).toEqual([]);
  });

  it('fails on an unlisted verb, a domain click or measure, and a pattern whose suffix does not pair with its id kind', () => {
    expect(planted('V2', withRow('capture:letter_saving', row()))).toEqual(['V2.verb capture:letter_saving']);
    expect(planted('V2', withRow('capture:letter_generate', row()))).toEqual(['V2.verb capture:letter_generate']);
    expect(planted('V2', withRow('capture:home_speak_click', row()))).toEqual(['V2.pairing capture:home_speak_click']);
    expect(planted('V2', withRow('system:cold_start_measure', row()))).toEqual(['V2.pairing system:cold_start_measure']);
    expect(planted('V2', { ...SHIPPED, patterns: { ...patterns, control_tapped: { suffix: 'click', idKind: 'screen' } } })).toEqual(['V2.pairing control_tapped']);
  });
});

describe('V3: a name reaches track( only as a constant or a literal of a known event', () => {
  it('passes on the shipped sources, and the scan really reads the call sites', () => {
    expect(beyondRemainder('V3')).toEqual([]);
    const calls = Object.entries(SHIPPED.sources).flatMap(([path, text]) => trackCallArgs(text, SHIPPED.otherReceivers[path]));
    expect(calls.length).toBeGreaterThanOrEqual(46);
    expect(calls).toContain('EV.perfMeasured');
    expect(calls).toContain("'capture:letter_save'");
  });

  it('reads the six a.track( call sites of observe.ts, and skips only the named finalizing receiver in recorder.ts', () => {
    expect(trackCallArgs(SHIPPED.sources['packages/analytics/src/observe.ts']!)).toEqual([
      "'onboarding:sign_in_fail'",
      "'onboarding:sign_in_fail'",
      "'onboarding:sign_in_complete'",
      "'me:session_end'",
      "'plus:plan_update'",
      "'notifications:notification_open'",
    ]);
    const recorder = SHIPPED.sources['apps/mobile/src/lib/capture/recorder.ts']!;
    expect(trackCallArgs(recorder)).toContain('draftId');
    expect(trackCallArgs(recorder, ['finalizing'])).not.toContain('draftId');
  });

  it('fails when a template string is planted at one of observe.ts\'s own a.track( calls', () => {
    const path = 'packages/analytics/src/observe.ts';
    const text = SHIPPED.sources[path]!;
    expect(text).toContain("a.track('me:session_end', { reason });");
    const bad = text.replace("a.track('me:session_end', { reason });", 'a.track(`me:${reason}_end`, { reason });');
    expect(planted('V3', { ...SHIPPED, sources: { ...SHIPPED.sources, [path]: bad } })).toEqual([`V3.call_site ${path}`]);
  });

  it('accepts EV, a registered or held literal on any receiver, a ternary of two, a typed wrapper parameter, a comment and a named other receiver', () => {
    const ok = [
      'analytics.track(EV.letterSaved, {});',
      "track('capture:letter_save', {});",
      "a.track('capture:letter_save', {});",
      "a?.track('capture:letter_save', {});",
      'this.analytics.track(EV.letterSaved, {});',
      "track('capture:review_update', { action: 'play_back' });",
      "track(i.action === 'tapped' ? 'book:moments_card_open' : 'book:moments_card_view', {});",
      "// track(`capture:${kind}_save`) is how not to do it",
      '/* analytics.track(nameFromAsha) */',
      'finalizing.track(draftId, job);',
    ].join('\n');
    const otherReceivers = { 'apps/mobile/src/asha.tsx': ['finalizing'] };
    expect(planted('V3', { ...SHIPPED, otherReceivers, sources: { 'apps/mobile/src/asha.tsx': ok } })).toEqual([]);
    expect(planted('V3', { ...SHIPPED, sources: { 'packages/analytics/src/trackers.ts': 'analytics.track(name, props);' } })).toEqual([]);
  });

  it('fails on a template string, a concatenation, a variable, an unknown literal, a wrapper parameter elsewhere and an unknown ternary branch, on any receiver', () => {
    for (const bad of [
      'track(`capture:${kind}_save`, {});',
      'a.track(`capture:${kind}_save`, {});',
      'a?.track(`capture:${kind}_save`, {});',
      'analytics?.track(`capture:${kind}_save`, {});',
      'this.analytics.track(nameFromAsha, {});',
      'getAnalytics().track(`capture:${kind}_save`, {});',
      'clients[0]?.track(`capture:${kind}_save`, {});',
      'a!.track(`capture:${kind}_save`, {});',
      'a.track?.(`capture:${kind}_save`, {});',
      'track?.(`capture:${kind}_save`, {});',
      'getAnalytics()!.track(`capture:${kind}_save`, {});',
      "track(ok ? 'capture:asha_save' : 'capture:letter_save', {});",
      'finalizing.track(draftId, job);',
      "analytics.track('capture:' + verb, {});",
      'track(eventFromAsha, {});',
      "track('capture:asha_letter_save', {});",
      'analytics.track(name, props);',
      "track(ok ? 'capture:letter_save' : 'capture:asha_save', {});",
    ]) {
      expect(planted('V3', { ...SHIPPED, sources: { 'apps/mobile/src/asha.tsx': bad } }), bad).toEqual(['V3.call_site apps/mobile/src/asha.tsx']);
    }
  });

  it('scans long runs of spaces, tabs and newlines, and the comment passes their worst inputs, each in under 500 ms (the old single pattern backtracked on them)', () => {
    const call = (run: string) => `a${run}.${run}track${run}(${run}'capture:letter_save')`;
    for (const unit of [' ', '\t', ' \t', '\n']) {
      const run = unit.repeat(200_000 / unit.length);
      for (const src of [`a${run}track${run}`, `${run}track${run}(`, `x${run}!${run}?.${run}track${run}`, call(run)]) {
        const t = performance.now();
        scanTrackCalls(src);
        expect(performance.now() - t, JSON.stringify(unit)).toBeLessThan(500);
      }
      expect(trackCallArgs(call(run))).toEqual(["'capture:letter_save'"]);
    }
    // The comment passes (BL-2373): unterminated strings and templates, many comment openers, quotes, slashes and `${`.
    const n = 200_000;
    for (const src of [
      `'${'a'.repeat(n)}`, `"${' '.repeat(n)}`, `\`${'a\n'.repeat(n / 2)}`, '//'.repeat(n / 2), '/*'.repeat(n / 2), `/*${' '.repeat(n)}`,
      "'".repeat(n), '"'.repeat(n), '`'.repeat(n), '/'.repeat(n), '/ '.repeat(n / 2), 'a/'.repeat(n / 2), '`${'.repeat(n / 3), '}'.repeat(n),
      `${'/*'.repeat(n / 4)}${'track('.repeat(n / 12)}`, `${"'//".repeat(n / 3)}track(`, `'${'\\\r\n'.repeat(n / 3)}`,
      `${'/*track('.repeat(n / 7)}`, `${'\n// track('.repeat(n / 10)}`,
    ]) {
      const t = performance.now();
      scanTrackCalls(src);
      expect(performance.now() - t, src.slice(0, 12)).toBeLessThan(500);
    }
  });

  it('reads track!(, a.track!(, a bracket call and type arguments, and fails on each form that hands track on', () => {
    for (const [bad, check] of [
      ['track!(`capture:${kind}_save`, {});', 'V3.call_site'],
      ['a.track!(`capture:${kind}_save`, {});', 'V3.call_site'],
      ['a!.track!(nameFromAsha, {});', 'V3.call_site'],
      ["a['track'](`capture:${kind}_save`, {});", 'V3.call_site'],
      ['a?.["track"](nameFromAsha, {});', 'V3.call_site'],
      ["track<'capture:letter_save'>(`capture:${kind}_save`, {});", 'V3.call_site'],
      ['a.track?.<AshaEvent>(nameFromAsha, {});', 'V3.call_site'],
      ['track<(x: Asha) => void>(nameFromAsha, {});', 'V3.call_site'],
      ['track\u00a0(nameFromAsha, {});', 'V3.call_site'],
      ["analytics\ufeff.track('unregistered:asha_save', {});", 'V3.call_site'],
      ['track\u2028(nameFromAsha, {});', 'V3.call_site'],
      ['x(); // the debounced function\ntrack(nameFromAsha, {});', 'V3.call_site'],
      ['x(); // about 50%.\ntrack(nameFromAsha, {});', 'V3.call_site'],
      ["x(); // see 'flush'.\ntrack(nameFromAsha, {});", 'V3.call_site'],
      ['analytics // the shared client.\n  .track(nameFromAsha, {});', 'V3.call_site'],
      ['const send = analytics.track\u00a0as\u00a0TrackFn;', 'V3.alias'],
      ['const send = a.track.bind(a);', 'V3.bind'],
      ['const send = track.bind(null);', 'V3.bind'],
      ["track.call(a, 'capture:letter_save', {});", 'V3.indirect_call'],
      ["a.track.apply(a, ['capture:letter_save', {}]);", 'V3.indirect_call'],
      ['const send = a.track?.bind(a);', 'V3.bind'],
      ["a?.track?.call(a, 'capture:letter_save', {});", 'V3.indirect_call'],
      ["track?.apply?.(a, ['capture:letter_save', {}]);", 'V3.indirect_call'],
      ['const all = [...track(`capture:${kind}_save`, {})];', 'V3.call_site'],
      ["import { flush, track as send } from '@scribe/analytics';", 'V3.alias'],
      ['const { track: send } = analytics;', 'V3.alias'],
      ['let { flush, track: send } = getAnalytics();', 'V3.alias'],
    ]) {
      expect(planted('V3', { ...SHIPPED, sources: { 'apps/mobile/src/asha.tsx': bad! } }), bad).toEqual([`${check} apps/mobile/src/asha.tsx`]);
    }
    expect(scanTrackCalls("import { track as send } from '@scribe/analytics';").escapes).toEqual([{ check: 'V3.alias', form: 'a rename or cast with as' }]);
    expect(scanTrackCalls('const { track: send } = analytics;').escapes).toEqual([{ check: 'V3.alias', form: 'a rename by destructuring' }]);
  });

  it('known miss, listed in the scan doc (BL-2373): a trailing comment inside a call after text the second pass misreads', () => {
    // Both passes miss this; it is pinned so the unseen list stays true. When the scan learns it, change this row.
    expect(scanTrackCalls("<Text>Don't</Text>{a('//'), track // c\n(nameFromAsha, {})}").args).toEqual([]);
    expect(scanTrackCalls("<Text>Don't</Text>{track // c\n(nameFromAsha, {})}").args).toEqual([]);
    // A regex after `}` read as a division: its `//` opens a comment that blanks the call.
    expect(scanTrackCalls("if (ok) {} /[//]/.test(s) && track // c\n(nameFromAsha, {})").args).toEqual([]);
    // An apostrophe alone misreads only its own line; a template it leaves open carries on (see the scan doc).
    expect(scanTrackCalls("<Text>Don't</Text>\n{track // c\n(nameFromAsha, {})}").args).toEqual(['nameFromAsha']);
    // A division read as a regex swallows a real template's opening backtick, so the template stays open lines below.
    expect(scanTrackCalls("const x = i++ / 2; const s = `a/b`;\n{track // c\n(nameFromAsha, {})}").args).toEqual([]);
    expect(scanTrackCalls("const x = i + 2; const s = `a/b`;\n{track // c\n(nameFromAsha, {})}").args).toEqual(['nameFromAsha']);
  });

  it('a trailing line comment hides no track call and no escape (BL-2373): between track and (, on a receiver, in an argument, in a pattern', () => {
    const asha = 'apps/mobile/src/asha.tsx';
    const otherReceivers = { [asha]: ['finalizing'] };
    for (const [bad, check] of [
      // Shape 1: a comment between `track` and its `(`, or inside a bracket call.
      ['track // c\n(nameFromAsha, {});', 'V3.call_site'],
      ['track // c\r\n(nameFromAsha, {});', 'V3.call_site'],
      ['track // c\u2028(nameFromAsha, {});', 'V3.call_site'],
      ['analytics.track // c\n(nameFromAsha, {});', 'V3.call_site'],
      ['track?. // c\n(nameFromAsha, {});', 'V3.call_site'],
      ['track! // c\n(nameFromAsha, {});', 'V3.call_site'],
      ["track<'x'> // c\n(nameFromAsha, {});", 'V3.call_site'],
      ["analytics[ // c\n'track'](nameFromAsha, {});", 'V3.call_site'],
      ["analytics['track' // c\n](nameFromAsha, {});", 'V3.call_site'],
      ['const send = track.bind // c\n(null);', 'V3.bind'],
      ['const send = analytics.track.call // c\n(a, nameFromAsha);', 'V3.indirect_call'],
      // Shape 2: a comment that ends in an other receiver's name.
      ['x(); // handled by finalizing.\ntrack(nameFromAsha, {});', 'V3.call_site'],
      // Shape 3: a comment in the argument list holding a comma and a ternary of constants.
      ['track( // a ? EV.x : EV.y, see\nnameFromAsha, {});', 'V3.call_site'],
      // Shape 4: a destructuring rename with a comment on the `{` or `,` line.
      ['const { // pick\ntrack: send } = analytics;', 'V3.alias'],
      ['const { flush, // pick\ntrack: send } = analytics;', 'V3.alias'],
    ]) {
      expect(planted('V3', { ...SHIPPED, otherReceivers, sources: { [asha]: bad! } }), bad).toEqual([`${check} ${asha}`]);
    }
    // The first pass reads the comment as the argument and the second reads the name: both are kept and checked.
    expect(trackCallArgs('track( // a ? EV.x : EV.y, see\nnameFromAsha, {});')).toEqual(['// a ? EV.x : EV.y', 'nameFromAsha']);
  });

  it('reads the file with both comment passes and keeps every read, so a misread of the second pass fails closed (BL-2373)', () => {
    const asha = 'apps/mobile/src/asha.tsx';
    const rows = [
      // A quote, `</` or a backtick in JSX text, then a real string holding `//`: the second pass blanks the call.
      "<Text>Don't</Text>{a('//'), track(nameFromAsha, {})}",
      "<Text>Don't</Text>{a(\"x\"), b('//'), track(nameFromAsha, {})}",
      "<Text>a</Text>{a('x/y//z'), track(nameFromAsha, {})}",
      "<Text>a</Text>{x('/'), y('//'), track(nameFromAsha, {})}",
      '<Text>Use the ` key</Text>\n<A />\n<B />\n{`https://x`}{track(nameFromAsha, {})}',
      // A division read as a regex literal that ends at a `/` inside a later string.
      "let x = i++ / 2; const s = 'a/b'; const t = '//'; track(nameFromAsha, {});",
      "const x = of / 2; const s = 'a/b'; const t = '//'; track(nameFromAsha, {});",
      "const x = 1. / 2; const s = 'a/b'; const t = '//'; track(nameFromAsha, {});",
      // A string that goes on past a line continuation (CRLF) or a raw U+2028 or U+2029 (both passes hid these).
      "const s = 'a\\\r\n// b'; track(nameFromAsha, {});",
      "const s = 'a\u2028// b'; track(nameFromAsha, {});",
      "const s = 'a\u2029// b'; track(nameFromAsha, {});",
    ];
    for (const bad of rows) {
      expect(planted('V3', { ...SHIPPED, sources: { [asha]: bad } }), bad).toEqual([`V3.call_site ${asha}`]);
      expect(trackCallArgs(bad), bad).toEqual(['nameFromAsha']);
    }
    const deprecated: RegistryInput = { ...SHIPPED, registry: { ...SHIPPED.registry, 'capture:take_cancel': { ...REGISTRY['capture:take_cancel'], status: 'deprecated' } } };
    const { captureDiscarded: _c, ...ev } = EV;
    void _c;
    for (const row of rows.slice(0, 5)) {
      const site = row.replace('nameFromAsha', "'capture:take_cancel'");
      expect(RULES.V10({ ...deprecated, ev, sources: { [asha]: site } }).map((f) => `${f.check} ${f.subject}`), site).toEqual([`V10.deprecated_emitted ${asha}`]);
    }
    // Reads come in file order, a call only the second pass reads first here.
    expect(trackCallArgs('track // c\n(nameFromAsha, {}); track(EV.letterSaved, {});')).toEqual(['nameFromAsha', 'EV.letterSaved']);
  });

  it('reads // and /* inside a string, a template or a regex literal as text, not as a comment, so no call after one is hidden (BL-2373)', () => {
    for (const bad of [
      "const u = 'http://x'; track(nameFromAsha, {});",
      'const u = "a /* b"; track(nameFromAsha, {}); const v = "*/";',
      "const u = 'it\\'s /* b'; track(nameFromAsha, {}); const v = '*/';",
      'const u = `a /* ${b} //`; track(nameFromAsha, {}); const v = `*/`;',
      'const u = `${ { a: `/*` }.a }`; track(nameFromAsha, {}); const v = `*/`;',
      'const r = /a\\/\\/b/; track(nameFromAsha, {});',
      "const r = /a\\/*/; track(nameFromAsha, {}); const s = '*/';",
      "const r = /[/*]/; track(nameFromAsha, {}); const s = '*/';",
      "if (!ok) return /[/]/.test(s) || track(nameFromAsha, {});",
      'x(); // a /* b\ntrack(nameFromAsha, {});\nconst s = "*/";',
      '/* a // b */ track(nameFromAsha, {});',
      '/* unclosed\ntrack(nameFromAsha, {});',
    ]) {
      expect(planted('V3', { ...SHIPPED, sources: { 'apps/mobile/src/asha.tsx': bad } }), bad).toEqual(['V3.call_site apps/mobile/src/asha.tsx']);
    }
    expect(trackCallArgs("track('capture://letter_save' /* c */, {}); // d")).toEqual(["'capture://letter_save'"]);
    expect(trackCallArgs('const n = a / b; track(EV.letterSaved, {}); // c')).toEqual(['EV.letterSaved']);
  });

  it('blanks comment text only, keeping line ends and every offset, and keeps strings, templates and regex literals whole', () => {
    expect(blankComments('a /* b\nc */ d // e\r\nf')).toBe('a     \n     d     \r\nf');
    expect(blankComments('a /* \u2028 */ b')).toBe('a    \u2028    b');
    expect(blankComments('`${ {a: 1}.a /* c */ }` // d')).toBe(`\`\${ {a: 1}.a ${' '.repeat(7)} }\`${' '.repeat(5)}`);
    const keep = [
      "'// not a comment' \"/* nor this */\"",
      '`a ${ { b: `c ${d} // e` }.b } // f`',
      'x = /\\/\\/[/*]/g.test(s)',
      'n = a / b / c',
      "'unterminated // string",
      '/* unclosed',
    ];
    for (const src of keep) expect(blankComments(src), src).toBe(src);
    // Each rule that keeps the pass in step, pinned: under each mutant the string `'b//c'` or a block comment is
    // misread and blanks `ok();`. Only the trailing comment is blanked.
    for (const code of [
      "<T>Don't</T>\nf('//'); ok();", // a quoted string ends at a line end
      "const s = 'a\\\r\n// b'; ok();", // a backslash before CRLF continues a string
      "const s = 'a\u2028// b'; ok();", // U+2028 is string text
      "<T>a</T>\nf('/', 'b//c'); ok();", // a regex literal ends at a line end
      "const r = /[//*]/; ok(); const s = '*/';", // a `/` in a regex class does not end it
      "x = a.in / 2; f('/', 'b//c'); ok();", // a member named like a keyword is not one
      "y = (a) / 2; f('/', 'b//c'); ok();", // a division after `)`
      "y = a[0] / 2; f('/', 'b//c'); ok();", // a division after `]`
      "y = {} / 2; f('/', 'b//c'); ok();", // a division after `}` (either reading misreads some code; the first pass reads the other)
    ]) {
      expect(blankComments(`${code} // c`), code).toBe(`${code}     `);
    }
    const mixed = '`${ {a:1}.a } /* t */` // g\nreturn /\\/*x/ /* h */';
    const blanked = blankComments(mixed);
    expect(blanked).toBe(`${mixed.slice(0, 22)}${' '.repeat(5)}\nreturn /\\/*x/${' '.repeat(8)}`);
    expect(blanked.length).toBe(mixed.length);
  });

  it('accepts those forms with a known name, declarations, an object with a track key, and a bind inside the typed wrapper module', () => {
    const ok = [
      "track!('capture:letter_save', {});",
      "a.track!('capture:letter_save', {});",
      "a['track']('capture:letter_save', {});",
      "track<'capture:letter_save'>('capture:letter_save', {});",
      'function track<E extends EventName>(name: E, props: EventProps<E>): TrackResult {',
      'export function track(name: string, props: object) {',
      '  track<E extends EventName>(name: E, props: EventProps<E>): TrackResult;',
      'const { track } = analytics;\ntrack(EV.letterSaved, {});',
      'const finishing = { track: (id: string) => id };',
      "finalizing['track'](draftId, job);",
      "type T = Pick<Analytics, 'track'>;",
    ].join('\n');
    const otherReceivers = { 'apps/mobile/src/asha.tsx': ['finalizing'] };
    expect(planted('V3', { ...SHIPPED, otherReceivers, sources: { 'apps/mobile/src/asha.tsx': ok } })).toEqual([]);
    expect(planted('V3', { ...SHIPPED, sources: { 'packages/analytics/src/trackers.ts': 'const send = analytics.track.bind(analytics);' } })).toEqual([]);
  });

  it('fails on a literal of a server, store or support row, in either ternary branch; a deprecated literal stays V10\'s alone', () => {
    for (const side of ['server', 'store', 'support'] as const) {
      const consent_gate = side === 'server' ? 'none_server_aggregate' : 'n/a';
      for (const site of ["track('capture.letter.counted', {});", "a.track(ok ? 'capture:letter_save' : 'capture.letter.counted', {});"]) {
        const input = withRow('capture.letter.counted', row({ side, consent_gate }), { sources: { 'apps/mobile/src/asha.tsx': site } });
        expect(planted('V3', input), `${side} ${site}`).toEqual(['V3.side apps/mobile/src/asha.tsx']);
      }
    }
    const phone = withRow('capture:planted_save', row(), { sources: { 'apps/mobile/src/asha.tsx': "track('capture:planted_save', {});" } });
    expect(planted('V3', phone)).toEqual([]);
    const deprecated: RegistryInput = {
      ...SHIPPED,
      registry: { ...SHIPPED.registry, 'capture:take_cancel': { ...REGISTRY['capture:take_cancel'], status: 'deprecated' } },
      sources: { 'apps/mobile/src/asha.tsx': "track('capture:take_cancel', {});" },
    };
    expect(planted('V3', deprecated)).toEqual([]);
    expect(RULES.V10(deprecated).filter((f) => f.subject === 'apps/mobile/src/asha.tsx').map((f) => f.check)).toEqual(['V10.deprecated_emitted']);
    const deprecatedServer = withRow('capture.letter.counted', row({ side: 'server', consent_gate: 'none_server_aggregate', status: 'deprecated' }), {
      sources: { 'apps/mobile/src/asha.tsx': "track('capture.letter.counted', {});" },
    });
    expect(planted('V3', deprecatedServer)).toEqual([]);
    expect(RULES.V10(deprecatedServer).filter((f) => f.subject === 'apps/mobile/src/asha.tsx').map((f) => f.check)).toEqual(['V10.deprecated_emitted']);
  });

  it('fails on a pattern key with no registry row (its generated names would not be in the registry)', () => {
    expect(planted('V3', { ...SHIPPED, patterns: { ...patterns, element_seen: { suffix: 'view', idKind: 'element' } } })).toEqual(['V3.pattern_key element_seen']);
  });
});

describe('V4: id-ref values are registered ids; no id ends in a verb, and only a screen id ends in _screen', () => {
  it('passes on the shipped registry (route values are screen ids or their route values)', () => {
    expect(beyondRemainder('V4')).toEqual([]);
    expect(planted('V4', withProps({ route: ROUTE }))).toEqual([]);
  });

  it('fails on an unregistered screen value, a verb-ending id, a non-screen id ending in _screen, and a bad id or area', () => {
    expect(planted('V4', withProps({ route: oneOf('tonight', 'asha_room') }))).toEqual(['V4.id_registered capture:planted_save.route=asha_room']);
    const plant = (r: { kind: string; id: string; area: string; ia: string }) => planted('V4', { ...SHIPPED, ids: [...ID_ROWS, r] });
    expect(plant({ kind: 'element', id: 'letter_card_open', area: 'book', ia: 'B-S01' })).toEqual(['V4.id_ends_in_verb element:letter_card_open']);
    expect(plant({ kind: 'control', id: 'home_screen', area: 'capture', ia: 'A-S01' })).toEqual(['V4.screen_suffix control:home_screen']);
    expect(plant({ kind: 'element', id: 'Asha Card', area: 'book', ia: 'B-S01' })).toEqual(['V4.id_shape element:Asha Card']);
    expect(plant({ kind: 'element', id: 'asha_card', area: 'garden', ia: 'B-S01' })).toEqual(['V4.id_shape element:asha_card']);
  });
});

describe('V5: every field, one requirement, one decision', () => {
  it('passes on the shipped registry', () => {
    expect(beyondRemainder('V5')).toEqual([]);
  });

  it('accepts a complete 6.1 row, a server row with its own gate, and a row that lists the funnels using it', () => {
    expect(planted('V5', withRow('capture:planted_save', row()))).toEqual([]);
    expect(planted('V5', withRow('capture.letter.counted', row({ side: 'server', consent_gate: 'none_server_aggregate' })))).toEqual([]);
    const funnels = { ...FUNNELS, f_capture_asha_saved: ['capture:take_start', 'capture:planted_save'] };
    expect(planted('V5', withRow('capture:planted_save', row({ funnels: ['f_capture_asha_saved'] }), { funnels }))).toEqual([]);
  });

  it('fails on a missing, short, double or repeated decision, and on a missing stage, trigger, requirement, level or tier', () => {
    const cases: [Partial<RuleRow>, CheckId][] = [
      [{ decision: '' }, 'V5.decision'],
      [{ decision: 'too short, so we' }, 'V5.decision'],
      [{ decision: 'Whether families save letters at all. Then, so we decide what to fix first.' }, 'V5.decision'],
      [{ decision: REGISTRY['capture:letter_save'].decision }, 'V5.decision'],
      [{ stage: 'nope' as never }, 'V5.row'],
      [{ when: ' ' }, 'V5.row'],
      [{ reqs: [] }, 'V5.row'],
      [{ reqs: ['see the plan'] }, 'V5.row'],
      [{ level: 'L3' as never }, 'V5.row'],
      [{ tier: 'everyone' as never }, 'V5.row'],
    ];
    for (const [over, check] of cases) expect(checks('V5', withRow('capture:planted_save', row(over))), JSON.stringify(over)).toEqual([check]);
  });

  it('fails on a missing standard field, a bad standard value, and an area that is not the category', () => {
    const { owner: _o, ...noOwner } = row();
    void _o;
    expect(planted('V5', withRow('capture:planted_save', noOwner))).toEqual(['V5.standard_fields capture:planted_save']);
    const bad: Partial<RuleRow>[] = [
      { owner: 'asha' },
      { side: 'web' as never },
      { consent_gate: 'n/a' },
      { v: 0 },
      { supersedes: 'capture:planted_save' },
      { sampling: '150%' },
      { status: 'live' as never },
      { funnels: ['f_capture_letter_saved'] },
    ];
    for (const over of bad) expect(checks('V5', withRow('capture:planted_save', row(over))), JSON.stringify(over)).toEqual(['V5.standard_values']);
    expect(planted('V5', withRow('capture:planted_save', row({ area: 'book' })))).toEqual(['V5.area_is_category capture:planted_save']);
  });
});

describe('V6: property names and the three shapes', () => {
  it('passes on the shipped registry and global properties', () => {
    expect(beyondRemainder('V6')).toEqual([]);
  });

  it('accepts the three shapes, digit-led enum values, is_ and has_ bools, and twelve properties', () => {
    const twelve = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`count_${i}`, int(0, 9)]));
    expect(planted('V6', withProps({ ...twelve, is_ok: bool(), has_date: bool() }))).toEqual([]);
    expect(planted('V6', withProps({ words_bucket: oneOf('lt_25', '2_4') }))).toEqual([]);
  });

  it('fails on a bad name, a string type, loose bounds, a bad or repeated enum value, thirteen properties, a date suffix and a bool without is_', () => {
    const cases: [Record<string, PropSpec>, CheckId][] = [
      [{ Asha: int(0, 1) }, 'V6.prop_name'],
      [{ $lib: int(0, 1) }, 'V6.prop_name'],
      [{ [`k${'a'.repeat(30)}`]: int(0, 1) }, 'V6.prop_name'],
      [{ kind: { type: 'string', level: 'L2' } as never }, 'V6.prop_shape'],
      [{ count: { type: 'int', min: 0.5, max: 9, level: 'L2' } }, 'V6.prop_shape'],
      [{ count: int(5, 5) }, 'V6.prop_shape'],
      [{ kind: { type: 'enum', values: [], level: 'L2' } }, 'V6.prop_shape'],
      [{ kind: oneOf('Has Space') }, 'V6.prop_shape'],
      [{ kind: oneOf('a', 'a') }, 'V6.prop_shape'],
      [{ kind: oneOf('x'.repeat(41)) }, 'V6.prop_shape'],
      [{ count: { ...int(0, 1), level: 'L4' as never } }, 'V6.prop_shape'],
      [{ ends_timestamp_bucket: int(0, 1), started_timestamp: int(0, 1) }, 'V6.date_suffix'],
      [{ signed_in: bool() }, 'V6.bool_prefix'],
      [{ is_count: int(0, 3) }, 'V6.bool_prefix'],
    ];
    for (const [props, check] of cases) expect(checks('V6', withProps(props)), Object.keys(props).join()).toEqual([check]);
    const thirteen = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`count_${i}`, int(0, 9)]));
    expect(planted('V6', withProps(thirteen))).toEqual(['V6.prop_count capture:planted_save']);
    expect(planted('V6', { ...SHIPPED, globalProps: { ...GLOBAL_PROPS, sent_date: int(0, 1) } })).toEqual(['V6.date_suffix (global).sent_date']);
  });
});

describe('V7: no banned whole token in a property name', () => {
  it('passes on the shipped registry and global properties', () => {
    expect(beyondRemainder('V7')).toEqual([]);
  });

  it('matches whole tokens only, some only before id, and exempts has_date alone', () => {
    expect(planted('V7', withProps({ profile: bool(), child_count_bucket: int(0, 3), child_ordinal: int(0, 3), has_date: bool(), words_bucket: int(0, 3), route: bool() }))).toEqual([]);
    for (const bad of ['file_kind', 'child_name', 'asha_name', 'email', 'transcript_kind', 'dob', 'child_id', 'device_ids', 'media_count', 'birthday', 'query', 'letter_id', 'birth_date', 'due_week', 'has_birth_date', 'event_timestamp', 'phone_kind', 'url_kind']) {
      expect(checks('V7', withProps({ [bad]: bool() })), bad).toEqual(['V7.banned_token']);
    }
    expect(planted('V7', { ...SHIPPED, globalProps: { ...GLOBAL_PROPS, child_name: bool() } })).toEqual(['V7.banned_token (global).child_name']);
  });

  // Written out from 00-event-standard.md section 10 (V7), not imported from the module, so dropping a token from the
  // module's lists turns a case here red. The first test pins these lists to the standard's own text.
  const ANYWHERE = 'name, email, text, transcript, query, title, caption, note, dob, birth, birthday, due, date, timestamp, phone, address, token, path, file, url, media';
  const BEFORE_ID = 'letter, child, user, person, book, device, entry';

  it('writes out the same two lists as the standard', () => {
    const v7 = read('docs/analytics/instrumentation/00-event-standard.md').split('\n').find((l) => l.startsWith('| V7 |')) ?? '';
    expect(v7).toContain(`Banned anywhere: \`${ANYWHERE}\``);
    expect(v7).toContain(`Banned only when followed by \`id\` or \`ids\`: \`${BEFORE_ID}\``);
  });

  it('fails on each token banned anywhere, planted alone, as the whole name and as a middle token', () => {
    for (const t of ANYWHERE.split(', ')) {
      for (const p of [t, `asha_${t}_kind`]) expect(checks('V7', withProps({ [p]: bool() })), p).toEqual(['V7.banned_token']);
    }
  });

  it('fails on each token banned before id, planted alone before id and ids, and passes it before any other token', () => {
    for (const t of BEFORE_ID.split(', ')) {
      for (const p of [`${t}_id`, `${t}_ids`, `asha_${t}_id`]) expect(checks('V7', withProps({ [p]: bool() })), p).toEqual(['V7.banned_token']);
      expect(planted('V7', withProps({ [`${t}_kind`]: bool(), [`${t}_count_bucket`]: int(0, 3) })), t).toEqual([]);
    }
  });
});

describe('V8: registry, code and TRACKING_PLAN.md agree both ways', () => {
  it('passes on the shipped registry, EV, PROP and the generated plan tables', () => {
    expect(beyondRemainder('V8')).toEqual([]);
    expect(SHIPPED.planEventNames.length).toBe(Object.keys(REGISTRY).length);
  });

  it('exempts server, store and support rows from code, while they stay in the registry and docs', () => {
    for (const side of ['server', 'store', 'support'] as const) {
      const gate = side === 'server' ? 'none_server_aggregate' : 'n/a';
      expect(planted('V8', withRow('capture.letter.counted', row({ side, consent_gate: gate })))).toEqual([]);
    }
  });

  it('fails on an event missing from the plan, the registry or code, and on a server row in code', () => {
    const first = Object.keys(REGISTRY)[0]!;
    expect(planted('V8', { ...SHIPPED, planEventNames: SHIPPED.planEventNames.filter((n) => n !== first) })).toEqual([`V8.plan ${first}`]);
    expect(planted('V8', { ...SHIPPED, planEventNames: [...SHIPPED.planEventNames, 'capture:asha_ghost_save'] })).toEqual(['V8.plan capture:asha_ghost_save']);
    const { letterSaved: _l, ...noLetter } = EV;
    void _l;
    expect(planted('V8', { ...SHIPPED, ev: noLetter })).toEqual(['V8.code capture:letter_save']);
    expect(planted('V8', { ...SHIPPED, ev: { ...EV, ghost: 'capture:asha_ghost_save' } })).toEqual(['V8.code capture:asha_ghost_save']);
    const server = withRow('capture.letter.counted', row({ side: 'server', consent_gate: 'none_server_aggregate' }));
    expect(planted('V8', { ...server, ev: { ...server.ev, counted: 'capture.letter.counted' } })).toEqual(['V8.code capture.letter.counted']);
  });

  it('fails on a property with no PROP constant and a constant no row uses', () => {
    const { route: _r, ...noRoute } = PROP;
    void _r;
    expect(planted('V8', { ...SHIPPED, prop: noRoute })).toEqual(['V8.props route']);
    expect(planted('V8', { ...SHIPPED, prop: { ...PROP, ashaGhost: 'asha_ghost' } })).toEqual(['V8.props asha_ghost']);
  });
});

describe('V9: funnels', () => {
  const windows = Object.fromEntries(Object.keys(FUNNELS).map((id) => [id, 'd7']));

  it('passes on the shipped funnels, whose steps are registered or generated names', () => {
    expect(beyondRemainder('V9')).toEqual([]);
    expect(generatedNames(SHIPPED)).toContain('book:letter_detail_screen_view');
  });

  it('accepts a funnel with an area id, 2 to 8 registered or generated steps and a listed window', () => {
    const funnels = { f_capture_asha_saved: ['capture:take_start', 'capture:home_screen_view', 'capture:letter_save'] };
    expect(RULES.V9({ ...SHIPPED, funnels, funnelWindows: { f_capture_asha_saved: 'session' } })).toEqual([]);
  });

  it('fails on an unregistered, pattern or deprecated step, a bad or long id, a stage for an area, too few or many steps, and another window', () => {
    const run = (funnels: Record<string, readonly string[]>, extra: Partial<RegistryInput> = {}) =>
      RULES.V9({ ...SHIPPED, funnels, funnelWindows: { ...windows, ...Object.fromEntries(Object.keys(funnels).map((id) => [id, 'd7'])) }, ...extra }).map((f) => `${f.check} ${f.subject}`);
    expect(run({ f_capture_asha: ['capture:take_start', 'capture:asha_ghost_save'] })).toEqual(['V9.steps f_capture_asha']);
    expect(run({ f_capture_asha: ['capture:take_start', 'screen_view'] })).toEqual(['V9.steps f_capture_asha']);
    expect(run({ BadId: ['capture:take_start', 'capture:letter_save'] })).toEqual(['V9.id BadId']);
    expect(run({ [`f_capture_${'a'.repeat(31)}`]: ['capture:take_start', 'capture:letter_save'] })).toEqual([`V9.id f_capture_${'a'.repeat(31)}`]);
    expect(run({ f_garden_asha: ['capture:take_start', 'capture:letter_save'] })).toEqual(['V9.area f_garden_asha']);
    expect(run({ f_capture_asha: ['capture:letter_save'] })).toEqual(['V9.steps f_capture_asha']);
    expect(run({ f_capture_asha: Array.from({ length: 9 }, () => 'capture:letter_save') })).toEqual(['V9.steps f_capture_asha']);
    const deprecated = { ...SHIPPED.registry, 'capture:take_cancel': { ...REGISTRY['capture:take_cancel'], status: 'deprecated' as const } };
    expect(run({ f_capture_asha: ['capture:take_start', 'capture:take_cancel'] }, { registry: deprecated })).toEqual(['V9.steps f_capture_asha']);
    expect(RULES.V9({ ...SHIPPED, funnels: { f_capture_asha: ['capture:take_start', 'capture:letter_save'] }, funnelWindows: { f_capture_asha: 'd14' } }).map((f) => f.check)).toEqual(['V9.window']);
  });
});

describe('V10: a deprecated row is not emitted, and a sent name never goes missing', () => {
  const deprecated = (): RegistryInput => ({ ...SHIPPED, registry: { ...SHIPPED.registry, 'capture:take_cancel': { ...REGISTRY['capture:take_cancel'], status: 'deprecated' } } });

  it('passes on the shipped registry and sources (no build has sent a name, CR-186)', () => {
    expect(beyondRemainder('V10')).toEqual([]);
  });

  it('accepts a deprecated row with no constant and no call site, kept for a name a build sent', () => {
    const { captureDiscarded: _c, ...ev } = EV;
    void _c;
    expect(RULES.V10({ ...deprecated(), ev, sources: {}, shippedNames: ['capture:take_cancel'] })).toEqual([]);
  });

  it('fails on a deprecated row with a constant or a literal call site, and on a sent name removed without a row', () => {
    expect(RULES.V10({ ...deprecated(), sources: {} }).map((f) => `${f.check} ${f.subject}`)).toEqual(['V10.deprecated_emitted capture:take_cancel']);
    const { captureDiscarded: _c, ...ev } = EV;
    void _c;
    const callSite = { 'apps/mobile/src/asha.tsx': "track('capture:take_cancel', { mode: 'spoken' });" };
    expect(RULES.V10({ ...deprecated(), ev, sources: callSite }).map((f) => `${f.check} ${f.subject}`)).toEqual(['V10.deprecated_emitted apps/mobile/src/asha.tsx']);
    for (const site of [
      "track(ok ? 'capture:take_cancel' : 'capture:letter_save', {});",
      "a.track(ok ? 'capture:letter_save' : 'capture:take_cancel', {});",
      "a?.track(ok ? 'capture:letter_save' : more ? 'capture:take_start' : 'capture:take_cancel', {});",
      "a.track!('capture:take_cancel', {});",
      "a['track']('capture:take_cancel', {});",
    ]) {
      expect(RULES.V10({ ...deprecated(), ev, sources: { 'apps/mobile/src/asha.tsx': site } }).map((f) => `${f.check} ${f.subject}`), site).toEqual(['V10.deprecated_emitted apps/mobile/src/asha.tsx']);
    }
    expect(planted('V10', { ...SHIPPED, shippedNames: ['letter_saved'] })).toEqual(['V10.shipped_name_missing letter_saved']);
  });
});

describe('V16: cardinality', () => {
  const many = (n: number) => oneOf(...Array.from({ length: n }, (_, i) => `v${i}`));

  it('passes on the shipped registry and id registry', () => {
    expect(beyondRemainder('V16')).toEqual([]);
  });

  it('lets a plain enum hold 64 values and an id-ref enum or id kind 300', () => {
    expect(planted('V16', withProps({ kind: many(64), route: many(300) }))).toEqual([]);
    const ids = Array.from({ length: 300 }, (_, i) => ({ kind: 'element', id: `asha_card_${i}`, area: 'book', ia: 'B-S01' }));
    expect(planted('V16', { ...SHIPPED, ids: [...ID_ROWS, ...ids] })).toEqual([]);
  });

  it('fails at 65 plain values, 301 id-ref values and 301 ids of one kind', () => {
    expect(planted('V16', withProps({ kind: many(65) }))).toEqual(['V16.enum_cap capture:planted_save.kind']);
    expect(planted('V16', withProps({ route: many(301) }))).toEqual(['V16.enum_cap capture:planted_save.route']);
    const ids = Array.from({ length: 301 }, (_, i) => ({ kind: 'element', id: `asha_card_${i}`, area: 'book', ia: 'B-S01' }));
    expect(planted('V16', { ...SHIPPED, ids: [...ID_ROWS, ...ids] })).toEqual(['V16.id_kind_cap element']);
  });
});
