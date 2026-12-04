/**
 * CDesO-63 (BL-479 point 4): which `authCopy` strings the app draws on something a person presses.
 *
 * A string counts when it is:
 * - the `label` or `busyLabel` of a `Button`, or the `label` of a wrapper that draws it on a `Button`: `QuietButton`
 *   and `ProviderButton` (`apps/mobile/src/lib/auth/ui.tsx`) and `BackButton` (`components/ui/screen-header.tsx`);
 * - the words one of those draws from its JSX children: `<Button><Text>{authCopy.x.y}</Text></Button>` or
 *   `<Button>{authCopy.x.y}</Button>` (`Button` draws its children when it has no `label`, and `ProviderButton` draws
 *   its own label that way). An expression child, and one inside any nested element that is not itself one of these
 *   controls (a `Text`, a `View`, a fragment), is read as the control's label, through every branch of `?:`, `??`,
 *   `||` and `&&`, and fails loudly when it reads `authCopy` in a form the scan cannot resolve;
 * - the `title`, `value` or string `trailing` of a `ListRow` that has `onPress`, and the `label` of a `Chip`
 *   (`components/ui/choice-group.tsx`) that has `onPress`. Either one with no `onPress` is not a control (the Sync
 *   value row, the waiting row, a tag chip), so it is left out; one with a spread attribute counts as pressable, since
 *   the spread may carry `onPress`;
 * - a prop a wrapper draws on a `Button` or a pressable pill: `closeLabel` of `SheetFrame`, `ModalHeader` and `Sheet`,
 *   `yes` and `no` of `AgeAnswers`, `confirmLabel` and `keepLabel` of `ConfirmSheet`, `chooseLabel` of `DateField`;
 * - the `label` of an action object a wrapper draws on a pressable: `primary` and `quiet` of `StateScreen`,
 *   `StateScreenView` and `InlineState` (`components/ui/state-screen.tsx`), `action` of `EmptyState`, `EmptyStateView`
 *   and `Toast`, `actions` of `PlainScreen`, `options` of `ChoiceGroup`, `readTogether` and `months` of `CoverBand`;
 *   written inline, as an array, behind `?:` or a spread, or held in a local const.
 * Left out on purpose, because none of them draws its label as a button's words, which is the ruling's reason for 22
 * ("a long label truncates or wraps at AX5 exactly as a button's does"): `IconButton` (`components/ui/button.tsx`)
 * draws an icon, and its `label` is the VoiceOver name and the large-content title; `CoverBand` `more` is an
 * `IconButton`; `LinkText` (`lib/auth/ui.tsx`) is a link inside running text that wraps with the sentence.
 * The scan reads the screen's source with the repo's own `typescript`; it adds no dependency and runs no app code.
 *
 * It resolves `authCopy.x.y`, local aliases (`const a = authCopy.account`, `const { termsLink } = authCopy.consent.terms`),
 * every side of `?:`, `??` and `||` (inline or held in a const), the first argument of `fill(...)`, props given as a
 * JSX spread of an object literal (inline or held in a const), and the inline callback of `.map`, `.flatMap` or
 * `.forEach` over an array literal it can read (inline or held in a const, of objects or of keys):
 * `acts.map((a) => <Button label={a.label} />)` and `({ label }) =>` both resolve to each element's key.
 * A computed key (`a.sync[state]`) comes back as `prefix.*`, every string under it.
 * In a label position, a branch that reads `authCopy` but does not resolve to a key comes back as an unresolved site,
 * and `pressableProblems` fails on it with its file and line: a template literal, `.replace()`, a call to a helper
 * that reads `authCopy` (an arrow const or a function declaration), an action list built by a function, a `.map`
 * callback over a list it cannot read (a list in `authCopy` itself included), or a JSX spread on one of the components
 * above that reads `authCopy` but is not an object it can read. A form the scan cannot read fails loudly rather than
 * checking less. A label that reads no `authCopy` at all (another copy object, a prop) is not this rule's and is not
 * reported.
 * Not seen (each passes in silence today; none is used with an `authCopy` label in apps/mobile/src at this commit):
 * - a pressable component not named above, among them `ToggleRow` `title` (`components/ui/list-row.tsx`, a switch),
 *   `AgreementRow` `label` (`components/ui/agreement-row.tsx`, a checkbox whose label is a sentence by design), `ListRow`
 *   `actionWord`, and a raw `Pressable` or a `Text` with `onPress`;
 * - a list walked by a named callback (`acts.map(renderAct)`), a `FlatList` or `SectionList` `renderItem`, or a
 *   `for...of` loop that pushes controls;
 * - array destructuring (`const [first, ...rest] = acts`, `const [l] = useState(authCopy.m.x)`) and nested object
 *   destructuring (`const { m: { x } } = authCopy`);
 * - a parameter default, a `let` assigned later, a namespace import of the content package, a renamed re-export, a
 *   module const declared below its use;
 * - `Alert.alert` buttons, a toast action passed to `show(...)`, and `.ts` files (only `.tsx` files that name
 *   `authCopy` are read);
 * - children passed as an attribute (`children=` on the button, on a `Text` inside it, or in a spread object), and a
 *   child component that draws its own words (`<Button><Words /></Button>`, `<Label text={...} />`);
 * - a renamed `Button` import (`import { Button as B }`) or a member tag such as `UI.Button`.
 * Nothing in this file is a test, so vitest does not run it on its own.
 */
