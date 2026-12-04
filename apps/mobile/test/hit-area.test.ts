/// <reference types="node" />
/**
 * BL-400 (LEGAL-REQ-051, Definition of Done 9): the journey run fails when a role=button or role=link on a J01 to J20
 * step is under 44 by 44 pt. The rules are pure (e2e-web/support/hit-area.ts), so they run here; the browser run is
 * e2e-web (journey.ts `record`). The exception list may only shrink: each entry names BL-400 and the app line to fix.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HIT_AREA_EXCEPTIONS, inHitAreaScope } from '../e2e-web/support/hit-area-exceptions';
import { checkHitAreas, isUnderFloor, measureControls, MIN_HIT_PT, type HitAreaException, type MeasuredControl } from '../e2e-web/support/hit-area';

const MOBILE = join(__dirname, '..');
const read = (...p: string[]) => readFileSync(join(MOBILE, ...p), 'utf8');

const btn = (name: string, w: number, h: number): MeasuredControl => ({ role: 'button', name, w, h });
const link = (name: string, w: number, h: number): MeasuredControl => ({ role: 'link', name, w, h });
const ex = (step: string, role: 'button' | 'link', name: string): HitAreaException => ({ step, role, name, row: 'BL-400', source: 'src/components/ui/button.tsx:1' });

describe('[BL-400] the 44 pt hit-area rule', () => {
  it('the floor is 44 pt on both sides', () => {
    expect(MIN_HIT_PT).toBe(44);
    expect(isUnderFloor({ w: 44, h: 44 })).toBe(false);
    expect(isUnderFloor({ w: 43.99, h: 60 })).toBe(true);
    expect(isUnderFloor({ w: 200, h: 20 })).toBe(true);
  });

  it('a control under 44 pt with no exception fails the step, named by role, name and size', () => {
    const out = checkHitAreas('J01-03', [btn('Continue', 320, 56), link('Terms of Service', 120, 20)], []);
    expect(out).toEqual(['J01-03: link "Terms of Service" is 120 by 20 pt, under 44 by 44 (BL-400)']);
  });

  it('every control at 44 pt or more passes', () => {
    expect(checkHitAreas('J01-03', [btn('Continue', 320, 56), btn('Settings', 44, 44)], [])).toEqual([]);
  });

  it('an exception covers only its own step, role and name', () => {
    const list = [ex('J01-03', 'link', 'Terms of Service')];
    expect(checkHitAreas('J01-03', [link('Terms of Service', 120, 20)], list)).toEqual([]);
    expect(checkHitAreas('J01-04', [link('Terms of Service', 120, 20)], list)).toHaveLength(1);
    expect(checkHitAreas('J01-03', [btn('Terms of Service', 120, 20)], list).some((l) => l.includes('button "Terms of Service" is 120 by 20'))).toBe(true);
    expect(checkHitAreas('J01-03', [link('Terms of Service', 120, 20), link('Privacy Policy', 90, 20)], list)).toEqual([
      'J01-03: link "Privacy Policy" is 90 by 20 pt, under 44 by 44 (BL-400)',
    ]);
  });

  it('an exception whose control reached 44 pt fails, so the list only shrinks', () => {
    const out = checkHitAreas('J01-03', [link('Terms of Service', 120, 44)], [ex('J01-03', 'link', 'Terms of Service')]);
    expect(out).toEqual(['J01-03: link "Terms of Service" now reaches 44 pt; remove its BL-400 exception']);
  });

  it('an exception whose control is gone from its step fails', () => {
    const out = checkHitAreas('J01-03', [btn('Continue', 320, 56)], [ex('J01-03', 'link', 'Terms of Service')]);
    expect(out).toEqual(['J01-03: the BL-400 exception for link "Terms of Service" matches no control on this step; remove or fix it']);
  });

  it('one entry covers a name shared by several controls while any of them is under 44', () => {
    const list = [ex('J03-04', 'button', 'Remove')];
    expect(checkHitAreas('J03-04', [btn('Remove', 32, 32), btn('Remove', 44, 44)], list)).toEqual([]);
    expect(checkHitAreas('J03-04', [btn('Remove', 44, 44), btn('Remove', 48, 48)], list)).toHaveLength(1);
  });

  it('the rule covers J01 to J20 and nothing else', () => {
    for (const id of ['J01-01', 'J09-02', 'J10-05', 'J20-02']) expect(inHitAreaScope(id)).toBe(true);
    for (const id of ['J00-open', 'J21-01', 'J25-01', 'J1-01', 'X01-01']) expect(inHitAreaScope(id)).toBe(false);
  });
});

/**
 * A small stand-in for the page, enough for measureControls: boxes in paint order, a style sheet value for
 * pointer-events per box, an inline style attribute that can override it with !important (as the browser does), and an
 * elementFromPoint that skips boxes whose pointer-events is none, as hit testing does.
 */
