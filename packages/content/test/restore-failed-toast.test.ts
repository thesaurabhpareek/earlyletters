/**
 * FU-4a, ruling CDesO-60 (docs/agents/exec/RULINGS.md): when Undo on a just-deleted letter is refused and the phone
 * cannot say why (the book was closed as deleted, or no row for the letter is on this phone), the toast claims only
 * what did not happen. `server_state = 'deleted'` does not tell an account deletion (which a cancel can undo) from a
 * book deleted on another phone, so any reason, or a promise about Recently deleted, could be false. The toast's one
 * action reuses `settingsHome.helpValue`; this file pins that the label is still the shipped Help label.
 * Unblocks the mobile wiring (BL-2255).
 */
import { describe, expect, it } from 'vitest';
import { en } from '../src';

const del = en.settings.delete;

describe('[CDesO-60] the toast for an Undo the phone could not restore', () => {
  it('is the approved line, word for word', () => {
    expect(del.restoreFailedToast).toBe("That letter wasn't restored.");
  });

  it('is not the left-book toast, which is true only in a left book', () => {
    expect(del.restoreFailedToast).not.toBe(del.restoreRefusedToast);
    expect(del.restoreRefusedToast).toBe("That letter wasn't restored. Its book is one you left.");
  });

  it('gives no reason and no place, because the phone cannot know why', () => {
    expect(del.restoreFailedToast).not.toMatch(
      /\b(deleted|left|recently deleted|erased|removed|gone|lost|closed|account|because|its book|still|in the book)\b/i,
    );
    // One sentence: what did not happen, and nothing after it.
    expect(del.restoreFailedToast.match(/[.!?]/g)).toHaveLength(1);
  });

  it('the action reuses the shipped Help label, so no new key is needed for the button', () => {
    expect(en.settingsHome.helpValue).toBe('Write to us');
  });
});
