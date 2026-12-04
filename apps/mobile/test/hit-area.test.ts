/// <reference types="node" />
/**
 * BL-400 (LEGAL-REQ-051, Definition of Done 9): the journey run fails when a role=button or role=link on a J01 to J20
 * step is under 44 by 44 pt. The rules are pure (e2e-web/support/hit-area.ts), so they run here; the browser run is
 * e2e-web (journey.ts `record`). The exception list may only shrink: each entry names BL-400 and the app line to fix.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HIT_AREA_EXCEPTIONS, inHitAreaScope } from '../e2e-web/support/hit-area-exceptions';
import { checkHitAreas, isUnderFloor, MIN_HIT_PT, type HitAreaException, type MeasuredControl } from '../e2e-web/support/hit-area';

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
