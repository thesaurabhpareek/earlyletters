/**
 * BL-394: contrast of what is on screen, read from the rendered page (computed styles), for the dark-mode journey (J18).
 *
 * What is measured, in the viewport, on the screen in front (an element covered by another screen is skipped):
 * - text: every visible text run, at least 4.5:1 against what it sits on (WCAG 1.4.3; the large-text 3:1 is not used).
 * - icons: every small SVG (64 px or less a side), at least 3:1 (WCAG 1.4.11). An icon passes on its strongest paint (fill
 *   or stroke), the shape that identifies it; a duotone's faint layer is not the icon.
 * - controls: at least 3:1 on what identifies the control and its state (WCAG 1.4.11): a slider, switch, checkbox, radio or
 *   text field on its own shape and the parts inside it (track, fill, thumb); any other control that has no words and no
 *   icon on its fill or border. A control with words or an icon is identified by them, and the text and icon checks hold
 *   those; its fill or border below 3:1 is listed in `edges` for design, not counted as a miss. A disabled control is
 *   skipped (WCAG exempts inactive components).
 *
 * The colour behind an element is the nearest painted ancestor: walk up from its parent, composite every translucent
 * background-color found (rgba) until an opaque one, and stop. Foreground alpha (rgba colour, fill-opacity, stroke-opacity)
 * and the opacity of every element between it and that ancestor are multiplied in, then the colour is composited over the
 * background before the ratio is taken. The ratio is the WCAG 2.x formula, the same as packages/design-tokens
 * test/tokens.test.ts (`L` and `ratio` there are not exported, so they are written again here; J18 checks this copy against
 * a ratio stated in tokens.ts before it measures anything).
 *
 * Not measurable from computed styles, and so reported, never passed: an ancestor painted with a background-image
 * (a gradient or a picture) before an opaque colour is found, an ancestor background colour this file cannot parse, and a
 * small SVG that holds a picture or a gradient. Only ancestors are read: a layer drawn beside the content and over it (a
 * sibling, such as the lamp or ExcerptFade's gradient, components/ui/excerpt-fade.tsx) is not seen, and the text under it
 * is measured on the paint below the layer. A slider that draws nothing visible is a miss at 1:1, never skipped, so a
 * listed slider that goes invisible still fails; so is a switch, checkbox, radio or text field with no words or icon of
 * its own. The atmosphere wash (the lamp, components/ui/lamp.tsx) is a
 * decorative SVG layer beside the content, not an ancestor, so text on Tonight is measured against the paper under the lamp.
 * The lamp's peak opacity is capped by tokens.atmosphere.peak so every reading colour keeps 4.5:1 at the core of the pool;
 * packages/design-tokens/test/atmosphere.test.ts and apps/mobile/test/lamp.test.ts prove that part, not this file.
 */
import type { Page } from '@playwright/test';

export type Kind = 'text' | 'icon' | 'control';
export type Miss = { kind: Kind; element: string; ratio: number; need: number; fg: string; bg: string };
/**
 * `misses`: below the threshold. `unmeasured`: on a gradient or a picture (never passed). `edges`: the fill or border of a
 * control that its words or icon already identify, below 3:1 (reported for design, not a miss; see the control rule below).
 */
export type Audit = { misses: Miss[]; checked: Record<Kind, number>; unmeasured: string[]; edges: string[]; probe?: number };

/**
 * Runs in the page. Self-contained: no closure over this module. With `probe` (two #RRGGBB colours) it only returns their
 * ratio, from the same math, so a flow can check that math against a ratio stated in packages/design-tokens.
 */
