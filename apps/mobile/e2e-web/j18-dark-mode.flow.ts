import type { Page } from '@playwright/test';
import { tokens } from '@scribe/design-tokens';
import { btn, expectMonthCount, firstRun, journey, monthOpener, selectedTab, tab } from './support/app';
import { auditInPage, auditScreen } from './support/dark-contrast';
import { KNOWN_MISSES, MAX_KNOWN_MISSES, type Route } from './support/dark-contrast-known';
import { expect, onStore, seeded, test } from './support/journey';

/**
 * The theme really is dark: the colour behind the middle of the screen is the dark paper (#161412), not the light one
 * (#FBF8F3). The first background found walking up from the element there, so a card or a sheet counts as well as the page.
 * Polled, because a screen that has just arrived may still be fading in. No background found counts as not dark (1).
 */
async function expectDark(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          for (let el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight * 0.6); el; el = el.parentElement) {
            const m = getComputedStyle(el).backgroundColor.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
            if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
          }
          return 1;
        }),
      { message: 'the screen is dark (luminance behind its middle, 0 to 1)', timeout: 5000 },
    )
    .toBeLessThan(0.25);
}

/** The first opaque background at or above the element, as #RRGGBB (upper case), or null. Runs in the page. */
function paintedHex(el: Element): string | null {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const m = getComputedStyle(e).backgroundColor.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
    if (m && (m[4] === undefined || Number(m[4]) >= 1)) return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0').toUpperCase()).join('');
  }
  return null;
}

/** The dark surfaces a bar may be painted with (packages/design-tokens, dark palette). */
const DARK_SURFACES: string[] = [tokens.dark.bg, tokens.dark.surface, tokens.dark.surfaceRaised];

/**
 * BL-394, in dark on this route: text at least 4.5:1, icons and controls at least 3:1, measured from the rendered page
 * through the whole screen (support/dark-contrast.ts says how). A miss passes only while it is listed for this route in
 * support/dark-contrast-known.ts, and a listed miss that no longer shows fails too, so the list only shrinks. Polled,
 * because a screen that has just arrived may still be fading in. On a tab, the tab bar is painted with a dark surface.
 */
async function expectDarkContrast(page: Page, route: Route, opts: { tabBar?: boolean } = {}) {
  const known = KNOWN_MISSES.filter((k) => k.route === route);
  let last = { checked: 0, edges: [] as string[] };
  await expect
    .poll(
      async () => {
        const a = await auditScreen(page);
        last = { checked: a.checked.text + a.checked.icon + a.checked.control, edges: a.edges };
        return [
          ...a.unmeasured.map((u) => `not measurable: ${u}`),
          ...a.misses
            .filter((m) => !known.some((k) => k.kind === m.kind && k.element === m.element))
            .map((m) => `new miss: ${m.element} ${m.ratio}:1, needs ${m.need}:1 (${m.fg} on ${m.bg})`),
          ...known
            .filter((k) => !a.misses.some((m) => m.kind === k.kind && m.element === k.element))
            .map((k) => `passes now or left the route, delete it from dark-contrast-known.ts: ${k.element} (${k.app})`),
        ];
      },
      { message: `${route} in dark: every text 4.5:1, every icon and control 3:1, apart from the listed BL-394 misses`, timeout: 15_000 },
    )
    .toEqual([]);
  expect(last.checked, `${route}: the audit found nothing to measure`).toBeGreaterThan(0);
  if (last.edges.length) test.info().annotations.push({ type: `BL-394 edges below 3:1 on ${route} (not misses)`, description: last.edges.join('; ') });
  if (opts.tabBar) {
    const bar = await page.locator('[role=tablist]').first().evaluate(paintedHex);
    expect(DARK_SURFACES, `${route}: the tab bar is painted ${bar}, not a dark surface`).toContain(bar);
  }
}

/** The colour the Appearance screen is painted with: behind its "Reading size" section title. */
const appearanceBg = (page: Page) => page.getByText('Reading size', { exact: true }).evaluate(paintedHex);

