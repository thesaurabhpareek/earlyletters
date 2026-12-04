/**
 * The static validator rules V1 to V10 and V16 (docs/analytics/instrumentation/00-event-standard.md section 10, with the
 * colon-grammar changes of posthog-standard.md section 2.10), as pure functions over an explicit input. ER-A07 (BL-1242),
 * P6 of the adapter split (BL-2149).
 *
 * Why the input is explicit: each rule must fail on a planted bad registry in a test and pass on the shipped one, so no
 * rule reads a module of its own. This file imports only `schema` and `registry` (types); the closed lists it checks
 * against (the nine areas of `ids.ts`, the verb list and pattern rows of `wire-names.ts`, the id registry, the tracking
 * plan, the roster, the source files) are handed in by the caller. V11 to V13 run on every payload in `validate.ts`;
 * V14 and V15 are tests. Nothing here sends, queues or turns anything on: it only reads data and returns findings.
 *
 * Every finding carries a `check` id (`V5.standard_fields`), finer than the rule, so a check the shipped data does not
 * meet yet can be named, pinned and shrunk on its own (test/registry.test.ts keeps that list) without loosening the rule.
 */
import type { PropSpec } from './schema';
import type { RegistryRow, Stage } from './registry';

export type RuleId = 'V1' | 'V2' | 'V3' | 'V4' | 'V5' | 'V6' | 'V7' | 'V8' | 'V9' | 'V10' | 'V16';

export type CheckId =
  | 'V1.grammar' | 'V1.generated'
  | 'V2.verb' | 'V2.pairing'
  | 'V3.call_site' | 'V3.side' | 'V3.bind' | 'V3.indirect_call' | 'V3.alias' | 'V3.pattern_key'
  | 'V4.id_registered' | 'V4.id_shape' | 'V4.id_ends_in_verb' | 'V4.screen_suffix'
  | 'V5.row' | 'V5.decision' | 'V5.standard_fields' | 'V5.standard_values' | 'V5.area_is_category'
  | 'V6.prop_name' | 'V6.prop_shape' | 'V6.prop_count' | 'V6.date_suffix' | 'V6.bool_prefix'
  | 'V7.banned_token'
  | 'V8.plan' | 'V8.code' | 'V8.props'
  | 'V9.id' | 'V9.area' | 'V9.steps' | 'V9.window'
  | 'V10.deprecated_emitted' | 'V10.shipped_name_missing'
  | 'V16.id_kind_cap' | 'V16.enum_cap';

export interface RuleFailure {
  readonly rule: RuleId;
  readonly check: CheckId;
  /** The event, property, id, funnel or file the finding is about. A name from the registry, never a value from a payload. */
  readonly subject: string;
  readonly detail: string;
}

/** posthog-standard.md 6.1: where an event happens. Only `phone` rows have a wire name and are sent. */
export type Side = 'phone' | 'server' | 'store' | 'support';
export type RowStatus = 'proposed' | 'approved' | 'built' | 'deprecated';
export type ConsentGate = 'analytics_consent' | 'none_server_aggregate' | 'n/a';

/**
 * The standard row fields (posthog-standard.md 6.1) that `RegistryRow` does not carry yet (BL-1242 remainder). Optional
 * here so a planted row can carry them and the rules can check their values today; V5 `standard_fields` asks for all of
 * them, and the renames `when` to `trigger`, `reqs` to `source`, `level` to `class` are not made.
 */
export interface StandardRowFields {
  readonly owner?: string;
  readonly side?: Side;
  readonly consent_gate?: ConsentGate;
  readonly v?: number;
  readonly supersedes?: string;
  readonly funnels?: readonly string[];
  readonly sampling?: string;
  readonly status?: RowStatus;
}
export const STANDARD_ROW_FIELDS = ['owner', 'side', 'consent_gate', 'v', 'supersedes', 'funnels', 'sampling', 'status'] as const;

export type RuleRow = RegistryRow & StandardRowFields;

/** A key that stands for a family of names generated per registered id (`wire-names.ts`, status `pattern`). */
export interface PatternKey {
  readonly suffix: string;
  readonly idKind: string;
}

/** One row of the id registry (`ids.ts` `IdRow`, read structurally). */
export interface IdEntry {
  readonly kind: string;
  readonly id: string;
  readonly area: string;
  readonly ia: string;
  /** Screens only: the `ROUTE` value `screen_view` sends today. */
  readonly routeValue?: string;
}

/** What the rules read. The test builds one from the shipped modules and plants bad ones. */
export interface RegistryInput {
  readonly registry: Readonly<Record<string, RuleRow>>;
  /** Constant name to event name (`EV`): the names the code may emit. */
  readonly ev: Readonly<Record<string, string>>;
  /** Constant name to property name (`PROP`). */
  readonly prop: Readonly<Record<string, string>>;
  /** Properties the client adds to every event (`catalog.ts` `GLOBAL_PROPS`). */
  readonly globalProps: Readonly<Record<string, PropSpec>>;
  readonly funnels: Readonly<Record<string, readonly string[]>>;
  /** Funnel id to window. `FUNNELS` carries none yet. */
  readonly funnelWindows: Readonly<Record<string, string>>;
  /** The nine categories (`ids.ts` `AREAS`) and the closed verb list (`wire-names.ts` `WIRE_VERBS`). */
  readonly areas: readonly string[];
  readonly verbs: readonly string[];
  /** Registry keys that stand for generated names. This replaces the old hand-kept `grandfathered` list. */
  readonly patterns: Readonly<Record<string, PatternKey>>;
  readonly ids: readonly IdEntry[];
  /**
   * The id kind an id-ref enum's values must be registered under, keyed by property name (`route`) or, where a plain enum
   * shares the name on another event, by `event.property` (`surface_impressed.surface`). The longer key wins.
   */
  readonly idRefProps: Readonly<Record<string, string>>;
  /**
   * Typed names that are held, not sendable (`catalog.ts` `HELD_EVENTS`). A literal of one at a call site is allowed by
   * V3 (it is typed and dropped at run time as `unknown_event`); this replaces the old `heldNames` option.
   */
  readonly heldNames: readonly string[];
  /** Source files to scan for V3 and V10: repo path to text. */
  readonly sources: Readonly<Record<string, string>>;
  /** Per file, the parameter names a typed wrapper passes through to `track(` (its type is the catalogue's keys). */
  readonly wrappers: Readonly<Record<string, readonly string[]>>;
  /**
   * Per file, the receivers whose own `.track(` method is not analytics (`finalizing` in recorder.ts). Every other
   * `<expr>.track(` and `<expr>?.track(` is read, so a receiver is skipped only where it is named here.
   */
  readonly otherReceivers: Readonly<Record<string, readonly string[]>>;
  /** Event names the sendable tables of docs/analytics/TRACKING_PLAN.md list. */
  readonly planEventNames: readonly string[];
  /** Roles a row's `owner` may name (`agents/roster.json` handles). */
  readonly roster: readonly string[];
  /** Names a released build with analytics on has sent. Empty while analytics are off in every profile (CR-186). */
  readonly shippedNames: readonly string[];
}