import ts from 'typescript';
import { get, leaves } from './copy-surfaces';

/** Components whose `label`, or JSX children, are drawn as a button's words. */
const BUTTONS = new Set(['Button', 'QuietButton', 'ProviderButton', 'BackButton']);
/** Components that are pressable only with `onPress` (or a spread that may carry it), and the props drawn on them. */
const PRESSABLE_WHEN: Record<string, Set<string>> = {
  ListRow: new Set(['title', 'value', 'trailing']),
  Chip: new Set(['label']),
};
/** Wrappers that draw a string prop on a `Button` (or a pressable pill), by tag. */
const WRAPPER_TEXT: Record<string, Set<string>> = {
  SheetFrame: new Set(['closeLabel']),
  ModalHeader: new Set(['closeLabel']),
  Sheet: new Set(['closeLabel']),
  AgeAnswers: new Set(['yes', 'no']),
  ConfirmSheet: new Set(['confirmLabel', 'keepLabel']),
  DateField: new Set(['chooseLabel']),
};
/** Wrappers that draw the `label` of each action object in these props on a `Button` or a pressable, by tag. */
const STATE_ACTIONS = new Set(['primary', 'quiet']);
const ACTION_PROPS: Record<string, Set<string>> = {
  StateScreen: STATE_ACTIONS,
  StateScreenView: STATE_ACTIONS,
  InlineState: STATE_ACTIONS,
  EmptyState: new Set(['action']),
  EmptyStateView: new Set(['action']),
  Toast: new Set(['action']),
  PlainScreen: new Set(['actions']),
  ChoiceGroup: new Set(['options']),
  CoverBand: new Set(['readTogether', 'months']),
};
/** Array methods whose callback's first parameter is one element of the list. */
const EACH = new Set(['map', 'flatMap', 'forEach']);

/** `unresolved` is set (and `key` is `?`) when a label reads `authCopy` in a form the scan cannot resolve. */
export type PressableSite = { key: string; file: string; line: number; tag: string; unresolved?: string };

/**
 * What a name stands for: the keys it resolves to, its initializer, and whether that initializer reads `authCopy`.
 * `body` is a function declaration's, read when asked (it is hoisted, so it can name consts declared after it).
 * `objs` are the object literals a `.map` callback's element can be (its `keys` then are the keys it can be itself).
 */
type Binding = { keys: string[]; init?: ts.Expression; reads: boolean; body?: ts.Node; objs?: ts.ObjectLiteralExpression[] };
type Scope = Map<string, Binding>;

