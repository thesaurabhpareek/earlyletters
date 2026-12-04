/**
 * CDesO-63 (BL-479 point 4): which `authCopy` strings the app draws on something a person presses.
 *
 * A string counts when it is:
 * - the `label` or `busyLabel` of a `Button` (or of `QuietButton` and `ProviderButton` in `apps/mobile/src/lib/auth/ui.tsx`,
 *   which draw their `label` on a `Button`);
 * - the `title`, `value` or string `trailing` of a `ListRow` that has `onPress`. A `ListRow` with no `onPress` is not a
 *   control (the Sync value row, the waiting row), so it is left out;
 * - a prop a wrapper draws on a `Button` or a pressable pill: `closeLabel` of `SheetFrame`, `ModalHeader` and `Sheet`,
 *   `yes` and `no` of `AgeAnswers`;
 * - the `label` of an action object passed as `primary` or `quiet` to `StateScreen`, `StateScreenView` or `InlineState`
 *   (`components/ui/state-screen.tsx` draws both on a `Button`), written inline, as an array, behind `?:` or a spread,
 *   or held in a local const.
 * The scan reads the screen's source with the repo's own `typescript`; it adds no dependency and runs no app code.
 *
 * It resolves `authCopy.x.y`, local aliases (`const a = authCopy.account`, `const { termsLink } = authCopy.consent.terms`),
 * every side of `?:`, `??` and `||` (inline or held in a const), and the first argument of `fill(...)`. A computed key
 * (`a.sync[state]`) comes back as `prefix.*`, every string under it.
 * In a label position, a branch that reads `authCopy` but does not resolve to a key (a template literal, `.replace()`,
 * a helper call, an action list built by a function) comes back as an unresolved site, and `pressableProblems` fails on
 * it with its file and line: a form the scan cannot read fails loudly rather than checking less. A label that reads no
 * `authCopy` at all (another copy object, a prop) is not this rule's and is not reported.
 * Not seen: a namespace import of the content package, a renamed re-export, a module const declared below its use,
 * `Alert.alert` buttons and `.ts` files. Nothing in this file is a test, so vitest does not run it on its own.
 */
import ts from 'typescript';
import { get, leaves } from './copy-surfaces';

/** Components whose `label` is drawn on a button. */
const BUTTONS = new Set(['Button', 'QuietButton', 'ProviderButton']);
/** `ListRow` attributes a person reads on the row they press. */
const ROW_TEXT = new Set(['title', 'value', 'trailing']);
/** Wrappers that draw a string prop on a `Button` (or a pressable pill), by tag. */
const WRAPPER_TEXT: Record<string, Set<string>> = {
  SheetFrame: new Set(['closeLabel']),
  ModalHeader: new Set(['closeLabel']),
  Sheet: new Set(['closeLabel']),
  AgeAnswers: new Set(['yes', 'no']),
};
/** Wrappers that draw the `label` of each action object in these props on a `Button`. */
const STATE_ACTIONS = new Set(['primary', 'quiet']);
const STATE_SCREENS = new Set(['StateScreen', 'StateScreenView', 'InlineState']);

/** `unresolved` is set (and `key` is `?`) when a label reads `authCopy` in a form the scan cannot resolve. */
export type PressableSite = { key: string; file: string; line: number; tag: string; unresolved?: string };

/** What a name stands for: the keys it resolves to, its initializer, and whether that initializer reads `authCopy`. */
type Binding = { keys: string[]; init?: ts.Expression; reads: boolean };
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
    if (ts.isPropertyAccessExpression(e)) return resolve(e.expression).map((b) => join(b, e.name.text));
    if (ts.isElementAccessExpression(e)) {
      const arg = e.argumentExpression;
      const key = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : '*';
      return resolve(e.expression).map((b) => join(b, key));
    }
    return [];
  };

  /** Whether any name in the expression stands for `authCopy` or something read from it. */
  const reads = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
      if (!isName && lookup(n.text)?.reads) return true;
    }
    return ts.forEachChild(n, (c) => (reads(c) ? true : undefined)) ?? false;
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
      } else if (reads(b)) {
        out.push({ key: '?', file, line: lineOf(b), tag, unresolved: b.getText(sf) });
      }
    }
  };

  const record = (el: ts.JsxOpeningLikeElement) => {
    const tag = el.tagName.getText(sf);
    const all = el.attributes.properties.filter(ts.isJsxAttribute).map((a) => ({ name: a.name.getText(sf), init: a.initializer }));
    let wanted: Set<string> | null = null;
    if (BUTTONS.has(tag)) wanted = new Set(['label', 'busyLabel']);
    else if (tag === 'ListRow' && all.some((a) => a.name === 'onPress')) wanted = ROW_TEXT;
    else if (WRAPPER_TEXT[tag]) wanted = WRAPPER_TEXT[tag]!;
    const state = STATE_SCREENS.has(tag);
    for (const a of all) {
      if (!a.init || !ts.isJsxExpression(a.init) || !a.init.expression) continue;
      if (wanted?.has(a.name)) label(a.init.expression, tag);
      else if (state && STATE_ACTIONS.has(a.name)) actions(a.init.expression, `${tag} ${a.name}`);
    }
  };

  const opensScope = (n: ts.Node) => ts.isBlock(n) || ts.isFunctionLike(n) || ts.isCaseBlock(n) || ts.isSourceFile(n);
  const visit = (n: ts.Node) => {
    const scoped = opensScope(n) && n !== sf;
    if (scoped) scopes.push(new Map());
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