export const MAX_NAME_LENGTH = 60;
export const MAX_PROP_NAME_LENGTH = 30;
export const MAX_ENUM_VALUE_LENGTH = 40;
export const MAX_PROPS_PER_EVENT = 12;
export const MAX_FUNNEL_ID_LENGTH = 40;
/** V16: per id kind, and for an id-ref enum. */
export const MAX_ID_REGISTRY = 300;
/** V16: any other enum (a literal value list). */
export const MAX_PLAIN_ENUM = 64;
/** An id becomes an enum value; the allowlist drops a token-like run of 32 or more characters (pii.ts), so 31. */
export const MAX_ID_LENGTH = 31;
export const FUNNEL_WINDOWS = ['session', 'd1', 'd7', 'd30'] as const;
/** The suffix each pattern generates, by id kind (posthog-standard.md 2.10 V2). */
export const PATTERN_PAIRING: Readonly<Record<string, string>> = { screen_view: 'screen', click: 'control', view: 'element', measure: 'metric' };

const STAGES: readonly Stage[] = ['basics', 'activation', 'capture', 'keep', 'return', 'plus'];
const TIERS: readonly string[] = ['basics', 'consented'];
const SIDES: readonly Side[] = ['phone', 'server', 'store', 'support'];
const STATUSES: readonly RowStatus[] = ['proposed', 'approved', 'built', 'deprecated'];
const GATE_OF_SIDE: Readonly<Record<Side, ConsentGate>> = { phone: 'analytics_consent', server: 'none_server_aggregate', store: 'n/a', support: 'n/a' };
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
/** Enum values may start with a digit (`2_4`), as in validate.ts. */
const ENUM_SHAPE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const REQ_ID = /^[A-Z][A-Z0-9]*(?:-[A-Za-z0-9.]+)+$/;
const SAMPLING = /^(?:always|first_to_sample|[1-9][0-9]?%)$/;
/** V7 (00-event-standard.md section 10 plus posthog-standard.md 2.10): banned anywhere as a whole token. */
export const BANNED_TOKENS: readonly string[] = [
  'name', 'email', 'text', 'transcript', 'query', 'title', 'caption', 'note', 'dob', 'birth', 'birthday', 'due', 'date',
  'timestamp', 'phone', 'address', 'token', 'path', 'file', 'url', 'media',
];
/** V7: banned only when the next token is `id` or `ids`. */
export const BANNED_BEFORE_ID: readonly string[] = ['letter', 'child', 'user', 'person', 'book', 'device', 'entry'];
/** V7: the one exemption, by exact name. A bool that says a date exists, never its value. */
export const BANNED_TOKEN_EXEMPT: readonly string[] = ['has_date'];

const fail = (rule: RuleId, check: CheckId, subject: string, detail: string): RuleFailure => ({ rule, check, subject, detail });
const sideOf = (r: RuleRow): Side => r.side ?? 'phone';
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const lastToken = (s: string) => s.slice(s.lastIndexOf('_') + 1);
const isPattern = (input: RegistryInput, name: string) => own(input.patterns, name);
const idKindOf = (input: RegistryInput, event: string, prop: string): string | undefined => input.idRefProps[`${event}.${prop}`] ?? input.idRefProps[prop];

/** The wire-name grammar of posthog-standard.md 2.2, built from the closed lists handed in. */
export function wireNameRe(areas: readonly string[], verbs: readonly string[]): RegExp {
  return new RegExp(`^(?:${areas.join('|')})(?:_v[2-9])?:[a-z][a-z0-9]*(?:_[a-z0-9]+)*_(?:${verbs.join('|')})$`);
}

/** Every name a pattern key generates: `<area>:<id>_<suffix>` per registered id of its kind (as `wire-names.ts` expands it). */
export function generatedNames(input: Pick<RegistryInput, 'patterns' | 'ids'>): string[] {
  return Object.values(input.patterns).flatMap((p) => input.ids.filter((r) => r.kind === p.idKind).map((r) => `${r.area}:${r.id}_${p.suffix}`));
}

/** Phone rows that the code may emit: not a pattern key, not deprecated. */
function emittable(input: RegistryInput): string[] {
  return Object.entries(input.registry).filter(([, r]) => sideOf(r) === 'phone' && r.status !== 'deprecated').map(([n]) => n);
}

/** V1: every phone name matches the colon grammar, 60 characters or fewer; a bare key must be a pattern key. */
export function ruleV1(input: RegistryInput): RuleFailure[] {
  const re = wireNameRe(input.areas, input.verbs);
  const ok = (n: string) => re.test(n) && n.length <= MAX_NAME_LENGTH && !n.startsWith('$');
  const out: RuleFailure[] = [];
  for (const [n, r] of Object.entries(input.registry)) {
    if (sideOf(r) !== 'phone' || isPattern(input, n)) continue; // a non-phone row keeps its dotted name (6.1 side)
    if (!ok(n)) out.push(fail('V1', 'V1.grammar', n, `not <area>:<object>_<verb> with a listed area and verb, at most ${MAX_NAME_LENGTH} characters, no $`));
  }
  for (const n of generatedNames(input)) if (!ok(n)) out.push(fail('V1', 'V1.generated', n, 'a generated name breaks the grammar (check the id and its area)'));
  return out;
}