export function auditInPage(probe: [string, string] | null = null): Audit {
  type RGBA = [number, number, number, number];
  const parse = (s: string): RGBA | null => {
    const m = s.match(/^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)$/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null;
  };
  const over = (fg: RGBA, bg: RGBA): RGBA => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1) as RGBA;
  const lum = (c: RGBA) => {
    const [r, g, b] = c.slice(0, 3).map((x) => {
      const v = x / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: RGBA, b: RGBA) => {
    const [x, y] = [lum(a), lum(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  if (probe) {
    const h = (x: string): RGBA => [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16), 1];
    return { misses: [], checked: { text: 0, icon: 0, control: 0 }, unmeasured: [], edges: [], probe: ratio(h(probe[0]), h(probe[1])) };
  }
  const hex = (c: RGBA) => '#' + c.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0').toUpperCase()).join('');

  /** The colour behind `from` (the element itself is not included), and the element where the walk stopped. */
  const behind = (from: Element | null): { c: RGBA; at: Element | null } | { image: string } => {
    const layers: RGBA[] = [];
    let at: Element | null = null;
    for (let e = from; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return { image: cs.backgroundImage.startsWith('url(') ? 'picture' : 'gradient' };
      const c = parse(cs.backgroundColor);
      if (!c) return { image: `colour it cannot read (${cs.backgroundColor})` }; // reported, never walked past
      if (c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) {
          at = e;
          break;
        }
      }
    }
    // Nothing opaque up to the root: the browser canvas, white.
    let out: RGBA = [255, 255, 255, 1];
    for (const l of layers.reverse()) out = over(l, out);
    return { c: out, at };
  };
  /** Opacity of `el` and every ancestor below `stop`. */
  const opacityTo = (el: Element, stop: Element | null) => {
    let o = 1;
    for (let e: Element | null = el; e && e !== stop; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  };
  const shown = (el: Element): boolean => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
    const cy = Math.min(Math.max(r.top + Math.min(r.height / 2, 12), 0), innerHeight - 1);
    const hit = document.elementFromPoint(cx, cy);
    // Covered by another screen or a bar: not on screen here (an inactive tab stays mounted behind the active one).
    return !hit || hit === el || el.contains(hit) || hit.contains(el);
  };
  const disabled = (el: Element) => !!el.closest('[aria-disabled="true"], :disabled');
  // The nearest test id, else the nearest label (a test id is stable; a label can carry a date that moves with the seed).
  const name = (el: Element) => {
    const l = el.closest('[aria-label], [data-testid]');
    const s = l?.getAttribute('data-testid') ?? l?.getAttribute('aria-label') ?? (el.textContent ?? '').trim();
    return s.replace(/\s+/g, ' ').slice(0, 48);
  };

  const misses: Miss[] = [];
  const unmeasured: string[] = [];
  const edges: string[] = [];
  const checked: Record<Kind, number> = { text: 0, icon: 0, control: 0 };
  const seen = new Map<string, number>();
  const keyOf = (k: string) => {
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n === 1 ? k : `${k} #${n}`;
  };
  const judge = (kind: Kind, element: string, paints: RGBA[], bg: RGBA, need: number) => {
    checked[kind] += 1;
    let best = 0;
    let bestFg = paints[0];
    for (const p of paints) {
      const r = ratio(over(p, bg), bg);
      if (r > best) [best, bestFg] = [r, p];
    }
    if (best < need) misses.push({ kind, element, ratio: Math.round(best * 100) / 100, need, fg: hex(over(bestFg, bg)), bg: hex(bg) });
  };

  // Text: one entry per element that holds visible text directly.
  const textEls = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !(n.textContent ?? '').trim() || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE'].includes(el.tagName)) continue;
    textEls.add(el);
  }
  for (const el of textEls) {
    if (!shown(el) || disabled(el)) continue;
    const key = keyOf(`text "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 48)}"`);
    const b = behind(el);
    if ('image' in b) {
      unmeasured.push(`${key} (on a ${b.image})`);
      continue;
    }
    const fg = parse(getComputedStyle(el).color);
    if (!fg) {
      unmeasured.push(`${key} (colour ${getComputedStyle(el).color})`);
      continue;
    }
    judge('text', key, [[fg[0], fg[1], fg[2], fg[3] * opacityTo(el, b.at)]], b.c, 4.5);
  }

  /** The colours an SVG paints: each shape's fill and stroke, with their opacities. Empty when it paints nothing. */
  const svgPaints = (svg: Element): RGBA[] => {
    const paints: RGBA[] = [];
    for (const s of Array.from(svg.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse'))) {
      const cs = getComputedStyle(s);
      const o = opacityTo(s, svg) * Number(cs.opacity);
      for (const [paint, po] of [
        [cs.fill, cs.fillOpacity],
        [cs.stroke, cs.strokeOpacity],
      ] as const) {
        const c = parse(paint);
        if (c && c[3] > 0 && Number(po) > 0 && o > 0) paints.push([c[0], c[1], c[2], c[3] * Number(po) * o]);
      }
    }
    return paints;
  };

  // Icons: small SVGs, not nested, not a picture or a gradient.
  for (const svg of Array.from(document.querySelectorAll('svg'))) {
    if (svg.parentElement?.closest('svg')) continue;
    const r = svg.getBoundingClientRect();
    if (r.width > 64 || r.height > 64) continue;
    if (!shown(svg) || disabled(svg)) continue;
    if (svg.querySelector('image, pattern, radialGradient, linearGradient')) {
      unmeasured.push(`icon svg in "${svg.parentElement ? name(svg.parentElement) : ''}" (a picture or a gradient)`);
      continue;
    }
    const paints = svgPaints(svg);
    if (!paints.length) continue;
    const key = keyOf(`icon ${svg.getAttribute('data-testid')?.replace('phosphor-react-native-', '') ?? 'svg'} in "${svg.parentElement ? name(svg.parentElement) : ''}"`);
    const b = behind(svg.parentElement);
    if ('image' in b) {
      unmeasured.push(`${key} (on a ${b.image})`);
      continue;
    }
    const o = opacityTo(svg, b.at);
    judge('icon', key, paints.map((p) => [p[0], p[1], p[2], p[3] * o] as RGBA), b.c, 3);
  }

  // Controls. WCAG 1.4.11 asks for 3:1 on the visual information needed to identify a control and its state:
  // - a slider, switch, checkbox, radio or text field: its own shape and every painted part inside it (track, fill, thumb,
  //   box), at least one at 3:1 against what the control sits on;
  // - any other control with no words and no icon of its own: its fill or border;
  // - a control with words or an icon: those identify it, and the text and icon checks above hold them to 4.5:1 and 3:1.
  //   Its fill or border is then counted in `edges` (shown in the report, not a miss): a card's 1 pt `line` edge is
  //   decorative by the token rule (tokens.ts, `line`), and the same card has the same edge in light.
  const paintsOf = (el: Element, o: number, deep: boolean): RGBA[] => {
    const out: RGBA[] = [];
    for (const e of deep ? [el, ...Array.from(el.querySelectorAll('*'))] : [el]) {
      if (e.tagName === 'svg' || e.closest('svg')) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const cs = getComputedStyle(e);
      const oo = o * (e === el ? 1 : opacityTo(e, el));
      const fill = parse(cs.backgroundColor);
      if (fill && fill[3] > 0 && cs.backgroundImage === 'none') out.push([fill[0], fill[1], fill[2], fill[3] * oo]);
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
        const c = parse(cs.getPropertyValue(`border-${side}-color`));
        if (w >= 0.5 && cs.getPropertyValue(`border-${side}-style`) !== 'none' && c && c[3] > 0) out.push([c[0], c[1], c[2], c[3] * oo]);
      }
    }
    return out;
  };
  const STATEFUL = '[role=switch],[role=checkbox],[role=radio],[role=slider],[role=textbox],[role=combobox],input,textarea,select';
  const CONTROLS = `${STATEFUL},[role=button],[role=link],[role=tab],button,a[href]`;
  // An icon identifies a control only when it is shown and paints something; the icon check above then holds it to 3:1.
  // A hidden or unpainted svg inside an invisible checkbox, radio or switch must not excuse it (Review A on #2365).
  const ownWords = (el: Element) =>
    Array.from(el.querySelectorAll('svg')).some((v) => !v.parentElement?.closest('svg') && shown(v) && svgPaints(v).length > 0) ||
    Array.from(textEls).some((t) => el.contains(t) && shown(t));
  for (const found of Array.from(document.querySelectorAll(CONTROLS))) {
    if (disabled(found)) continue;
    const stateful = found.matches(STATEFUL);
    // A native input drawn invisible over its own picture (react-native-web's Switch and CheckBox): measure the picture.
    const el = stateful && !shown(found) && found.parentElement && shown(found.parentElement) ? found.parentElement : found;
    if (!shown(el)) continue;
    if (!stateful && el.closest(STATEFUL) && el.closest(STATEFUL) !== el) continue; // a part of a slider or switch
    const b = behind(el.parentElement);
    const key = keyOf(`control ${found.getAttribute('role') ?? found.tagName.toLowerCase()} "${name(found)}"`);
    if ('image' in b) {
      unmeasured.push(`${key} (on a ${b.image})`);
      continue;
    }
    const drawn = paintsOf(el, opacityTo(el, b.at), stateful);
    const paints = drawn.filter((p) => ratio(over(p, b.c), b.c) >= 1.01);
    if (!paints.length) {
      // A stateful control that shows nothing is the worst case, not a pass: judged on what it draws, at most 1.01:1, or
      // 1:1 when it draws nothing at all. A slider always (no words show its position: its track gone, or painted the
      // colour under it, is invisible); a switch, checkbox, radio or text field unless its own words or icon identify it
      // (a list row of choices, its state shown by the check icon the icon check holds).
      if (stateful && (found.matches('[role=slider]') || !ownWords(el))) judge('control', key, drawn.length ? drawn : [b.c], b.c, 3);
      continue; // any other control that draws no shape of its own
    }
    if (!stateful && ownWords(el)) {
      let best = 0;
      for (const p of paints) best = Math.max(best, ratio(over(p, b.c), b.c));
      if (best < 3) edges.push(`${key} ${Math.round(best * 100) / 100}:1`);
      continue;
    }
    judge('control', key, paints, b.c, 3);
  }

  return { misses, checked, unmeasured, edges };
}

/** The tallest scrolling area on screen, or null. */
function scrollerInPage(): number {
  let best: Element | null = null;
  let most = 8;
  for (const el of Array.from(document.querySelectorAll('*'))) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.clientHeight > 200 && el.checkVisibility() && el.scrollHeight - el.clientHeight > most) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight) continue;
      [best, most] = [el, el.scrollHeight - el.clientHeight];
    }
  }
  document.querySelectorAll('[data-bl394-scroller]').forEach((e) => e.removeAttribute('data-bl394-scroller'));
  best?.setAttribute('data-bl394-scroller', '1');
  return best ? most : 0;
}