/** Every `authCopy` key path drawn on a pressable control in one source file (paths as `copy-surfaces` names them). */
export function pressableAuthKeys(source: string, file: string): PressableSite[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const roots = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st)) continue;
    const named = st.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) {
      for (const el of named.elements) if ((el.propertyName ?? el.name).text === 'authCopy') roots.add(el.name.text);
    }
  }
  if (roots.size === 0) return [];

  const out: PressableSite[] = [];
  const scopes: Scope[] = [new Map()];
  const lookup = (name: string): Binding | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i]!.has(name)) return scopes[i]!.get(name);
    return roots.has(name) ? { keys: [''], reads: true } : undefined;
  };
  const join = (base: string, key: string) => (base ? `${base}.${key}` : key);
  const strip = (e: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) ? strip(e.expression) : e;

  /** The key paths an expression can name (more than one for `?:`), or none when it is not `authCopy`. */
  const resolve = (raw: ts.Expression): string[] => {
    const e = strip(raw);
    if (ts.isConditionalExpression(e)) return [...resolve(e.whenTrue), ...resolve(e.whenFalse)];
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) {
      return [...resolve(e.left), ...resolve(e.right)];
    }
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'fill' && e.arguments[0]) return resolve(e.arguments[0]);
    if (ts.isIdentifier(e)) return lookup(e.text)?.keys ?? [];
    if (ts.isPropertyAccessExpression(e)) {
      const el = elementOf(e);
      if (el) return member(el, e.name.text).keys;
      return resolve(e.expression).map((b) => join(b, e.name.text));
    }
    if (ts.isElementAccessExpression(e)) {
      const arg = e.argumentExpression;
      const key = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : '*';
      return resolve(e.expression).map((b) => join(b, key));
    }
    return [];
  };

  /** Function bodies being read, so a helper that calls itself is read once. */
  const reading = new Set<ts.Node>();
  const readsOf = (b: Binding | undefined): boolean => {
    if (!b) return false;
    if (b.reads) return true;
    if (!b.body || reading.has(b.body)) return false;
    reading.add(b.body);
    const r = reads(b.body);
    reading.delete(b.body);
    return r;
  };

  /** Whether any name in the expression stands for `authCopy` or something read from it. */
  const reads = (n: ts.Node): boolean => {
    if (ts.isPropertyAccessExpression(n)) {
      const el = elementOf(n);
      if (el) return member(el, n.name.text).reads;
    }
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
      if (!isName && readsOf(lookup(n.text))) return true;
    }
    return ts.forEachChild(n, (c) => (reads(c) ? true : undefined)) ?? false;
  };

  /**
   * What `name` can hold on a `.map` element bound to `b`: the keys from each object literal that has it and from each
   * key in `b.keys` (a list of keys); `reads` when any of them reads `authCopy`; `lost` when one
   * reads `authCopy` but does not resolve, so the label using it is reported unresolved rather than half checked.
   */
  const member = (b: Binding, name: string): { keys: string[]; reads: boolean; lost: boolean } => {
    const keys = b.keys.map((k) => join(k, name));
    let read = keys.length > 0;
    let lost = false;
    for (const o of b.objs ?? []) {
      const p = o.properties.find((q) => (ts.isPropertyAssignment(q) || ts.isShorthandPropertyAssignment(q)) && q.name.getText(sf) === name);
      const v = p && (ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined);
      if (!v) {
        if (o.properties.some((q) => ts.isSpreadAssignment(q) && reads(q.expression))) read = lost = true;
        continue;
      }
      const k = resolve(v);
      if (k.length > 0) read = true;
      else if (reads(v)) read = lost = true;
      keys.push(...k);
    }
    return { keys: lost ? [] : keys, reads: read, lost };
  };
  /** The `.map` element binding behind `e.name` in `e`, when `e` is `element.name`. */
  const elementOf = (e: ts.PropertyAccessExpression): Binding | undefined => {
    const base = strip(e.expression);
    const b = ts.isIdentifier(base) ? lookup(base.text) : undefined;
    return b?.objs ? b : undefined;
  };

  /** The branches a value can take: both sides of `?:`, `??`, `||`, and the right of `&&`. */
  const branches = (raw: ts.Expression): ts.Expression[] => {
    const e = strip(raw);
    if (ts.isConditionalExpression(e)) return [...branches(e.whenTrue), ...branches(e.whenFalse)];
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return [...branches(e.left), ...branches(e.right)];
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return branches(e.right);
    }
    return [e];
  };

  /**
   * What one element of a list can be: object literals, keys (an element of an array literal that names a key), and
   * `lost` when an element or the list itself reads `authCopy` in a form the scan cannot read.
   */
  type Elements = { objs: ts.ObjectLiteralExpression[]; keys: string[]; lost: boolean };
  const elements = (raw: ts.Expression, seen: Set<string> = new Set(), acc: Elements = { objs: [], keys: [], lost: false }): Elements => {
    for (const b of branches(raw)) {
      if (ts.isArrayLiteralExpression(b)) {
        for (const el of b.elements) {
          const x = ts.isSpreadElement(el) ? el.expression : strip(el);
          if (ts.isSpreadElement(el)) elements(x, seen, acc);
          else if (ts.isObjectLiteralExpression(x)) acc.objs.push(x);
          else {
            const k = resolve(x);
            if (k.length > 0) acc.keys.push(...k);
            else if (reads(x)) acc.lost = true;
          }
        }
      } else if (ts.isIdentifier(b) && lookup(b.text)?.init && !seen.has(b.text)) {
        elements(lookup(b.text)!.init!, new Set([...seen, b.text]), acc);
      } else if (reads(b)) {
        // A list in authCopy itself, or one built by a call: not a form the scan reads element by element.
        acc.lost = true;
      }
    }
    return acc;
  };

  /** Bind the first parameter of a `.map`, `.flatMap` or `.forEach` callback over a list that reads `authCopy`. */
  const bindEach = (fn: ts.SignatureDeclaration, list: ts.Expression) => {
    const param = fn.parameters[0];
    if (!param || !reads(list)) return;
    const el = elements(list);
    const scope = scopes[scopes.length - 1]!;
    const whole: Binding = el.lost ? { keys: [], reads: true } : { keys: el.keys, objs: el.objs, reads: true };
    if (ts.isIdentifier(param.name)) scope.set(param.name.text, whole);
    else if (ts.isObjectBindingPattern(param.name)) {
      for (const b of param.name.elements) {
        if (!ts.isIdentifier(b.name)) continue;
        const prop = b.propertyName && ts.isIdentifier(b.propertyName) ? b.propertyName.text : b.name.text;
        const m = el.lost ? { keys: [], reads: true } : member(whole, prop);
        scope.set(b.name.text, { keys: m.keys, reads: m.reads });
      }
    }
  };

  /** Bind each function declaration in a block before the block is read: declarations are hoisted. */
  const hoist = (statements: readonly ts.Statement[]) => {
    const scope = scopes[scopes.length - 1]!;
    for (const st of statements) if (ts.isFunctionDeclaration(st) && st.name && st.body) scope.set(st.name.text, { keys: [], reads: false, body: st.body });
  };

  const declare = (d: ts.VariableDeclaration) => {
    if (!d.initializer) return;
    const keys = resolve(d.initializer);
    const read = keys.length > 0 || reads(d.initializer);
    const scope = scopes[scopes.length - 1]!;
    if (ts.isIdentifier(d.name)) scope.set(d.name.text, { keys, init: d.initializer, reads: read });
    else if (ts.isObjectBindingPattern(d.name)) {
      for (const el of d.name.elements) {
        if (!ts.isIdentifier(el.name)) continue;
        const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
        scope.set(el.name.text, { keys: keys.map((b) => join(b, prop)), reads: read });
      }
    }
  };

  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  /** Record one label value: every key each branch resolves to, and any branch that reads `authCopy` but resolves to none. */
  const label = (e: ts.Expression, tag: string) => {
    for (const b of branches(e)) {
      const keys = resolve(b);
      for (const key of keys) if (key) out.push({ key, file, line: lineOf(b), tag });
      if (keys.length === 0 && reads(b)) out.push({ key: '?', file, line: lineOf(b), tag, unresolved: b.getText(sf) });
    }
  };

  /** The `label` of every action object a `primary` or `quiet` value can hold. `seen` stops a const that names itself. */
  const actions = (raw: ts.Expression, tag: string, seen: Set<string> = new Set()) => {
    for (const b of branches(raw)) {
      if (ts.isObjectLiteralExpression(b)) {
        for (const p of b.properties) {
          if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'label') label(p.initializer, tag);
          else if (ts.isShorthandPropertyAssignment(p) && p.name.text === 'label') label(p.name, tag);
          else if (ts.isSpreadAssignment(p) && reads(p.expression)) label(p.expression, tag);
        }
      } else if (ts.isArrayLiteralExpression(b)) {
        for (const el of b.elements) actions(ts.isSpreadElement(el) ? el.expression : el, tag, seen);
      } else if (ts.isIdentifier(b) && lookup(b.text)?.init && !seen.has(b.text)) {
        actions(lookup(b.text)!.init!, tag, new Set([...seen, b.text]));
      } else if (ts.isIdentifier(b) && lookup(b.text)?.objs) {
        const bound = lookup(b.text)!;
        for (const o of bound.objs!) actions(o, tag, seen);
        // An element that is a key, not an action object, is not a form the scan reads as an action.
        if (bound.keys.length > 0) out.push({ key: '?', file, line: lineOf(b), tag, unresolved: b.getText(sf) });
      } else if (ts.isJsxElement(b) || ts.isJsxSelfClosingElement(b) || ts.isJsxFragment(b)) {
        // A control given as JSX is read where it is drawn, as its own element.
      } else if (reads(b)) {
        out.push({ key: '?', file, line: lineOf(b), tag, unresolved: b.getText(sf) });
      }
    }
  };

  /**
   * The props one JSX spread gives: each property of the object literals it can be (inline, behind `?:`, or held in a
   * const). `lost` is set when a part of it reads `authCopy` and is not such an object; `open` when a part is not
   * such an object at all (a prop passed on), so it may carry `onPress`.
   */
  type Spread = { props: { name: string; init: ts.Expression }[]; lost: ts.Expression[]; open: boolean };
  const spreadProps = (raw: ts.Expression, acc: Spread, seen: Set<string> = new Set()) => {
    for (const b of branches(raw)) {
      if (ts.isObjectLiteralExpression(b)) {
        for (const p of b.properties) {
          if (ts.isPropertyAssignment(p)) acc.props.push({ name: p.name.getText(sf), init: p.initializer });
          else if (ts.isShorthandPropertyAssignment(p)) acc.props.push({ name: p.name.text, init: p.name });
          else if (ts.isSpreadAssignment(p)) spreadProps(p.expression, acc, seen);
        }
      } else if (ts.isIdentifier(b) && lookup(b.text)?.init && !seen.has(b.text)) {
        spreadProps(lookup(b.text)!.init!, acc, new Set([...seen, b.text]));
      } else if (ts.isIdentifier(b) && lookup(b.text)?.objs && lookup(b.text)!.keys.length === 0) {
        // A `.map` element spread onto the control: each object it can be.
        for (const o of lookup(b.text)!.objs!) spreadProps(o, acc, seen);
      } else if (reads(b)) {
        acc.lost.push(b);
        acc.open = true;
      } else if (!(ts.isIdentifier(b) && b.text === 'undefined') && b.kind !== ts.SyntaxKind.NullKeyword && b.kind !== ts.SyntaxKind.FalseKeyword) {
        acc.open = true;
      }
    }
  };

  /**
   * The words a control draws from its JSX children: each expression child, through every branch, and those inside
   * any nested element (a `Text`, a `View`, a fragment). A nested control is read as its own element, not as this one's.
   */
  const drawn = (children: readonly ts.JsxChild[], tag: string) => {
    for (const c of children) {
      if (ts.isJsxExpression(c)) {
        if (!c.expression) continue;
        for (const b of branches(c.expression)) {
          if (ts.isJsxElement(b) || ts.isJsxFragment(b) || ts.isJsxSelfClosingElement(b)) drawn([b], tag);
          else label(b, tag);
        }
      } else if (ts.isJsxFragment(c)) drawn(c.children, tag);
      else if (ts.isJsxElement(c) && !BUTTONS.has(c.openingElement.tagName.getText(sf))) drawn(c.children, tag);
    }
  };

  const record = (el: ts.JsxOpeningLikeElement) => {
    const tag = el.tagName.getText(sf);
    const all: { name: string; init: ts.Expression | undefined }[] = [];
    const spread: Spread = { props: [], lost: [], open: false };
    for (const a of el.attributes.properties) {
      if (ts.isJsxAttribute(a)) {
        const init = a.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined;
        all.push({ name: a.name.getText(sf), init });
      } else if (ts.isJsxSpreadAttribute(a)) spreadProps(a.expression, spread);
    }
    all.push(...spread.props);
    let wanted: Set<string> | null = null;
    if (BUTTONS.has(tag)) wanted = new Set(['label', 'busyLabel']);
    else if (PRESSABLE_WHEN[tag] && (spread.open || all.some((a) => a.name === 'onPress'))) wanted = PRESSABLE_WHEN[tag]!;
    else if (WRAPPER_TEXT[tag]) wanted = WRAPPER_TEXT[tag]!;
    const acts = ACTION_PROPS[tag];
    if (!wanted && !acts) return;
    // A spread on a control the scan knows that reads authCopy in a form it cannot read: report it, never skip it.
    for (const e of spread.lost) out.push({ key: '?', file, line: lineOf(e), tag, unresolved: `{...${e.getText(sf)}}` });
    for (const a of all) {
      if (!a.init) continue;
      if (wanted?.has(a.name)) label(a.init, tag);
      else if (acts?.has(a.name)) actions(a.init, `${tag} ${a.name}`);
    }
    if (BUTTONS.has(tag) && ts.isJsxOpeningElement(el)) drawn(el.parent.children, tag);
  };

  const opensScope = (n: ts.Node) => ts.isBlock(n) || ts.isFunctionLike(n) || ts.isCaseBlock(n) || ts.isSourceFile(n);
  /** The list a callback walks, when `n` is the callback of `list.map(...)`, `.flatMap` or `.forEach`. */
  const eachList = (n: ts.Node): ts.Expression | undefined => {
    const call = n.parent;
    if (!(ts.isArrowFunction(n) || ts.isFunctionExpression(n)) || !call || !ts.isCallExpression(call) || call.arguments[0] !== n) return undefined;
    const callee = call.expression;
    return ts.isPropertyAccessExpression(callee) && EACH.has(callee.name.text) ? callee.expression : undefined;
  };
  const visit = (n: ts.Node) => {
    const scoped = opensScope(n) && n !== sf;
    const list = scoped ? eachList(n) : undefined;
    if (scoped) scopes.push(new Map());
    if (list) bindEach(n as ts.SignatureDeclaration, list);
    if (ts.isSourceFile(n) || ts.isBlock(n)) hoist(n.statements);
    if (ts.isVariableDeclaration(n)) declare(n);
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) record(n);
    ts.forEachChild(n, visit);
    if (scoped) scopes.pop();
  };
  visit(sf);
  return out;
}