/** V2: the last token is a listed verb; `click`, `measure` and `screen_view` belong to generated basics names only. */
export function ruleV2(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  for (const [n, r] of Object.entries(input.registry)) {
    if (sideOf(r) !== 'phone' || isPattern(input, n)) continue;
    const verb = lastToken(n);
    if (!input.verbs.includes(verb)) out.push(fail('V2', 'V2.verb', n, `last token "${verb}" is not on the verb list`));
    if (/_(?:click|measure|screen_view)$/.test(n)) out.push(fail('V2', 'V2.pairing', n, 'a domain event may not end in click, measure or screen_view: those are generated per registered id'));
  }
  for (const [key, p] of Object.entries(input.patterns)) {
    if (PATTERN_PAIRING[p.suffix] !== p.idKind) out.push(fail('V2', 'V2.pairing', key, `suffix "${p.suffix}" does not pair with id kind "${p.idKind}"`));
  }
  return out;
}

/** A form that hands `track` on as a callable the scan cannot follow. Only the typed wrapper module may hold one. */
export type TrackEscape = { readonly check: 'V3.bind' | 'V3.indirect_call' | 'V3.alias'; readonly form: string };

/** What the scan reads in one file: the first argument of every `track(` call, and every form that hands `track` on. */
export interface TrackScan {
  readonly args: string[];
  readonly escapes: TrackEscape[];
}

/** Whitespace as `\s` reads it (Unicode spaces, U+FEFF, line separators too), so `track\u00a0(` is a call as before. */
const isWs = (c: string | undefined) => c !== undefined && /\s/.test(c);
const isIdChar = (c: string | undefined) => c !== undefined && /[\w$]/.test(c);
/** The longest type argument list read after `track` (`track<T>(`); a bound keeps the scan linear. */
const MAX_TYPE_ARGS = 200;
/** How far back a destructuring pattern is read to find its `{` (`const { a, track: t } =`). */
const MAX_PATTERN = 400;

/** A line ends at LF, CR, U+2028 or U+2029 (as in JavaScript). */
const isEol = (c: string | undefined) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
/** Words after which a `/` starts a regex literal, not a division (`return /x/.test(s)`). */
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
/** The longest word in REGEX_AFTER_WORD, so the word before a `/` is read in bounded time. */
const MAX_REGEX_WORD = 10;

/**
 * The first comment pass (as at 4e558d72, BL-2354): block comments removed, then line comments that start a line. It
 * does not read strings, templates or regex literals, so `//` or `/*` inside one is read as a comment, and a comment
 * that does not start its line (`x(); // c`) is read as code. Linear (no backtracking pattern). `origin[k]` is the
 * offset in `text` of character `k` of `code`, so a call read here and a call read in the blanked text can be matched.
 */
function stripComments(text: string): { code: string; origin: Int32Array } {
  const parts: string[] = [];
  const starts: number[] = [];
  let from = 0;
  for (let open = text.indexOf('/*'); open >= 0; open = text.indexOf('/*', from)) {
    const close = text.indexOf('*/', open + 2);
    if (close < 0) break;
    parts.push(text.slice(from, open));
    starts.push(from);
    from = close + 2;
  }
  parts.push(text.slice(from));
  starts.push(from);
  const joined = parts.join('');
  const at = new Int32Array(joined.length);
  for (let p = 0, k = 0; p < parts.length; p++) for (let j = 0; j < parts[p]!.length; j++) at[k++] = starts[p]! + j;
  // `joined.replace(/^[ \t]*\/\/.*$/gm, '')`, keeping the offset of each character it keeps
  const keep: string[] = [];
  const origin = new Int32Array(joined.length);
  let size = 0;
  let prev = 0;
  const copy = (a: number, b: number) => { keep.push(joined.slice(a, b)); for (let k = a; k < b; k++) origin[size++] = at[k]!; };
  for (const m of joined.matchAll(/^[ \t]*\/\/.*$/gm)) {
    copy(prev, m.index);
    prev = m.index + m[0].length;
  }
  copy(prev, joined.length);
  return { code: keep.join(''), origin: origin.subarray(0, size) };
}

/**
 * The second comment pass (BL-2373): comments blanked by a single linear pass that tracks state: code, a single or
 * double quoted string, a template literal with nested `${}`, a line comment, a block comment and a regex literal. Every
 * character of a comment becomes a space, except line ends, which stay, so offsets and line numbers do not move.
 * Strings, templates and regex literals are kept as they are (the scan reads literal arguments), and `//` or `/*` inside
 * one is not a comment.
 *
 * A `/` in code starts a regex literal when the last character of code before it is not a word character, `)`, `]` or
 * `}`, or when the word before it is one of REGEX_AFTER_WORD (and not a member name such as `x.in`); otherwise it is a
 * division. A quoted string ends at LF or CR (a backslash before LF, CR or CRLF continues it), and a regex literal at
 * any line end. This pass can misread code: a quote, a backtick or `</` in JSX text (`Don't`, ``the ` key``,
 * `</Text>`), a division read as a regex (`i++ / 2`, `of / 2`, `1. / 2`), or a regex read as a division (after `)`, `]` or `}`, as in `if (ok) /[//]/.test(s)`).
 * A misread opens a string, a template or a regex literal where there is none, or misses one, and the state can stay
 * out of step past the line (a template does not end at a line end). A later real `//` or `/*` is then read as code,
 * or real code is read as a comment and blanked. `scanTrackCalls` therefore reads both passes and keeps every read.
 */