test('[J18] dark mode: the same screens at night', async ({ app, record }) => {
  // The known list is shrink-only, and every entry names its row and the app line that paints it.
  expect(KNOWN_MISSES.length, 'lower MAX_KNOWN_MISSES when an entry leaves').toBe(MAX_KNOWN_MISSES);
  for (const k of KNOWN_MISSES) {
    expect(k.row).toBe('BL-394');
    expect(k.app).toMatch(/^src\/.+\.tsx?:\d+$/);
  }

  const step = journey(record, 'J18', 'dark-mode', 1, 'J16-03');
  await seeded(app, 'asha', '/settings/appearance');
  // The audit's ratio is the WCAG formula of packages/design-tokens: dark text on the dark page is 15.66:1 there (tokens.ts).
  const probe = await app.evaluate(auditInPage, [tokens.dark.text, tokens.dark.bg] as [string, string]);
  expect(probe.probe).toBeCloseTo(15.66, 1);
  await app.getByText('Dark', { exact: true }).click();
  await app.waitForTimeout(600);
  await expectDark(app);
  await expect.poll(() => appearanceBg(app), { message: 'Appearance takes the dark page when Dark is chosen' }).toBe(tokens.dark.bg);
  // The audit is not blind: a light-mode muted line put on the dark page, and a slider that draws nothing, are found as
  // misses, then taken away again.
  await app.evaluate(
    ([fg, bg]) => {
      const d = document.createElement('div');
      d.id = 'bl394-probe';
      d.textContent = 'BL-394 probe';
      d.style.cssText = `position:fixed;top:45%;left:24px;z-index:2147483647;padding:8px;background:${bg};color:${fg}`;
      document.body.appendChild(d);
      // And a slider that draws nothing (a scrub whose track went): invisible is a miss at 1:1, not a skip.
      const s = document.createElement('div');
      s.id = 'bl394-slider-probe';
      s.setAttribute('role', 'slider');
      s.setAttribute('data-testid', 'bl394.slider-probe');
      s.style.cssText = 'position:fixed;top:60%;left:24px;width:200px;height:44px;z-index:2147483647';
      document.body.appendChild(s);
      // And a checkbox whose only icon paints nothing: an unpainted svg does not identify it (Review A on #2365).
      const c = document.createElement('div');
      c.id = 'bl394-check-probe';
      c.setAttribute('role', 'checkbox');
      c.setAttribute('data-testid', 'bl394.check-probe');
      c.style.cssText = 'position:fixed;top:70%;left:24px;width:44px;height:44px;z-index:2147483647';
      c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 12l5 5L20 6" fill="none" stroke="none"/></svg>';
      document.body.appendChild(c);
    },
    [tokens.light.textMuted, tokens.dark.bg],
  );
  const caught = await app.evaluate(auditInPage, null);
  await app.evaluate(() => ['bl394-probe', 'bl394-slider-probe', 'bl394-check-probe'].forEach((id) => document.getElementById(id)?.remove()));
  expect(caught.misses.map((m) => m.element)).toContain('text "BL-394 probe"');
  expect(caught.misses.find((m) => m.element === 'control slider "bl394.slider-probe"')?.ratio).toBe(1);
  expect(caught.misses.find((m) => m.element === 'control checkbox "bl394.check-probe"')?.ratio).toBe(1);
  await expectDarkContrast(app, 'Appearance');
  await step('happy', 'Appearance: Dark', 'Theme is per phone: Match this phone, Light or Dark. Choosing Dark re-themes every screen at once, and the reading-size sample under it, the person\'s own newest words, takes the dark page too.');

  // A reload keeps the choice: the seeded family is back, and the screens are still dark.
  await app.goto(`${process.env.E2E_WEB_SEED_URL}/?seed=asha`);
  await expect(btn(app, 'Speak')).toBeVisible();
  await expect(app.getByLabel(/^Asha, [67] months/)).toBeVisible();
  await expect(app.getByText('Read it back', { exact: true })).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Tonight', { tabBar: true });
  await step('happy', 'Tonight, dark', 'Tonight at night: the dateline, the one question in the letter face, Speak and Type, and the card for the recording waiting on Review with "Read it back". (Seeded fictional family Asha.)');

  await tab(app, 'Book').click();
  await expect(selectedTab(app, 'Book')).toBeVisible();
  // "This month, " in front in some runs, when the seeded child is in Month 6 itself (see j09; keep the alternation).
  await expect(monthOpener(app, 6)).toBeVisible();
  // BL-2011: the same count as J09b, so the dark Book is proved to show the same data, not only the dark page.
  await expectMonthCount(app, 6, '2 letters, from Mama');
  await expectDark(app);
  await expectDarkContrast(app, 'Book', { tabBar: true });
  await step('happy', 'Book, dark', 'The Book at night: each month opened by its kicker, numeral and dates, with the letters as cards under it, on the dark page. (Seeded fictional family Asha.)');

  await app.getByText(/rained all morning/).first().click();
  await expect(app.getByTestId('player.pill')).toBeVisible();
  await expect(app.getByText('Spoken, with small fixes. Recording kept on this phone.')).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Letter');
  await step('happy', 'A letter, dark', 'The letter page at night: the words in the letter face, signed "From Mama", the pill player ("Hear Mama" and its length), the provenance line and the actions.');

  await app.goBack();
  await tab(app, 'Home').click();
  await expect(btn(app, 'Speak')).toBeVisible();
  await app.getByText('Read it back', { exact: true }).click();
  await expect(app.getByRole('heading', { name: 'Read it back' })).toBeVisible();
  await expect(app.getByTestId('review.sheet')).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Review');
  await step('happy', 'Review, dark', 'Review at night: the first-time note, the letter on its sheet with each small fix marked in the words (taken-out words struck through), the two views, the row of small fixes, and "Add to Asha\'s book".');

  await btn(app, 'Close').click();
  await expect(btn(app, 'Speak')).toBeVisible();

  // BL-394: Settings and Plan at night, with their own numbers (07, 08), so the ids above and Listening's 06 stay as they were.
  const more = journey(record, 'J18', 'dark-mode', 7, 'J18-05');
  await tab(app, 'Me').click();
  await expect(selectedTab(app, 'Me')).toBeVisible();
  await expect(app.getByTestId('settings.plan')).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Settings', { tabBar: true });
  await more('happy', 'Settings, dark', 'Settings, the Me tab, at night: the header card, the Plan row under it, the groups of rows with their icons, About and the sign-off, on the dark page above the dark tab bar.');

  await app.getByTestId('settings.plan').click();
  await expect(app.getByTestId('plan.alpha').getByText(/Plus is not part of this test\./)).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Plan');
  await more('happy', 'Plan, dark', 'Plan at night in the test build: the Plus section says Plus is not part of this test, and every letter is free while you test.');

  // The Appearance screen follows the choice at once: Light, then Dark, then Match this phone with the phone in each theme.
  await app.goBack();
  await app.getByText('Appearance', { exact: true }).first().click();
  await expect(app.getByText('Reading size', { exact: true })).toBeVisible();
  await app.getByText('Light', { exact: true }).click();
  await expect.poll(() => appearanceBg(app), { message: 'Appearance takes the light page when Light is chosen' }).toBe(tokens.light.bg);
  await app.getByText('Dark', { exact: true }).click();
  await expect.poll(() => appearanceBg(app), { message: 'Appearance takes the dark page when Dark is chosen' }).toBe(tokens.dark.bg);
  await app.emulateMedia({ colorScheme: 'dark' });
  await app.getByText('Match this phone', { exact: true }).click();
  await expect.poll(() => appearanceBg(app), { message: 'Match this phone, the phone in dark: the dark page' }).toBe(tokens.dark.bg);
  await app.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => appearanceBg(app), { message: 'Match this phone, the phone turns light: the light page' }).toBe(tokens.light.bg);
  await app.getByText('Dark', { exact: true }).click();
  await expect.poll(() => appearanceBg(app), { message: 'Appearance takes the dark page when Dark is chosen again' }).toBe(tokens.dark.bg);
  await app.goBack();

  await tab(app, 'Home').click();
  await expect(btn(app, 'Speak')).toBeVisible();
  await btn(app, /^Speak/).click();
  await expect(app.getByText('Listening.')).toBeVisible();
  await app.waitForTimeout(1500);
  await expectDark(app);
  await expectDarkContrast(app, 'Listening');
  await step('happy', 'Listening, dark', 'The listening screen at night. (Fake microphone tone on web.)');
});

test('[J18] dark mode: the Plan screen of the store app at night', async ({ app, record }) => {
  const step = journey(record, 'J18', 'dark-mode', 9, 'J12-01');
  // The store build (BL-1991): only the production app env shows the Plan screen's store words. No flow seeds it (CR-240).
  await onStore(app);
  await firstRun(app);
  await app.goto(`${process.env.E2E_WEB_STORE_URL}/settings/appearance`); // the phone keeps its book across the reload
  await app.getByText('Dark', { exact: true }).click();
  await expect.poll(() => appearanceBg(app), { message: 'Appearance takes the dark page when Dark is chosen' }).toBe(tokens.dark.bg);
  await app.goto(`${process.env.E2E_WEB_STORE_URL}/settings`);
  await app.getByTestId('settings.plan').click();
  await expect(app.getByText('Restore purchases')).toBeVisible();
  await expect(app.getByText('Plus is not available on this device yet.')).toBeVisible();
  await expectDark(app);
  await expectDarkContrast(app, 'Plan (store)');
  await step('happy', 'Plan, dark (store app)', 'The store app\'s Plan screen at night: the Plus section with the line that Plus is not available on this device yet (no StoreKit on the web), its footer, Restore purchases and the payment line, on the dark page.');
});