type Box = { left: number; top: number; width: number; height: number };
class FakeEl {
  readonly attrs = new Map<string, string>();
  parentElement: FakeEl | null = null;
  constructor(
    readonly tagName: string,
    readonly box: Box,
    attrs: Record<string, string>,
    readonly sheetPointerEvents: 'auto' | 'none',
    readonly textContent = '',
  ) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  getAttribute(n: string) {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  removeAttribute(n: string) {
    this.attrs.delete(n);
  }
  closest() {
    return null;
  }
  checkVisibility() {
    return true;
  }
  contains(o: FakeEl | null) {
    for (let p = o; p; p = p.parentElement) if (p === this) return true;
    return false;
  }
  getBoundingClientRect() {
    const b = this.box;
    return { ...b, right: b.left + b.width, bottom: b.top + b.height };
  }
  get style() {
    return {
      setProperty: (prop: string, value: string, priority?: string) =>
        this.attrs.set('style', `${this.attrs.get('style') ?? ''}${prop}: ${value}${priority ? ' !important' : ''};`),
    };
  }
  pointerEvents(): 'auto' | 'none' {
    return /pointer-events: auto !important/.test(this.attrs.get('style') ?? '') ? 'auto' : this.sheetPointerEvents;
  }
}
const ROOT_BOX: Box = { left: 0, top: 0, width: 402, height: 874 };
/** Boxes in paint order, the last on top. A box with no parent set goes straight under the page root. */
const page = (layers: FakeEl[]) => {
  const root = new FakeEl('DIV', ROOT_BOX, {}, 'auto');
  for (const l of layers) l.parentElement ??= root;
  vi.stubGlobal('window', { innerWidth: 402, innerHeight: 874 });
  vi.stubGlobal('getComputedStyle', (el: FakeEl) => ({ pointerEvents: el.pointerEvents(), overflowY: 'visible' }));
  vi.stubGlobal('document', {
    querySelectorAll: () => layers.filter((l) => l.getAttribute('role') === 'button' || l.getAttribute('role') === 'link'),
    getElementById: () => null,
    elementFromPoint: (x: number, y: number) => {
      const r = (b: Box) => x >= b.left && x < b.left + b.width && y >= b.top && y < b.top + b.height;
      return [...layers].reverse().find((l) => r(l.box) && l.pointerEvents() === 'auto') ?? root;
    },
  });
};

describe('[BL-400] measureControls measures disabled controls', () => {
  afterEach(() => vi.unstubAllGlobals());
  // react-native-web 0.21 gives a disabled Pressable pointer-events none !important on its own box.
  const disabledChip = (style?: string) =>
    new FakeEl('DIV', { left: 20, top: 100, width: 30, height: 30 }, { role: 'button', 'aria-disabled': 'true', 'aria-label': 'Small', ...(style ? { style } : {}) }, 'none');

  it('a disabled 30 by 30 button that nothing covers is measured and fails the step', () => {
    const chip = disabledChip();
    page([chip]);
    const controls = measureControls();
    expect(controls).toEqual([{ role: 'button', name: 'Small', w: 30, h: 30 }]);
    expect(checkHitAreas('J01-13', controls, [])).toEqual(['J01-13: button "Small" is 30 by 30 pt, under 44 by 44 (BL-400)']);
  });

  it('the probe leaves the style attribute as it found it', () => {
    const bare = disabledChip();
    page([bare]);
    measureControls();
    expect(bare.getAttribute('style')).toBeNull();
    const styled = disabledChip('opacity: 0.5;');
    page([styled]);
    measureControls();
    expect(styled.getAttribute('style')).toBe('opacity: 0.5;');
  });

  // The control in its own wrapper, as a Button sits in a View.
  const wrapped = (chip: FakeEl) => {
    const wrap = new FakeEl('DIV', chip.box, {}, 'auto');
    chip.parentElement = wrap;
    return wrap;
  };

  it('a disabled control under another screen is still left out', () => {
    const chip = disabledChip();
    const wrap = wrapped(chip);
    const screen = new FakeEl('DIV', ROOT_BOX, {}, 'auto');
    page([wrap, chip, screen]);
    expect(measureControls()).toEqual([]);
  });

  it('a disabled control under its own clear tap layer (no role, in its own wrapper) is measured', () => {
    const chip = disabledChip();
    const wrap = wrapped(chip);
    const layer = new FakeEl('DIV', chip.box, {}, 'auto');
    layer.parentElement = wrap;
    page([wrap, chip, layer]);
    expect(measureControls()).toEqual([{ role: 'button', name: 'Small', w: 30, h: 30 }]);
  });

  it('a disabled control under another control in its wrapper is left out (that control is measured itself)', () => {
    const chip = disabledChip();
    const wrap = wrapped(chip);
    const other = new FakeEl('DIV', chip.box, { role: 'button', 'aria-label': 'Other' }, 'auto');
    other.parentElement = wrap;
    page([wrap, chip, other]);
    expect(measureControls()).toEqual([{ role: 'button', name: 'Other', w: 30, h: 30 }]);
  });

  it('an enabled control under a clear layer in its wrapper is still left out', () => {
    const chip = new FakeEl('DIV', { left: 20, top: 100, width: 30, height: 30 }, { role: 'button', 'aria-label': 'Small' }, 'auto');
    const wrap = wrapped(chip);
    const layer = new FakeEl('DIV', chip.box, {}, 'auto');
    layer.parentElement = wrap;
    page([wrap, chip, layer]);
    expect(measureControls()).toEqual([]);
  });

  it('a control that is not disabled but takes no pointer events is left out', () => {
    const preview = new FakeEl('DIV', { left: 20, top: 100, width: 30, height: 30 }, { role: 'button', 'aria-label': 'Preview' }, 'none');
    page([preview]);
    expect(measureControls()).toEqual([]);
  });
});

describe('[BL-400] the exception list', () => {
  it('every entry names BL-400, a J01 to J20 step, and an app line that exists', () => {
    for (const e of HIT_AREA_EXCEPTIONS) {
      const where = `${e.step} ${e.role} "${e.name}"`;
      expect(e.row, where).toBe('BL-400');
      expect(inHitAreaScope(e.step), where).toBe(true);
      expect(e.name.trim(), where).not.toBe('');
      const m = /^(src\/.+\.tsx?):(\d+)$/.exec(e.source);
      expect(m, `${where}: source is "path:line" under src/`).not.toBeNull();
      expect(existsSync(join(MOBILE, m![1])), `${where}: ${m![1]} exists`).toBe(true);
      const line = read(m![1]).split('\n')[Number(m![2]) - 1] ?? '';
      expect(line, `${where}: ${e.source} draws a component`).toMatch(/<[A-Z]\w*/);
    }
  });

  it('holds no entry twice', () => {
    const keys = HIT_AREA_EXCEPTIONS.map((e) => `${e.step}|${e.role}|${e.name}`);
    expect(keys.length).toBe(new Set(keys).size);
  });
});

describe('[BL-400] the journey recorder enforces it', () => {
  const j = read('e2e-web', 'support', 'journey.ts');
  it('every in-scope step measures its controls and checks them, with no switch to turn it off', () => {
    expect(j).toMatch(/page\.evaluate\(measureControls\)/);
    expect(j).toMatch(/if \(inHitAreaScope\(meta\.id\)\)/);
    expect(j).toMatch(/expect\.soft\(\s*checkHitAreas\(meta\.id, controls, HIT_AREA_EXCEPTIONS\)/);
    const block = j.slice(j.indexOf('inHitAreaScope(meta.id)'), j.indexOf('checkHitAreas('));
    expect(block).not.toMatch(/process\.env/);
  });
});