export function blankComments(text: string): string {
  const out = text.split('');
  const n = text.length;
  /** Brace depth in code, and the depth at which each open template `${` returns to its template. */
  let depth = 0;
  const templates: number[] = [];
  /** Index of the last character of code that is not whitespace or comment, or -1. */
  let last = -1;
  const blank = (from: number, to: number) => { for (let k = from; k < to; k++) if (!isEol(text[k])) out[k] = ' '; };
  const regexMayStart = (): boolean => {
    if (last < 0) return true;
    const c = text[last]!;
    if (c === ')' || c === ']' || c === '}') return false;
    if (!isIdChar(c)) return true;
    let j = last;
    while (j >= 0 && last - j <= MAX_REGEX_WORD && isIdChar(text[j])) j--;
    if (last - j > MAX_REGEX_WORD) return false;
    return REGEX_AFTER_WORD.has(text.slice(j + 1, last + 1)) && text[j] !== '.';
  };
  let i = 0;
  let unclosed = false;
  /** Reads a template literal from just after its opening backtick (or a closing `}` of `${`) to its end or a `${`. */
  const template = () => {
    while (i < n) {
      const c = text[i]!;
      if (c === '\\') i += 2;
      else if (c === '`') { last = i++; return; }
      else if (c === '$' && text[i + 1] === '{') { templates.push(depth); depth++; last = i + 1; i += 2; return; }
      else i++;
    }
  };
  while (i < n) {
    const c = text[i]!;
    if (c === '/' && text[i + 1] === '/') {
      const from = i;
      while (i < n && !isEol(text[i])) i++;
      blank(from, i);
    } else if (c === '/' && text[i + 1] === '*') {
      // An unclosed block comment is a syntax error: it hides nothing, and the search for a close is not repeated.
      const close = unclosed ? -1 : text.indexOf('*/', i + 2);
      if (close < 0) {
        unclosed = true;
        last = i + 1;
        i += 2;
        continue;
      }
      blank(i, close + 2);
      i = close + 2;
    } else if (c === "'" || c === '"') {
      i++;
      // A line continuation (`\` and LF, CR or CRLF) stays in the string; U+2028 and U+2029 are string text (ES2019).
      while (i < n && text[i] !== c && text[i] !== '\n' && text[i] !== '\r') i += text[i] !== '\\' ? 1 : text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
      if (text[i] === c) last = i++;
      else last = i - 1;
    } else if (c === '`') {
      i++;
      template();
    } else if (c === '/' && regexMayStart()) {
      let cls = false;
      for (i++; i < n && !isEol(text[i]); i++) {
        const r = text[i];
        if (r === '\\') {
          if (isEol(text[i + 1])) break;
          i++;
        } else if (r === '[') cls = true;
        else if (r === ']') cls = false;
        else if (r === '/' && !cls) break;
      }
      if (text[i] === '/') last = i++;
      else last = i - 1;
    } else {
      if (c === '{') depth++;
      else if (c === '}') {
        if (templates.length && templates[templates.length - 1] === depth - 1) {
          depth--;
          templates.pop();
          i++;
          template();
          continue;
        }
        depth--;
      }
      if (!isWs(c)) last = i;
      i++;
    }
  }
  return out.join('');
}

/** One read of the scan: the offset of `track` in the file, and the argument read there or the escape found there. */
type TrackRead = { readonly at: number; readonly arg?: string; readonly escape?: TrackEscape };

/**
 * Reads every `track` in a file by hand rather than by one pattern, so a long run of spaces or tabs costs linear time.
 * The first argument is read from a bare `track(`, a member call `<expr>.track(`, `<expr>?.track(`,
 * `<expr>!.track(` and a bracket call `<expr>['track'](`, whatever the receiver (`analytics`, `a`, `this.analytics`,
 * `get().track(`), each also as `track!(`, an optional call `track?.(`, a spread `...track(` and with type arguments
 * `track<'x'>(`. A type
 * parameter list (`<E extends ...>`) and `function track` are declarations, not calls. `track.bind(`, `track.call(`,
 * `track.apply(` (each also after `?.`), `import { track as x }`, a cast `track as F` and `const { track: x } =` hand the callable on; they are returned as escapes.
 * The one way out is a receiver named in `otherReceivers` (an object whose own `track` method is not analytics, such as
 * `finalizing` in recorder.ts), so nothing is skipped by default.
 *
 * The file is read twice: once with the first comment pass (`stripComments`) and once with the second
 * (`blankComments`), and every read of either is kept (BL-2373). Each pass misreads some code, as its own comment says.
 * A read that only one pass makes is kept, and a call the two passes read differently gives both arguments, so V3 and
 * V10 check each one and either can fail it. An extra read can only add a failure, never remove one, so the union
 * fails closed: it misses a call only when both passes miss it, and reads at least every call the first pass read.
 *
 * What it still cannot see: a plain alias (`const t = a.track`), a destructured parameter (`({ track: t }) =>`), a
 * call through a comma (`(0, a.track)(`), a nested destructuring rename (`const { a: { track: t } } = x`), a template
 * literal bracket call (`` a[`track`]( ``), `track['call'](`, `track` passed on as a value (`run(track)`), a call whose
 * type arguments hold `extends` (a conditional type), a type argument list over 200 characters, a name argument holding
 * a comma or a closing parenthesis before the name ends, a name built outside the call, a type argument list or a
 * destructuring pattern that a line comment not at the start of its line pushes past its bound (200 and 400
 * characters), `/*` in JSX text, and a call that both passes miss at once: after a `/*` in a string or a regex literal
 * (the first pass reads a comment up to the next close) on a line where the second pass also misreads, such as after an
 * apostrophe in JSX text (`<Text>Don't</Text>{f('/*'), track(x)}` with a block comment close later); and a trailing
 * line comment in any of the four shapes of BL-2373, a destructuring pattern, or after `.bind`, `.call` or `.apply`,
 * wherever the second pass is out of step with the code before it: any misread of earlier text as a string, template,
 * regex or comment (an apostrophe, `</` or `//` in JSX text, a division read as a regex such as `i++ / 2`, or a regex
 * after `)`, `]` or `}` read as a division, whose `//` opens a comment), on that line, or on any later line while a
 * template or block comment that a misread opened stays open (a backtick in JSX text, a backtick or `/*` in a regex
 * read as a division, or a real template's opening backtick that a misread string, regex or comment swallowed). The
 * first pass never strips a trailing comment, and the second either blanks the call or keeps
 * the comment as code, so `<Text>Don't</Text>{track // c` then a new line and `(x)}` is missed, and in shape 3 the
 * comment's text can be read as the argument. A cast
 * `track as F` is reported as `V3.alias`; it fails closed. A method signature with type parameters but no `extends`
 * (`track<T>(name: T)`) reads as a call. It is the standard's backstop; the typed `track`
 * and the runtime checks V11 to V13 stand in front of it.
 */
