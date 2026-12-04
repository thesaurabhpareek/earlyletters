/**
 * TEMPORARY diagnostic for BL-2008 (removed before merge): why "I answered by mistake" leaves the stop screen in J02.
 * It walks J02 up to the click, then prints what the page did: the pointer and click events and their targets, whether
 * the button carries a React click handler, the gate screen's own state (view) and its decision prop read from the
 * React fiber, and what was added to or removed from the page after the click.
 */
import type { Page } from '@playwright/test';
import { btn } from './support/app';
import { expect, test } from './support/journey';

type Probe = { t: number; what: string };

async function install(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __why: { t: number; what: string }[] };
    w.__why = [];
    const t0 = performance.now();
    const log = (what: string) => w.__why.push({ t: Math.round(performance.now() - t0), what });
    const ids = (el: Element | null) => {
      const out: string[] = [];
      for (let n = el; n && out.length < 6; n = n.parentElement) {
        const id = n.getAttribute('data-testid');
        if (id) out.push(id);
      }
      return out.join('<') || el?.tagName || 'none';
    };
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'scroll']) {
      window.addEventListener(
        type,
        (e) => log(`${type} target=${ids(e.target as Element)} prevented=${e.defaultPrevented}`),
        { capture: true },
      );
      window.addEventListener(type, (e) => log(`${type} (bubble) prevented=${e.defaultPrevented} stopped-before-window=no`), { capture: false });
    }
    const mo = new MutationObserver((list) => {
      for (const m of list) {
        m.removedNodes.forEach((n) => {
          if (n instanceof Element && (n.matches('[data-testid="gate.stop"]') || n.querySelector('[data-testid="gate.stop"]'))) log('gate.stop removed');
        });
        m.addedNodes.forEach((n) => {
          if (n instanceof Element && (n.matches('[data-testid="gate.stop"]') || n.querySelector('[data-testid="gate.stop"]'))) log('gate.stop added');
          if (n instanceof Element && /Are you 18 or older/.test(n.textContent ?? '')) log('question added');
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  });
}

/** The gate screen's state, read from React's fiber on the way-back button. */
const fiberState = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="gate.stop.mistake"]');
    if (!el) return 'no button';
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    const propsKey = Object.keys(el).find((k) => k.startsWith('__reactProps'));
    const props = propsKey ? (el as unknown as Record<string, Record<string, unknown>>)[propsKey] : {};
    let f = key ? (el as unknown as Record<string, { return: unknown; memoizedProps: Record<string, unknown>; memoizedState: unknown }>)[key] : null;
    let hops = 0;
    while (f && !(f.memoizedProps && 'decision' in f.memoizedProps && 'refresh' in f.memoizedProps)) {
      f = f.return as typeof f;
      hops++;
    }
    if (!f) return `no gate fiber; button props: ${Object.keys(props).join(',')}`;
    const hooks: string[] = [];
    let h = f.memoizedState as { memoizedState: unknown; next: unknown } | null;
    for (let i = 0; h && i < 6; i++, h = h.next as typeof h) {
      const v = h.memoizedState;
      hooks.push(typeof v === 'object' && v !== null ? (Array.isArray(v) ? 'array' : 'object') : String(v));
    }
    const all = document.querySelectorAll('[data-testid="gate.stop.mistake"]').length;
    return `decision=${String(f.memoizedProps.decision)} hooks=[${hooks.join(',')}] hops=${hops} buttons=${all} onClick=${typeof props.onClick} disabled=${String(props['aria-disabled'] ?? props.disabled)}`;
  });

const dump = async (page: Page, label: string) => {
  const rows = await page.evaluate(() => (window as unknown as { __why: { t: number; what: string }[] }).__why);
  console.log(`[J02-why] ${label}\n${rows.map((r) => `  +${r.t}ms ${r.what}`).join('\n')}`);
};

test('[J02-why] the click on "I answered by mistake", traced', async ({ app }) => {
  const errors: string[] = [];
  app.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  app.on('console', (m) => errors.push(`console.${m.type()}: ${m.text().slice(0, 300)}`));
  await app.getByRole('radio', { name: 'No' }).click();
  await btn(app, 'Continue').click();
  await expect(app.getByRole('heading', { name: /is currently for adults 18 and over$/ })).toBeVisible();
  await app.clock.install();
  await app.reload();
  await expect(app.getByText(/adults 18 and over/).first()).toBeVisible();
  await app.waitForTimeout(1500);
  await app.clock.fastForward('25:00:00');
  await expect(btn(app, /by mistake/i)).toBeVisible();
  await app.waitForTimeout(1000);
  console.log(`[J02-why] before click: ${await fiberState(app)}`);
  await install(app);
  await btn(app, /by mistake/i).click();
  for (const ms of [50, 300, 1000, 3000]) {
    await app.waitForTimeout(ms);
    const stop = await app.getByTestId('gate.stop').count();
    const q = await app.getByText('Are you 18 or older?').count();
    console.log(`[J02-why] after click (+${ms}): gate.stop=${stop} question=${q} ${await fiberState(app)}`);
  }
  await dump(app, 'events');
  console.log(`[J02-why] page said:\n${errors.join('\n') || '(nothing)'}`);
  // A second, keyboard press of the same button, in case the pointer path is the one that is lost.
  if ((await app.getByTestId('gate.stop').count()) > 0) {
    await install(app);
    await btn(app, /by mistake/i).focus();
    await app.keyboard.press('Enter');
    await app.waitForTimeout(1000);
    console.log(`[J02-why] after Enter: gate.stop=${await app.getByTestId('gate.stop').count()} question=${await app.getByText('Are you 18 or older?').count()} ${await fiberState(app)}`);
    await dump(app, 'events after Enter');
  }
  expect(true).toBe(true);
});

test('[J02-why] the same click, 3 s after the jump', async ({ app }) => {
  await app.getByRole('radio', { name: 'No' }).click();
  await btn(app, 'Continue').click();
  await expect(app.getByRole('heading', { name: /is currently for adults 18 and over$/ })).toBeVisible();
  await app.clock.install();
  await app.reload();
  await expect(app.getByText(/adults 18 and over/).first()).toBeVisible();
  await app.waitForTimeout(1500);
  await app.clock.fastForward('25:00:00');
  await expect(btn(app, /by mistake/i)).toBeVisible();
  await app.waitForTimeout(3000);
  console.log(`[J02-why/2] before click, 3 s after the jump: ${await fiberState(app)}`);
  await btn(app, /by mistake/i).click();
  await app.waitForTimeout(2000);
  console.log(`[J02-why/2] after click: gate.stop=${await app.getByTestId('gate.stop').count()} question=${await app.getByText('Are you 18 or older?').count()} ${await fiberState(app)}`);
  expect(true).toBe(true);
});
