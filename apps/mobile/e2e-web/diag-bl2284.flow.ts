import { expect, test } from './support/journey';

/**
 * DIAGNOSTIC ONLY for BL-2284 (never merged). Opens the store build on develop with ?seed=asha and with no query,
 * keeps a trace and a screenshot of each, and prints the page text and every console error or warning.
 * The last test fails on purpose so the workflow uploads the traces (it uploads only on failure).
 */
test.use({ trace: 'on' });

const run = async (app: import('@playwright/test').Page, label: string, url: string, path: string) => {
  const errs: string[] = [];
  app.on('pageerror', (e) => errs.push(`pageerror: ${e.name}: ${e.message}`));
  app.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errs.push(`console.${m.type()}: ${m.text().slice(0, 1500)}`);
  });
  await app.goto(url);
  await app.waitForTimeout(8000);
  await app.screenshot({ path, fullPage: true });
  const text = await app.locator('body').innerText().catch((e) => `innerText failed: ${e}`);
  const fault = /This page didn.t open/.test(text);
  console.log(`[DIAG ${label}] url=${app.url()}\n[DIAG ${label}] root error page=${fault}\n[DIAG ${label}] text=${text.replace(/\s+/g, ' ').slice(0, 400)}\n[DIAG ${label}] errors (${errs.length}):\n${errs.join('\n---\n')}\n[DIAG ${label}] end`);
};

test('[DIAG BL-2284] store build ?seed=asha', async ({ app }, info) => {
  await run(app, 'store-asha', `${process.env.E2E_WEB_STORE_URL}/?seed=asha`, info.outputPath('store-asha.png'));
});

test('[DIAG BL-2284] store build, no query', async ({ app }, info) => {
  await run(app, 'store-none', `${process.env.E2E_WEB_STORE_URL}/`, info.outputPath('store-none.png'));
});

test('[DIAG BL-2284] fails on purpose so the traces upload', () => {
  expect('upload the traces').toBe('this marker always fails');
});