export function scanTrackCalls(text: string, otherReceivers: readonly string[] = []): TrackScan {
  const first = stripComments(text);
  const reads = [...readTrack(first.code, otherReceivers, first.origin), ...readTrack(blankComments(text), otherReceivers)];
  // In file order (a stable sort keeps the first pass's read first). A read both passes make alike at one offset is
  // kept once; reads are compared with `===`, not hashed, so a long argument is not copied once per call. The compare
  // reads each argument whole, so a long run of nested calls (`track(track(track(`) costs time that grows with the
  // square of its length; `ruleV3` and `ruleV10` already did on that input before BL-2373.
  reads.sort((a, b) => a.at - b.at);
  const kept: TrackRead[] = [];
  let group = 0;
  for (const r of reads) {
    if (kept.length && kept[kept.length - 1]!.at !== r.at) group = kept.length;
    let same = false;
    for (let k = group; k < kept.length && !same; k++) {
      const o = kept[k]!;
      same = r.escape ? o.escape?.check === r.escape.check && o.escape.form === r.escape.form : !o.escape && o.arg === r.arg;
    }
    if (!same) kept.push(r);
  }
  return { args: kept.filter((r) => !r.escape).map((r) => r.arg!), escapes: kept.filter((r) => r.escape).map((r) => r.escape!) };
}

/** The reads of one comment pass's text; `origin` maps an offset in `code` to the file's offset (none: the same). */
function readTrack(code: string, otherReceivers: readonly string[], origin?: Int32Array): TrackRead[] {
  const reads: TrackRead[] = [];
  const offset = (i: number) => (origin ? origin[i]! : i);
  const back = (i: number) => { while (i >= 0 && isWs(code[i])) i--; return i; };
  const fwd = (i: number) => { while (i < code.length && isWs(code[i])) i++; return i; };
  const wordBefore = (i: number) => { let j = i; while (j >= 0 && isIdChar(code[j])) j--; return code.slice(j + 1, i + 1); };
  let argEnd = -1;
  for (let at = code.indexOf('track'); at >= 0; at = code.indexOf('track', at + 5)) {
    let end = at + 5;
    if (isIdChar(code[end])) continue;
    let receiver: string | undefined;
    let member = false;
    const q = code[at - 1];
    if ((q === "'" || q === '"') && code[end] === q) {
      // `<expr>['track']`, `<expr>?.['track']`
      const open = back(at - 2);
      end = fwd(end + 1);
      if (code[open] !== '[' || code[end] !== ']') continue;
      end += 1;
      member = true;
      let r = open - 1;
      if (code[r] === '.' && code[r - 1] === '?') r -= 2;
      receiver = memberReceiver(r);
    } else if (isIdChar(q)) continue;
    else {
      const dot = back(at - 1);
      if (code[dot] === '.') {
        if (code[dot - 1] !== '.') {
          member = true;
          receiver = memberReceiver(code[dot - 1] === '?' ? dot - 2 : dot - 1);
            } // else a spread, `...track(`: read as a bare call
      } else if (wordBefore(dot) === 'function' && !/[\n\r\u2028\u2029]/.test(code.slice(dot + 1, at))) continue; // `function track`, on one line
    }
    if (receiver && otherReceivers.includes(receiver)) continue;
    let p = fwd(end);
    if (/^as\s/.test(code.slice(p, p + 3))) {
      reads.push({ at: offset(at), escape: { check: 'V3.alias', form: 'a rename or cast with as' } });
      continue;
    }
    const before = code[back(at - 1)];
    if (!member && code[p] === ':' && (before === '{' || before === ',') && destructured(at)) {
      reads.push({ at: offset(at), escape: { check: 'V3.alias', form: 'a rename by destructuring' } });
      continue;
    }
    if (code[p] === '!' && code[p + 1] !== '=') p = fwd(p + 1);
    const dotLen = code[p] === '.' ? 1 : code[p] === '?' && code[p + 1] === '.' ? 2 : 0;
    if (dotLen) {
      // `track.bind(`, `track?.call(`, `track.apply?.(`; any other member of `track` is not a call of it
      const v = fwd(p + dotLen);
      const verb = /^(bind|call|apply)\b/.exec(code.slice(v, v + 6));
      if (verb) {
        let c = fwd(v + verb[1]!.length);
        if (code[c] === '?' && code[c + 1] === '.') c = fwd(c + 2);
        if (code[c] === '(') reads.push({ at: offset(at), escape: { check: verb[1] === 'bind' ? 'V3.bind' : 'V3.indirect_call', form: `track.${verb[1]}(` } });
        continue;
      }
      if (dotLen === 1) continue;
    }
    if (code[p] === '?' && code[p + 1] === '.') p = fwd(p + 2);
    if (code[p] === '<') {
      const close = typeArgsEnd(p);
      if (close < 0 || /\bextends\b/.test(code.slice(p, close))) continue;
      p = fwd(close + 1);
    }
    if (code[p] !== '(') continue;
    p = fwd(p + 1);
    // Calls nested inside one argument share its end, so the end found last is reused: each character is read once.
    if (argEnd < p) for (argEnd = p; argEnd < code.length && code[argEnd] !== ',' && code[argEnd] !== ')'; argEnd++);
    reads.push({ at: offset(at), arg: code.slice(p, argEnd).trim() });
  }
  return reads;

  /**
   * The name a member access is made on (`a`, `analytics`), or '' when none can be read (a call or index result, or
   * text the scan cannot parse): an unread receiver is read as a call.
   */
  function memberReceiver(i: number): string {
    let r = back(i);
    if (code[r] === '!') r = back(r - 1);
    if (code[r] === ')' || code[r] === ']') return '';
    const name = wordBefore(r);
    return name;
  }
  /** The index of the `>` closing a type argument list that opens at `open` (an arrow's `=>` is not one), or -1. */
  function typeArgsEnd(open: number): number {
    let depth = 0;
    for (let i = open; i < code.length && i < open + MAX_TYPE_ARGS; i++) {
      if (code[i] === '<') depth++;
      else if (code[i] === '>' && code[i - 1] !== '=' && --depth === 0) return i;
    }
    return -1;
  }
  /** True when `track` at `at` is a key in a `const`, `let` or `var` destructuring pattern. */
  function destructured(at: number): boolean {
    let depth = 0;
    for (let i = back(at - 1); i >= 0 && i > at - MAX_PATTERN; i--) {
      if (code[i] === '}') depth++;
      else if (code[i] === '{' && depth-- === 0) return ['const', 'let', 'var'].includes(wordBefore(back(i - 1)));
    }
    return false;
  }
}

