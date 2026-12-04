// BL-430 (FU-4b, PROPOSED words): when the Plus plans cannot load from the App Store, the screen has its own calm
// state with a retry. These tests pin the shape the screen builds against and the D-082/D-083 rules the words obey:
// no price, no trial, no count, no dashes, short enough for a title and a one-sentence body.
import { describe, expect, it } from 'vitest';
import { en } from '../src';
import { billingCopy } from '../src/features';

const group = billingCopy.plansNotLoaded;
const lines = Object.values(group) as string[];

describe('BL-430 Plus plans that did not load', () => {
  it('has a title, a body and a retry button, and nothing else', () => {
    expect(Object.keys(group).sort()).toEqual(['body', 'retryButton', 'title']);
    for (const line of lines) expect(line.trim().length).toBeGreaterThan(0);
  });

  it('reuses the app-wide Try again label instead of new words', () => {
    expect(group.retryButton).toBe(en.common.tryAgainButton);
  });

  it('is its own state, not the not-available or restore-failed line', () => {
    expect(group.body).not.toBe(billingCopy.gate.unavailable);
    expect(group.body).not.toBe(billingCopy.plan.restoreFailed);
    expect(group.title).not.toBe(billingCopy.gate.unavailable);
  });

  it('names no cause it cannot know, and says reading, playing and export stay open (D-082)', () => {
    expect(group.body).not.toMatch(/reach|network|offline|connect|App Store|server/i);
    expect(group.body).toMatch(/read, play and export/);
  });

  it('never states a price, a trial or a count (D-083)', () => {
    for (const line of lines) {
      expect(line).not.toMatch(/[$£€₹]|\d/);
      expect(line).not.toMatch(/\btrial\b/i);
      expect(line).not.toMatch(/free months?/i);
      expect(line).not.toMatch(/\b(left|remaining)\b/i);
      expect(line).not.toMatch(/we will email/i);
    }
  });

  it('uses no dashes, curly quotes, ellipsis characters or emoji', () => {
    for (const line of lines) {
      expect(line).not.toMatch(/[–—‘’“”…]/);
      expect(line).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('keeps the title short with no full stop, and the body to one sentence', () => {
    expect(group.title.length).toBeLessThanOrEqual(40);
    expect(group.title).not.toMatch(/\.$/);
    expect(group.body.length).toBeLessThanOrEqual(120);
    expect(group.body.match(/[.!?]/g)).toHaveLength(1);
    expect(group.body.endsWith('.')).toBe(true);
    expect(group.retryButton.split(' ').length).toBeLessThanOrEqual(3);
  });

  it('avoids the house error tells (WRITING-GUIDE section 8)', () => {
    for (const line of lines) {
      expect(line).not.toMatch(/something went wrong|oops|unable to|failed|please|\bsafe\b|\bwe\b/i);
    }
  });
});