/**
 * Audit the screen in front, then scroll its tallest scrolling area a page at a time (at most `pages`) and audit each page,
 * so the whole screen is read, not only its first view. Findings are merged by key; the scroll goes back to the top.
 */
export async function auditScreen(page: Page, pages = 8): Promise<Audit> {
  const all: Audit = { misses: [], checked: { text: 0, icon: 0, control: 0 }, unmeasured: [], edges: [] };
  const add = (a: Audit) => {
    for (const m of a.misses) if (!all.misses.some((x) => x.element === m.element && x.kind === m.kind)) all.misses.push(m);
    for (const u of a.unmeasured) if (!all.unmeasured.includes(u)) all.unmeasured.push(u);
    for (const u of a.edges) if (!all.edges.includes(u)) all.edges.push(u);
    for (const k of Object.keys(all.checked) as Kind[]) all.checked[k] += a.checked[k];
  };
  add(await page.evaluate(auditInPage, null));
  const extra = await page.evaluate(scrollerInPage);
  if (extra > 0) {
    const scroller = page.locator('[data-bl394-scroller]');
    for (let i = 1; i <= pages; i += 1) {
      const done = await scroller.evaluate((el) => {
        const before = el.scrollTop;
        el.scrollTop = before + el.clientHeight * 0.8;
        return el.scrollTop === before;
      });
      if (done) break;
      await page.waitForTimeout(250);
      add(await page.evaluate(auditInPage, null));
    }
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(250);
  }
  return all;
}