/** The first argument of every `track(` call the scan reads (see `scanTrackCalls`). */
export function trackCallArgs(text: string, otherReceivers: readonly string[] = []): string[] {
  return scanTrackCalls(text, otherReceivers).args;
}

const LITERAL = /^(['"])([^'"`\\]*)\1$/;

/** `cond ? a : b` split into its two branches, reading `?` and `:` outside quotes only; null when it is not one. */
function ternaryBranches(arg: string): [string, string] | null {
  let quote = '';
  let q = -1;
  for (let i = 0; i < arg.length; i++) {
    const c = arg[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '?' && q < 0 && arg[i + 1] !== '?' && arg[i + 1] !== '.') q = i;
    else if (c === ':' && q >= 0) return [arg.slice(q + 1, i).trim(), arg.slice(i + 1).trim()];
  }
  return null;
}

/**
 * V3: a name reaches `track(` as `EV.x`, a literal of a registered phone row or a held name, or a typed wrapper's own
 * parameter. A literal of a `server`, `store` or `support` row fails (`V3.side`): those rows are never sent from the app
 * (posthog-standard.md 6.1). A literal of a deprecated row is V10's (`V10.deprecated_emitted`), so V3 does not report it
 * twice. Outside the typed wrapper modules (the files `wrappers` names), a form that hands `track` on fails too:
 * `V3.bind`, `V3.indirect_call` (`.call(`, `.apply(`) and `V3.alias` (a rename on import or by destructuring).
 */
export function ruleV3(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const known = new Set([...Object.keys(input.registry), ...input.heldNames]);
  const allowed = (arg: string, path: string): [CheckId, string] | null => {
    const branches = ternaryBranches(arg);
    if (branches) return allowed(branches[0], path) ?? allowed(branches[1], path);
    if (/^EV\.[A-Za-z0-9]+$/.test(arg)) return null;
    if ((input.wrappers[path] ?? []).includes(arg)) return null;
    const lit = LITERAL.exec(arg);
    if (lit) {
      const name = lit[2]!;
      if (!known.has(name)) return ['V3.call_site', `"${name}" is not a registered or held event`];
      const r = own(input.registry, name) ? input.registry[name]! : undefined;
      const side = r ? sideOf(r) : 'phone';
      return side === 'phone' || r?.status === 'deprecated' ? null : ['V3.side', `"${name}" is a ${side} row: never sent from the app`];
    }
    if (arg.includes('`')) return ['V3.call_site', 'a template string builds the name'];
    if (arg.includes('+')) return ['V3.call_site', 'a concatenation builds the name'];
    return ['V3.call_site', `the name comes from "${arg.slice(0, 40)}", not an EV constant or a literal`];
  };
  for (const [path, text] of Object.entries(input.sources)) {
    const scan = scanTrackCalls(text, input.otherReceivers[path]);
    for (const arg of scan.args) {
      const why = allowed(arg, path);
      if (why) out.push(fail('V3', why[0], path, why[1]));
    }
    if (own(input.wrappers, path)) continue;
    for (const e of scan.escapes) out.push(fail('V3', e.check, path, `${e.form} hands track on as a callable the scan cannot follow`));
  }
  for (const key of Object.keys(input.patterns)) if (!own(input.registry, key)) out.push(fail('V3', 'V3.pattern_key', key, 'a pattern generates names but has no registry row'));
  return out;
}

/** V4: id-ref enum values are registered ids of their kind; an id never ends in a verb, and only a screen id ends in `_screen`. */
export function ruleV4(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const shape = (kind: string, id: string) => {
    if (!SNAKE.test(id) || id.length > MAX_ID_LENGTH) out.push(fail('V4', 'V4.id_shape', `${kind}:${id}`, `not a snake slug of ${MAX_ID_LENGTH} characters or fewer`));
    if (input.verbs.includes(lastToken(id))) out.push(fail('V4', 'V4.id_ends_in_verb', `${kind}:${id}`, `ends in the verb "${lastToken(id)}"`));
    if (kind !== 'screen' && /_screen$/.test(id)) out.push(fail('V4', 'V4.screen_suffix', `${kind}:${id}`, 'only a screen id may end in _screen'));
  };
  const seen = new Set<string>();
  for (const r of input.ids) {
    seen.add(`${r.kind}:${r.id}`);
    shape(r.kind, r.id);
    if (!input.areas.includes(r.area) || !r.ia.trim()) out.push(fail('V4', 'V4.id_shape', `${r.kind}:${r.id}`, 'no area of the nine, or no IA-FINAL id'));
  }
  for (const [n, row] of Object.entries(input.registry)) {
    for (const [p, spec] of Object.entries(row.props)) {
      const kind = idKindOf(input, n, p);
      if (!kind || spec.type !== 'enum') continue;
      const registered = new Set(input.ids.filter((r) => r.kind === kind).flatMap((r) => [r.id, ...(r.routeValue ? [r.routeValue] : [])]));
      for (const v of spec.values) {
        if (!seen.has(`${kind}:${v}`)) shape(kind, v);
        seen.add(`${kind}:${v}`);
        if (!registered.has(v)) out.push(fail('V4', 'V4.id_registered', `${n}.${p}=${v}`, `not a registered ${kind} id`));
      }
    }
  }
  return out;
}

/** V5: every row has every field, one requirement at least, and one decision; standard fields are present and valid. */
export function ruleV5(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const decisions = new Map<string, string>();
  for (const [n, r] of Object.entries(input.registry)) {
    const d = (r.decision ?? '').trim();
    if (d.length < 20 || !/\bso we\b/.test(d)) out.push(fail('V5', 'V5.decision', n, 'no decision named ("..., so we ..."): an event that informs no decision is not added'));
    else if (/[.!?]\s+\S/.test(d)) out.push(fail('V5', 'V5.decision', n, 'more than one sentence: one decision per event'));
    if (d && decisions.has(d)) out.push(fail('V5', 'V5.decision', n, `same decision as ${decisions.get(d)}`));
    decisions.set(d, n);
    if (!STAGES.includes(r.stage)) out.push(fail('V5', 'V5.row', n, 'stage is not one of the six'));
    if (!r.when?.trim()) out.push(fail('V5', 'V5.row', n, 'no trigger line'));
    if (!r.area?.trim()) out.push(fail('V5', 'V5.row', n, 'no area'));
    if (!Array.isArray(r.reqs) || r.reqs.length === 0 || r.reqs.some((q) => !REQ_ID.test(q))) out.push(fail('V5', 'V5.row', n, 'no requirement id, or one that is not an id'));
    if (r.level !== 'L1' && r.level !== 'L2') out.push(fail('V5', 'V5.row', n, 'level must be L1 or L2'));
    if (!TIERS.includes(r.tier)) out.push(fail('V5', 'V5.row', n, 'tier must be basics or consented'));
    const missing = STANDARD_ROW_FIELDS.filter((f) => r[f] === undefined);
    if (missing.length) out.push(fail('V5', 'V5.standard_fields', n, `missing ${missing.join(', ')}`));
    out.push(...standardValues(input, n, r));
    if (sideOf(r) === 'phone' && !isPattern(input, n) && n.includes(':')) {
      const category = n.slice(0, n.indexOf(':')).replace(/_v[2-9]$/, '');
      if (r.area !== category || !input.areas.includes(r.area)) out.push(fail('V5', 'V5.area_is_category', n, `area "${r.area}" is not the category "${category}"`));
    }
  }
  return out;
}

function standardValues(input: RegistryInput, n: string, r: RuleRow): RuleFailure[] {
  const out: RuleFailure[] = [];
  const bad = (detail: string) => out.push(fail('V5', 'V5.standard_values', n, detail));
  if (r.owner !== undefined && !input.roster.includes(r.owner)) bad(`owner "${r.owner}" is not a roster role`);
  if (r.side !== undefined && !SIDES.includes(r.side)) bad(`side "${r.side}" is not phone, server, store or support`);
  if (r.consent_gate !== undefined && r.consent_gate !== GATE_OF_SIDE[sideOf(r)]) bad(`consent_gate "${r.consent_gate}" does not fit side "${sideOf(r)}"`);
  if (r.v !== undefined && (!Number.isInteger(r.v) || r.v < 1)) bad('v is not a whole number from 1');
  if (r.supersedes !== undefined && (r.supersedes === n || !(r.supersedes === 'none' || r.supersedes.trim()))) bad('supersedes is neither none nor an older name');
  if (r.sampling !== undefined && !SAMPLING.test(r.sampling)) bad(`sampling "${r.sampling}" is not always, first_to_sample or a percent`);
  if (r.status !== undefined && !STATUSES.includes(r.status)) bad(`status "${r.status}" is not one of the four`);
  if (r.funnels !== undefined) {
    const using = Object.entries(input.funnels).filter(([, s]) => s.includes(n)).map(([id]) => id).sort();
    if ([...r.funnels].sort().join() !== using.join()) bad(`funnels [${r.funnels.join(', ')}] is not the funnels that use it [${using.join(', ')}]`);
  }
  return out;
}

function specProblem(spec: PropSpec): string | null {
  if (spec.level !== 'L1' && spec.level !== 'L2') return 'level must be L1 or L2';
  if (spec.type === 'enum') {
    if (spec.values.length === 0) return 'enum has no values';
    if (new Set(spec.values).size !== spec.values.length) return 'enum repeats a value';
    const badValue = spec.values.find((v) => !ENUM_SHAPE.test(v) || v.length > MAX_ENUM_VALUE_LENGTH);
    return badValue === undefined ? null : `enum value "${badValue}" is not snake_case of ${MAX_ENUM_VALUE_LENGTH} characters or fewer`;
  }
  if (spec.type === 'int') return Number.isInteger(spec.min) && Number.isInteger(spec.max) && spec.min < spec.max ? null : 'int has no whole-number bounds with min below max';
  if (spec.type === 'bool') return null;
  return 'unknown property type: only enum, bool and bounded int exist (no string)';
}

/** Every (owner, property, spec) the rules look at: each row's properties, then the global ones. */
function allProps(input: RegistryInput): [string, string, PropSpec][] {
  return [
    ...Object.entries(input.registry).flatMap(([n, r]) => Object.entries(r.props).map(([p, s]): [string, string, PropSpec] => [n, p, s])),
    ...Object.entries(input.globalProps).map(([p, s]): [string, string, PropSpec] => ['(global)', p, s]),
  ];
}

/** V6: property names and the three shapes; at most 12 properties; bools start is_ or has_; no date or time suffix. */
export function ruleV6(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  for (const [n, r] of Object.entries(input.registry)) {
    const count = Object.keys(r.props).length;
    if (count > MAX_PROPS_PER_EVENT) out.push(fail('V6', 'V6.prop_count', n, `${count} properties, the most is ${MAX_PROPS_PER_EVENT}`));
  }
  for (const [n, p, spec] of allProps(input)) {
    const at = `${n}.${p}`;
    if (!SNAKE.test(p) || p.length > MAX_PROP_NAME_LENGTH) out.push(fail('V6', 'V6.prop_name', at, `not snake_case of ${MAX_PROP_NAME_LENGTH} characters or fewer, or starts with $`));
    const problem = specProblem(spec);
    if (problem) out.push(fail('V6', 'V6.prop_shape', at, problem));
    if (/_(?:date|timestamp)$/.test(p) && !BANNED_TOKEN_EXEMPT.includes(p)) out.push(fail('V6', 'V6.date_suffix', at, 'no property is a date or a time'));
    if ((spec.type === 'bool') !== /^(?:is|has)_/.test(p)) out.push(fail('V6', 'V6.bool_prefix', at, spec.type === 'bool' ? 'a bool starts is_ or has_' : 'only a bool starts is_ or has_'));
  }
  return out;
}

/** The first banned whole token in a property name, or null. */
export function bannedToken(p: string): string | null {
  if (BANNED_TOKEN_EXEMPT.includes(p)) return null;
  const t = p.split('_');
  return t.find((x, i) => BANNED_TOKENS.includes(x) || (BANNED_BEFORE_ID.includes(x) && (t[i + 1] === 'id' || t[i + 1] === 'ids'))) ?? null;
}

/** V7: no banned whole token in a property NAME (values, ids and registry fields are not names). */
export function ruleV7(input: RegistryInput): RuleFailure[] {
  return allProps(input).flatMap(([n, p]) => {
    const hit = bannedToken(p);
    return hit ? [fail('V7', 'V7.banned_token', `${n}.${p}`, `banned token "${hit}"`)] : [];
  });
}

/**
 * V8: registry, code and the tracking plan agree both ways. Every row is in the plan and every plan row is in the registry.
 * Code (`EV`) names exactly the phone rows that are not deprecated: a `server`, `store` or `support` row is in the registry
 * and docs, never in code, and a deprecated row is V10's. Every property a row or the client uses has a `PROP` constant,
 * and every constant is used.
 */
export function ruleV8(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const reg = new Set(Object.keys(input.registry));
  const plan = new Set(input.planEventNames);
  for (const n of reg) if (!plan.has(n)) out.push(fail('V8', 'V8.plan', n, 'in the registry, not in docs/analytics/TRACKING_PLAN.md'));
  for (const n of plan) if (!reg.has(n)) out.push(fail('V8', 'V8.plan', n, 'in docs/analytics/TRACKING_PLAN.md, not in the registry'));
  const code = new Set(Object.values(input.ev));
  for (const n of emittable(input)) if (!code.has(n)) out.push(fail('V8', 'V8.code', n, 'a phone row with no EV constant'));
  for (const n of code) {
    const r = input.registry[n];
    if (!r) out.push(fail('V8', 'V8.code', n, 'an EV constant names no registry row'));
    else if (sideOf(r) !== 'phone') out.push(fail('V8', 'V8.code', n, `a ${sideOf(r)} row is never in code`));
  }
  const used = new Set(allProps(input).map(([, p]) => p));
  const wired = new Set(Object.values(input.prop));
  for (const p of used) if (!wired.has(p)) out.push(fail('V8', 'V8.props', p, 'property has no PROP constant'));
  for (const p of wired) if (!used.has(p)) out.push(fail('V8', 'V8.props', p, 'PROP constant names no property of any row'));
  return out;
}

/** V9: funnel ids are f_<area>_<goal> of 40 characters or fewer, 2 to 8 registered or generated steps, one listed window. */
export function ruleV9(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const steps = new Set([...emittable(input).filter((n) => !isPattern(input, n)), ...generatedNames(input)]);
  for (const [id, list] of Object.entries(input.funnels)) {
    if (!/^f_[a-z][a-z0-9]*_[a-z0-9]+(?:_[a-z0-9]+)*$/.test(id) || id.length > MAX_FUNNEL_ID_LENGTH) out.push(fail('V9', 'V9.id', id, `not f_<area>_<goal> of ${MAX_FUNNEL_ID_LENGTH} characters or fewer`));
    else if (!input.areas.includes(id.split('_')[1]!)) out.push(fail('V9', 'V9.area', id, `"${id.split('_')[1]}" is not one of the nine areas`));
    if (list.length < 2 || list.length > 8) out.push(fail('V9', 'V9.steps', id, `${list.length} steps; a funnel has 2 to 8`));
    for (const s of list) if (!steps.has(s)) out.push(fail('V9', 'V9.steps', id, `step "${s}" is not a registered or generated event`));
    const w = input.funnelWindows[id];
    if (!(FUNNEL_WINDOWS as readonly string[]).includes(w ?? '')) out.push(fail('V9', 'V9.window', id, `window "${w ?? '(none)'}" is not one of ${FUNNEL_WINDOWS.join(', ')}`));
  }
  return out;
}

/** Every quoted name an argument can send: the literal itself, or each literal branch of a ternary (nested too). */
function literalNames(arg: string): string[] {
  const branches = ternaryBranches(arg);
  if (branches) return branches.flatMap(literalNames);
  const lit = LITERAL.exec(arg);
  return lit ? [lit[2]!] : [];
}

/** V10: a deprecated row is not emitted (no EV constant, no literal at a call site, either branch of a ternary); a name a build sent never goes missing. */
export function ruleV10(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const deprecated = new Set(Object.entries(input.registry).filter(([, r]) => r.status === 'deprecated').map(([n]) => n));
  for (const [k, n] of Object.entries(input.ev)) if (deprecated.has(n)) out.push(fail('V10', 'V10.deprecated_emitted', n, `deprecated, still EV.${k}`));
  for (const [path, text] of Object.entries(input.sources)) {
    for (const arg of trackCallArgs(text, input.otherReceivers[path])) {
      for (const name of literalNames(arg)) if (deprecated.has(name)) out.push(fail('V10', 'V10.deprecated_emitted', path, `emits the deprecated "${name}"`));
    }
  }
  for (const n of input.shippedNames) if (!own(input.registry, n)) out.push(fail('V10', 'V10.shipped_name_missing', n, 'a sent name was removed without a deprecated row (a rename is a new row)'));
  return out;
}

/** V16: at most 300 ids per kind and per id-ref enum; any other enum at most 64 values. */
export function ruleV16(input: RegistryInput): RuleFailure[] {
  const out: RuleFailure[] = [];
  const perKind = new Map<string, number>();
  for (const r of input.ids) perKind.set(r.kind, (perKind.get(r.kind) ?? 0) + 1);
  for (const [kind, count] of perKind) if (count > MAX_ID_REGISTRY) out.push(fail('V16', 'V16.id_kind_cap', kind, `${count} ids, the cap is ${MAX_ID_REGISTRY}`));
  for (const [n, p, spec] of allProps(input)) {
    if (spec.type !== 'enum') continue;
    const cap = idKindOf(input, n, p) ? MAX_ID_REGISTRY : MAX_PLAIN_ENUM;
    if (spec.values.length > cap) out.push(fail('V16', 'V16.enum_cap', `${n}.${p}`, `${spec.values.length} values, the cap is ${cap}`));
  }
  return out;
}

export const RULES: Readonly<Record<RuleId, (input: RegistryInput) => RuleFailure[]>> = {
  V1: ruleV1, V2: ruleV2, V3: ruleV3, V4: ruleV4, V5: ruleV5, V6: ruleV6, V7: ruleV7, V8: ruleV8, V9: ruleV9, V10: ruleV10, V16: ruleV16,
};

/** Runs every static rule. An empty list means the input meets V1 to V10 and V16. */
export function checkRegistry(input: RegistryInput): RuleFailure[] {
  return Object.values(RULES).flatMap((rule) => rule(input));
}
