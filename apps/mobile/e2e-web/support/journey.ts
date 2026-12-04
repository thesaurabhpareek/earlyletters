/**
 * Test fixtures and the step recorder.
 *
 * `step(id, ...)` is how a flow says "the customer is now on this screen". It records the step (and, when
 * JOURNEY_SHOTS=1, a screenshot) into docs/release/journey/steps/<id>.json so the journey map and PDF are built from
 * what the tests really saw, never from a hand-drawn picture. A step is one of:
 *   happy    the path the product is designed around
 *   unhappy  something goes wrong or the person chooses to stop; the screen shows how the product answers
 */
import { test as base, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { parseAriaSnapshot, unnamedControls } from './a11y-tree';
import { BOOT_DIAG_PREFIX, installBootDiagnostics } from './boot-diagnostics';
import { findLeaks, runtimeFixture } from './log-canary';
import { waitForNeeds, type Need } from './saved-moment';
import { checkHitAreas, measureControls } from './hit-area';
import { HIT_AREA_EXCEPTIONS, inHitAreaScope } from './hit-area-exceptions';

export const OUT = path.resolve(__dirname, '../../../../docs/release/journey');
const SHOTS = process.env.JOURNEY_SHOTS === '1';

export type StepMeta = {
  /** Stable id, e.g. 'J01-age-gate-yes'. Sorted by this to build the flow. */
  id: string;
  /** Journey it belongs to, e.g. 'first-run'. */
  journey: string;
  kind: 'happy' | 'unhappy';
  /** What the customer sees or does, in plain words. */
  title: string;
  /** What the product does about it. */
  note?: string;
  /** The id of the step this one follows (for branches), if not simply the previous. */
  from?: string;
};

/** The `?seed=` values src/dev/store-ready.web.ts reads (each one a fictional Asha family: src/dev/asha-seed.ts). */
export type SeedKind = 'asha' | 'asha-waiting' | 'asha-quiet' | 'asha-marks' | 'asha-plus' | 'asha-hidden' | 'asha-unborn' | 'asha-drafts' | 'asha-long';

/**
 * Open the seeded build (fictional family Asha: see src/dev/asha-seed.ts). Same app, same screens, data filled in.
 * v1.0 has no usage-sharing ask (EXPO_PUBLIC_ANALYTICS=off, decision of 15 Oct 2026), so nothing covers the
 * screen. `keepConsent` is kept for the v1.1 flows, when the ask returns behind the switch.
 */
export async function seeded(page: Page, kind: SeedKind = 'asha', path = '/', opts: { keepConsent?: boolean } = {}) {
  const base = process.env.E2E_WEB_SEED_URL;
  await page.goto(`${base}/?seed=${kind}`);
  await expect(page.locator('body')).not.toBeEmpty();
  if (opts.keepConsent) {
    if (path !== '/') await page.goto(`${base}${path}${path.includes('?') ? '&' : '?'}seed=${kind}`);
    return;
  }
  if (path !== '/') await page.goto(`${base}${path}${path.includes('?') ? '&' : '?'}seed=${kind}`);
}

/**
 * Open the store build (BL-1991): the same app with the production app env, so the free letters, the Keep step that asks for
 * Plus and the Plan screen's store words are the ones a store customer sees. The other builds are alpha (Plus is not part of
 * the test there). Use it for a flow that begins with firstRun. No flow seeds a family on it (CR-240), though `?seed=` works there since CR-245.
 */
export async function onStore(page: Page) {
  await page.goto(`${process.env.E2E_WEB_STORE_URL}/`);
  await expect(page.locator('body')).not.toBeEmpty();
}

const TYPED = new WeakMap<Page, string[]>();
/** BL-415: tell the log canary a letter this journey typed, so it is searched for in the captured logs. */
export function canary(page: Page, text: string): void {
  const t = runtimeFixture(text);
  if (t) TYPED.set(page, [...(TYPED.get(page) ?? []), t]);
}

const ALLOWED_PAGE = new WeakMap<Page, RegExp[]>();
/** A step that injects a fault on purpose may expect the page to throw. */
export function allowPageError(page: Page, re: RegExp): void {
  ALLOWED_PAGE.set(page, [...(ALLOWED_PAGE.get(page) ?? []), re]);
}

const ALLOWED = new WeakMap<Page, RegExp[]>();
/** A step that deliberately shows an error state may expect the browser to log it. */
export function allowConsoleError(page: Page, re: RegExp): void {
  ALLOWED.set(page, [...(ALLOWED.get(page) ?? []), re]);
}

/**
 * `settle`: ms to wait before capturing (default 500, for entering animations). A screen that leaves on its own needs less.
 * `needs` (BL-1646): lines that must be on screen, opaque, before the text and the shot are taken, such as the saved
 * moment's chip; the step fails if they do not show within 3 s.
 */
export type Recorder = (meta: StepMeta, opts?: { settle?: number; needs?: Need[] }) => Promise<void>;

/** The lines a person can see now: not hidden, not transparent, not behind another screen. Runs in the page. */
function visibleLines(): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
    const el = n.parentElement;
    if (!t || !el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= 0 || r.left >= window.innerWidth) continue;
    // Text covered by another screen (an inactive tab is kept mounted behind the active one) is not on screen.
    const cx = r.left + r.width / 2;
    const cy = r.top + Math.min(r.height / 2, 12);
    if (cx >= 0 && cx < window.innerWidth && cy >= 0 && cy < window.innerHeight) {
      const hit = document.elementFromPoint(cx, cy);
      if (hit && !el.contains(hit) && !hit.contains(el)) continue;
    }
    out.push(t);
  }
  return out;
}

