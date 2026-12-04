/**
 * BL-400 (LEGAL-REQ-051, Definition of Done 9): every role=button and role=link on a recorded step has a hit area of at
 * least 44 by 44 pt. The recorder (journey.ts) measures each control in the page with `measureControls` and checks the
 * result here. Pure apart from `measureControls`, which runs in the browser, so apps/mobile/test can drive the rules.
 *
 * What is measured, and why the element box. On the web build a person's tap area is the DOM box of the element that has
 * the role: react-native-web 0.21 Pressable does not read `hitSlop` at all (only the legacy Touchable mixin mentions it),
 * so hitSlop never grows the box, and the press handlers sit on that same element. The BL-400 measurement run (J01 to
 * J20, 176 steps, 967 controls) probed each control with document.elementFromPoint on a 2 px grid from 12 px outside its
 * box: where the control was enabled and nothing covered it, the points that reached it matched getBoundingClientRect,
 * and the 32 pt IconButton with hitSlop 6 took taps on 32 by 32 only. So the box is the tap area. A control that relies
 * on hitSlop to reach 44 pt on the phone is therefore under 44 on the web, and is fixed with its own size or padding.
 * CSS px are pt here (the run's viewport is 402 by 874, the iPhone 17 Pro in pt, at 3x).
 */

export const MIN_HIT_PT = 44;

/** One control as the page shows it. `w` and `h` are CSS px (pt), rounded to 0.01. */
export type MeasuredControl = { role: 'button' | 'link'; name: string; w: number; h: number };

/** A control known to be under 44 pt, kept until the app side of BL-400 grows it. */
export type HitAreaException = {
  /** The step id, e.g. 'J01-03-age-gate'. */
  step: string;
  role: 'button' | 'link';
  /** The accessible name, exactly as the page gives it. */
  name: string;
  /** The backlog row that owns the fix. Always BL-400 here. */
  row: string;
  /** The app file and line that renders the control, e.g. 'src/components/ui/button.tsx:205'. Relative to apps/mobile. */
  source: string;
};

/** Under the floor on either side. measureControls rounds to 0.01 pt, so a 43.999 box from fractional layout counts as 44. */
export const isUnderFloor = (c: Pick<MeasuredControl, 'w' | 'h'>): boolean => c.w < MIN_HIT_PT || c.h < MIN_HIT_PT;

const key = (role: string, name: string) => `${role}\u0000${name}`;

/**
 * Check one step. Returns the lines that fail it:
 *  - a control under 44 pt with no exception for this step, role and name;
 *  - an exception for this step whose controls are all 44 pt or more now (remove the entry: the list only shrinks);
 *  - an exception for this step whose control is not on the step at all (renamed or gone: remove or fix the entry).
 * A name shared by several controls on one step is one entry; it holds while any of them is under 44.
 */
export function checkHitAreas(step: string, controls: readonly MeasuredControl[], exceptions: readonly HitAreaException[]): string[] {
  const mine = exceptions.filter((e) => e.step === step);
  const allowed = new Set(mine.map((e) => key(e.role, e.name)));
  const failures: string[] = [];
  const fmt = (c: MeasuredControl) => `${c.role} "${c.name}" is ${c.w} by ${c.h} pt`;
  for (const c of controls) {
    if (isUnderFloor(c) && !allowed.has(key(c.role, c.name))) failures.push(`${step}: ${fmt(c)}, under ${MIN_HIT_PT} by ${MIN_HIT_PT} (BL-400)`);
  }
  for (const e of mine) {
    const same = controls.filter((c) => c.role === e.role && c.name === e.name);
    if (same.length === 0) failures.push(`${step}: the BL-400 exception for ${e.role} "${e.name}" matches no control on this step; remove or fix it`);
    else if (!same.some(isUnderFloor)) failures.push(`${step}: ${e.role} "${e.name}" now reaches ${MIN_HIT_PT} pt; remove its BL-400 exception`);
  }
  return failures;
}