/** Expand `prefix.*` sites to every string under the prefix; other sites pass through. */
export function expandSites(sites: PressableSite[], copy: unknown): PressableSite[] {
  return sites.flatMap((s) => {
    if (s.unresolved !== undefined || !s.key.endsWith('.*')) return [s];
    const prefix = s.key.slice(0, -2);
    return leaves(get(copy, prefix), prefix).map((l) => ({ ...s, key: l.path }));
  });
}

/**
 * What breaks the rule: a label the scan could not resolve, a site whose key is not a string in `copy`, is on no button
 * list, or is over 22 characters as written or with the fixtures filled in.
 */
export function pressableProblems(sites: PressableSite[], copy: unknown, buttons: readonly string[], vars: Record<string, string>): string[] {
  const fill = (t: string) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
  const problems: string[] = [];
  for (const s of sites) {
    if (s.unresolved !== undefined) {
      problems.push(`${s.file}:${s.line} <${s.tag}> reads authCopy in a form the scan cannot resolve: ${s.unresolved}`);
      continue;
    }
    const where = `${s.file}:${s.line} <${s.tag}> ${s.key}`;
    const text = get(copy, s.key);
    if (typeof text !== 'string') {
      problems.push(`${where}: not a string in authCopy`);
      continue;
    }
    if (!buttons.includes(s.key)) problems.push(`${where}: on no button list`);
    if (text.length > 22 || fill(text).length > 22) problems.push(`${where}: over 22 characters (${fill(text).length})`);
  }
  return problems;
}