export const test = base.extend<{ record: Recorder; app: Page }>({
  // Every test opens the app fresh: a clean browser profile means a clean on-device database.
  app: async ({ page }, use) => {
    const errors: string[] = [];
    const consoleErrors: string[] = [];
    const bootDiag: string[] = [];
    const everyLog: string[] = []; // BL-415: every level, kept for the canary below
    page.on('pageerror', (e) => {
      errors.push(e.message);
      everyLog.push(`${e.message}\n${e.stack ?? ''}`);
    });
    page.on('console', (m) => {
      everyLog.push(m.text());
      if (m.text().startsWith(BOOT_DIAG_PREFIX)) bootDiag.push(m.text());
      else if (m.type() === 'error') consoleErrors.push(m.text());
    });
    // BL-464: the app hides what failed a boot (MigrationError keeps a code only); name it in the report.
    await page.addInitScript(installBootDiagnostics);
    // Screenshots are the app viewport only: no scrollbars of any kind (also after a reload).
    await page.addInitScript(() => {
      const add = () => {
        const st = document.createElement('style');
        st.textContent = '*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}*{scrollbar-width:none!important}';
        document.documentElement.appendChild(st);
      };
      if (document.documentElement) add();
      else document.addEventListener('DOMContentLoaded', add);
    });
    await page.goto('/');
    await use(page);
    const allowedPage = ALLOWED_PAGE.get(page) ?? [];
    expect(
      errors.filter((m) => !allowedPage.some((re) => re.test(m))),
      // The diagnostics are only read on a failure, so a passing run says nothing extra.
      `uncaught page errors${bootDiag.length ? `; what the page saw before it (BL-464): ${[...new Set(bootDiag)].join(' | ')}` : ''}`,
    ).toEqual([]);
    // BL-415: no entry text, transcript or child name in any log line. No allow-list on purpose.
    expect(
      findLeaks(everyLog, TYPED.get(page) ?? []).map((l) => `${l.label}@line${l.line}`), // labels only: never the text
      'a console line or page error held the child name or a letter (LEGAL-REQ-014): fix the logging, never this check',
    ).toEqual([]);
    const allowed = ALLOWED.get(page) ?? [];
    expect(
      consoleErrors.filter((m) => !allowed.some((re) => re.test(m))),
      'console errors (allow one with allowConsoleError() only when the step is deliberately an error state)',
    ).toEqual([]);
  },
  record: async ({ page }, use) => {
    await use(async (meta, opts) => {
      const dir = path.join(OUT, 'steps');
      fs.mkdirSync(dir, { recursive: true });
      await page.waitForTimeout(opts?.settle ?? 500); // let the entering animation settle
      // Only text a person can see (visibleLines). Needed lines (BL-1646) are waited for first, so a chip still fading in is in.
      await waitForNeeds(() => page.evaluate(visibleLines), opts?.needs ?? [], {
        now: Date.now,
        sleep: (ms) => page.waitForTimeout(ms),
        timeoutMs: 3000,
        everyMs: 50,
      });
      const lines = await page.evaluate(visibleLines);
      const text = lines.join(' ').slice(0, 6000);
      // Safe-area insets the app applies (CSS env(); 0 in a desktop browser) next to the iPhone 17 Pro nominal values.
      const measured = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;left:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);visibility:hidden';
        document.body.appendChild(probe);
        const cs = getComputedStyle(probe);
        const r = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
        probe.remove();
        return r;
      });
      // The tallest scrolling area decides whether this screen scrolls (then a full-length capture is taken too).
      const extra = await page.evaluate(() => {
        let best = 0;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
          const oy = getComputedStyle(el).overflowY;
          if ((oy === 'auto' || oy === 'scroll') && el.clientHeight > 200) best = Math.max(best, el.scrollHeight - el.clientHeight);
        }
        return best;
      });
      const shot = SHOTS ? `screens/${meta.id}.png` : undefined;
      let full: string | undefined;
      if (shot) {
        fs.mkdirSync(path.join(OUT, 'screens'), { recursive: true });
        await page.screenshot({ path: path.join(OUT, shot) });
        if (extra > 8) {
          const vp = page.viewportSize()!;
          full = `screens/${meta.id}-full.png`;
          await page.setViewportSize({ width: vp.width, height: vp.height + extra + 8 });
          await page.waitForTimeout(400);
          await page.screenshot({ path: path.join(OUT, full) });
          await page.setViewportSize(vp);
          await page.waitForTimeout(300);
        }
      }
      // BL-409: what a screen reader is given (role, name, order), from the browser's accessibility tree. An unnamed
      // control is always recorded; it fails the step only when A11Y_STRICT=1 (the proposed AX5 evidence job).
      const tree = parseAriaSnapshot(await page.locator('body').ariaSnapshot().catch(() => ''));
      const unnamed = unnamedControls(tree);
      const json = {
        ...meta,
        a11y: { tree, unnamed },
        shot,
        full,
        route: new URL(page.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ':id'),
        viewport: page.viewportSize(),
        // What the web build applies (0 in a browser) and what an iPhone 17 Pro applies natively; the frame must not cover content inside these.
        safeArea: { appliedOnWeb: measured, iphone17ProNominal: { top: 62, bottom: 34 } },
        scrolls: extra > 8,
        text,
        lines,
      };
      fs.writeFileSync(path.join(dir, `${meta.id}.json`), JSON.stringify(json, null, 2) + '\n');
      // BL-400: every role=button and role=link on a J01 to J20 step is at least 44 by 44 pt (hit-area.ts says why the
      // DOM box is the measure). Soft, so one run lists every small control; the test still fails. No switch turns it off.
      if (inHitAreaScope(meta.id)) {
        const controls = await page.evaluate(measureControls);
        expect.soft(
          checkHitAreas(meta.id, controls, HIT_AREA_EXCEPTIONS),
          `${meta.id}: a button or link under 44 by 44 pt (BL-400). Grow it in the app; never add an exception to pass`,
        ).toEqual([]);
      }
      if (process.env.A11Y_STRICT === '1') expect(unnamed, `${meta.id}: a control with no accessible name (BL-409); give it an accessibilityLabel`).toEqual([]);
    });
  },
});

export { expect };