/**
 * Runs in the page (page.evaluate): every role=button and role=link a person can reach on this screen, with its box.
 * Left out: hidden (display, visibility, opacity 0), aria-hidden or inert, zero size, and a control covered by another
 * screen (an inactive tab or an earlier stack screen stays mounted behind the active one). A control below the fold is
 * kept when its scroll container is the thing on top there. Self-contained: no imports, no closures.
 *
 * Disabled controls are measured too: a person taps them once they are enabled, and BL-400 names any role=button or
 * role=link. react-native-web 0.21 gives a disabled Pressable `pointerEvents: 'box-none'`, which it compiles to
 * `pointer-events: none !important` on the control's own box (Pressable/index.js, `styles.disabled`). elementFromPoint
 * passes through such a box, so the cover test would read it as covered. For that one probe a disabled control
 * (aria-disabled="true" or a disabled button) is given `pointer-events: auto !important` inline, and its style attribute
 * is put back exactly as it was (or removed, if it had none) before the probe returns. All of it runs in one synchronous
 * call, with no frame or event in between, so no later step sees a change. A control with pointer-events none that is not
 * disabled can never take a tap and stays left out.
 * Some screens lay a clear tap layer over a waiting control, so a tap on it shows why it waits (onboarding.tsx:415,
 * add-child-form.tsx:160: a Pressable with no role, absoluteFill of the control's own wrapper). A disabled control under
 * such a layer counts as on top: the layer has no role and sits inside the control's own parent, which a screen in front
 * never does. The layer fills the same wrapper, so the control's box is still the tap area.
 */
export function measureControls(): MeasuredControl[] {
  const out: MeasuredControl[] = [];
  const W = window.innerWidth;
  const H = window.innerHeight;
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const onTop = (el: Element, x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    return !!hit && (el === hit || el.contains(hit));
  };
  const isDisabled = (el: HTMLElement) => el.getAttribute('aria-disabled') === 'true' || (el.tagName === 'BUTTON' && (el as HTMLButtonElement).disabled);
  // The cover test for the control itself. A disabled control takes the hit for this one probe, and its own clear tap
  // layer does not cover it (see above).
  const selfOnTop = (el: HTMLElement, x: number, y: number) => {
    if (!isDisabled(el) || getComputedStyle(el).pointerEvents !== 'none') return onTop(el, x, y);
    const before = el.getAttribute('style');
    el.style.setProperty('pointer-events', 'auto', 'important');
    try {
      const hit = document.elementFromPoint(x, y);
      if (!hit) return false;
      if (el === hit || el.contains(hit)) return true;
      const wrap = el.parentElement;
      return !!wrap && hit !== wrap && wrap.contains(hit) && !hit.getAttribute('role');
    } finally {
      if (before === null) el.removeAttribute('style');
      else el.setAttribute('style', before);
    }
  };
  const scroller = (el: Element): Element | null => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return null;
  };
  const nodes = document.querySelectorAll<HTMLElement>('[role="button"], [role="link"], button:not([role]), a[href]:not([role])');
  for (const el of Array.from(nodes)) {
    const explicit = el.getAttribute('role');
    const role: 'button' | 'link' = explicit === 'button' || (!explicit && el.tagName === 'BUTTON') ? 'button' : 'link';
    if (el.closest('[aria-hidden="true"], [inert]')) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), W - 1);
    const cy = r.top + r.height / 2;
    if (r.right <= 0 || r.left >= W) continue; // a pager's off-screen page
    if (cy >= 0 && cy < H) {
      if (!selfOnTop(el, cx, cy)) continue;
    } else {
      const s = scroller(el);
      if (!s) continue;
      const sr = s.getBoundingClientRect();
      const sy = Math.min(Math.max(sr.top + sr.height / 2, 0), H - 1);
      if (!onTop(s, Math.min(Math.max(sr.left + sr.width / 2, 0), W - 1), sy)) continue;
    }
    const labelledBy = norm(
      (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => (id ? document.getElementById(id)?.textContent : ''))
        .join(' '),
    );
    const name = norm(el.getAttribute('aria-label')) || labelledBy || norm(el.textContent);
    out.push({ role, name, w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100 });
  }
  return out;
}
