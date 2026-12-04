import type { Page } from '@playwright/test';
import { agreeBox, btn, journey } from './support/app';
import { expect, test } from './support/journey';

/** The way back is still waiting: the button or a parent of it is fully transparent or ignores touches. */
const waiting = (page: Page) =>
  page.getByTestId('gate.stop.mistake').evaluate((el) => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (c.pointerEvents === 'none' || Number(c.opacity) === 0) return true;
    }
    return false;
  });

/** What the page reported, so a red run says why instead of only "not visible" (BL-1991). The fixture still checks these at the end. */
function watch(page: Page) {
  const seen: string[] = [];
  page.on('pageerror', (e) => seen.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') seen.push(`console.error: ${m.text()}`);
  });
  return (what: string) => `${what}\npage reported ${seen.length} error(s):\n${seen.join('\n') || '(none)'}`;
}

test('[J02] under 18: the calm stop, the 24 hour wait, the way back', async ({ app, record }) => {
  // BL-2008: the page clock starts 26 hours before now, so the No is stored a day back; later the clock is set to now and the
  // stop screen's own once-a-minute check finds the day over, as on a phone left open. A single 25 hour
  // clock.fastForward is not used: after that jump the way back showed but its press kept the stop screen (web journeys
  // runs on #2264, 4 Dec 2026), while the same press after setSystemTime and runFor returned the question. The screen's
  // own rule is pinned in test/age-gate-way-back.test.ts.
  const now = Date.now();
  await app.clock.install({ time: now - 26 * 60 * 60 * 1000 });
  await app.reload();
  const why = watch(app);
  const step = journey(record, 'J02', 'under-18', 1, 'J01-01');
  await app.getByRole('radio', { name: 'No' }).click();
  await step('unhappy', 'No is chosen', 'The person says they are under 18. The agreement box stays unticked: No goes to the stop whatever it says, and nothing about it is stored. The room does not change: the same light, the same mark.');
  await btn(app, 'Continue').click();
  // S02: one line, a title, where the question was. Nothing else: no thank-you, no note, no way forward yet.
  await expect(app.getByRole('heading', { name: /is currently for adults 18 and over$/ })).toBeVisible();
  await expect(app.getByText('Thank you for telling us.')).toHaveCount(0);
  await expect(app.getByText('Nothing you entered has been kept.')).toHaveCount(0);
  // BL-420: the way-back slot is always laid out so the heading never moves, so its button is in the page from the start. Until
  // the day has passed it is see-through and takes no touch (the slot's own styles), which is what a person meets.
  await expect.poll(() => waiting(app)).toBe(true);
  await step('unhappy', 'The stop screen', 'One line in the same lit room: the app is currently for adults 18 and over. No way to continue or go back. No child, letter or recording exists; only the time of the No is stored.');

  // A restart changes nothing for 24 hours.
  await app.reload();
  await expect(btn(app, 'Continue')).toHaveCount(0);
  await expect(app.getByRole('heading', { name: /is currently for adults 18 and over$/ })).toBeVisible();
  await step('unhappy', 'Reopening the app: still stopped', 'Relaunching shows the same stop line. The answer cannot be retried by restarting.');

  // A day later: the page clock moves to now (26 hours after the stored No) and the screen's minute check runs.
  await app.clock.setSystemTime(now);
  await app.clock.runFor('01:05');
  try {
    await expect.poll(() => waiting(app)).toBe(false);
  } catch (e) {
    const mistake = app.getByTestId('gate.stop.mistake');
    const state = await mistake
      .evaluate((el) => ({ ariaHidden: el.closest('[aria-hidden]')?.getAttribute('aria-hidden') ?? null, pointerEvents: getComputedStyle(el).pointerEvents, opacity: getComputedStyle(el).opacity }))
      .catch((err: Error) => `unreadable: ${err.message}`);
    throw new Error(why(`the way back stayed waiting after the day passed; gate.stop.mistake state ${JSON.stringify(state)}\n${(e as Error).message}`));
  }
  await expect(btn(app, /by mistake/i), why('the "I answered by mistake" button is not visible after the day passed')).toBeVisible();
  expect(await app.getByTestId('gate.stop.mistake').getAttribute('aria-hidden'), 'the way back is hidden from assistive tech').not.toBe('true');
  await step('unhappy', 'After 24 hours: "I answered by mistake"', 'Only once a day has passed does the stop screen offer a way back, one quiet pill under the line. (The page clock moved to 26 hours after the No and the screen\'s own minute check ran; the logic is the app\'s own.)');
  await btn(app, /by mistake/i).click();
  await expect(app.getByTestId('gate.stop'), why('the stop screen is still showing after "I answered by mistake"')).toHaveCount(0);
  await expect(app.getByText('Are you 18 or older?'), why('the question did not return after "I answered by mistake"')).toBeVisible();
  await expect(app.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await expect(app.getByRole('radio', { name: 'No' })).not.toBeChecked();
  await expect(agreeBox(app)).not.toBeChecked();
  await step('happy', 'The question again, nothing preselected', 'The age question returns, empty, and the person can answer again.');
});

// The return path that does not depend on a timer firing in the open page: the stored time of the No is read again at
// boot, a day has passed on the page clock, so a relaunch asks the question directly (decideGate: 'ask').
test('[J02] under 18: after 24 hours a relaunch asks the question directly', async ({ app }) => {
  const why = watch(app);
  await app.getByRole('radio', { name: 'No' }).click();
  await btn(app, 'Continue').click();
  await expect(app.getByRole('heading', { name: /is currently for adults 18 and over$/ })).toBeVisible();
  await app.clock.install();
  await app.reload();
  await expect(app.getByText(/adults 18 and over/).first()).toBeVisible();
  await app.clock.fastForward('25:00:00');
  await app.reload();
  await expect(app.getByText('Are you 18 or older?'), why('after 25 hours and a reload the question did not appear')).toBeVisible();
  await expect(app.getByTestId('gate.stop')).toHaveCount(0);
  await expect(app.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await expect(app.getByRole('radio', { name: 'No' })).not.toBeChecked();
});
