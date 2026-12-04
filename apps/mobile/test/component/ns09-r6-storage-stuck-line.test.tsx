/**
 * NS-09-R6 (BL-1446; `docs/product/prd/08-keeping-and-trust.md`): Storage in Me, rendered (app/settings/storage.tsx,
 * static markup through react-native-web; BL-278 harness). A recording the person let go whose delete has failed on 3
 * launches is not invisible: the page shows one line and Remove now. Nothing stuck shows nothing. The words are
 * BL-925's (`copy.listen.letGoStuck`, `removeNowButton`), read from packages/content. react-native-web drops
 * accessibilityHint, so the hint (`removeNowA11yHint`) is checked on the element in test/ns09-r6-remove-now.test.ts.
 *
 * The store is stood in: it answers how many let-gos are stuck (ids only, as store.stuckLetGoIds does). Which drafts
 * count as stuck, and what Remove now does on the phone's disk, is test/ns09-r6-remove-now.test.ts. What this does NOT
 * prove: layout on a phone, and what VoiceOver says (device rows). Fictional family Asha only.
 *
 * Mutant this test was written to catch (it failed here when it was made): `<StuckLetGoLine />` taken out of
 * storage.tsx, so a stuck recording is invisible again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMarkup } from '../helpers/render-markup';
import { harness } from './harness';

const h = vi.hoisted(() => ({ stuck: [] as string[] }));

vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
// The ui barrel also loads modules that need a phone to import (the sheet, the toast host): the screen gets the real
// Button, ListRow, ListSection, ToggleRow and Text from their own files, which is all Storage and the line draw.
vi.mock('@/components/ui', async () => ({ ...(await import('@/components/ui/button')), ...(await import('@/components/ui/list-row')), ...(await import('@/components/ui/text')) }));
vi.mock('@/lib/packs', () => ({
  allowCellular: () => false,
  cancelPack: () => undefined,
  ensurePack: async () => undefined,
  removePack: async () => undefined,
  setAllowCellular: () => undefined,
  storageBytes: () => ({ installed: 0, partial: 0 }),
  usePacks: () => ({ installed: [], progress: {} }),
}));
vi.mock('@/lib/remote', () => ({ getPackManifest: () => null }));
vi.mock('@/lib/analytics/track', () => ({ track: () => undefined }));
vi.mock('@/components/settings/speech-row', () => ({
  languagesInUse: () => [],
  packsShownAsLanguages: () => new Set<string>(),
  SpeechRow: () => null,
}));
vi.mock('@/lib/models/copy', () => ({ speechSettingsCopy: { title: 'Speech', footer: '' } }));
vi.mock('@/lib/transcription-queue/use-words', () => ({ useWordsTick: () => 0 }));
vi.mock('@/lib/store', () => ({ stuckLetGoIds: () => h.stuck }));
vi.mock('@/lib/capture/sweep', () => ({ removeStuckLetGoNow: () => false }));

import { en } from '@scribe/content';

/** HTML-escaped as react-dom writes text. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const count = (html: string, s: string) => html.split(esc(s)).length - 1;

async function renderStorage(stuck: string[]): Promise<string> {
  h.stuck = stuck;
  const Screen = (await import('@/app/settings/storage')).default;
  return renderMarkup(<Screen />);
}

beforeEach(() => {
  harness.fontScale = 1;
  harness.announced.length = 0;
});

describe('[NS-09-R6] Storage in Me shows a let-go that will not delete', () => {
  it('[NS-09-R6] the words are the BL-925 ones', () => {
    expect(en.listen.letGoStuck).toBe('A recording you let go is still on this phone.');
    expect(en.listen.removeNowButton).toBe('Remove now');
  });

  it('[NS-09-R6] a stuck recording is visible in Storage', async () => {
    const html = await renderStorage(['0199a5b0-0000-7000-8000-000000000001']);
    expect(count(html, en.listen.letGoStuck)).toBe(1); // mutant: the line taken out of storage.tsx
    expect(count(html, en.listen.removeNowButton)).toBe(1);
    // Remove now is a visible, labelled button (Voice Control, Switch Control): its name is its own text, under the line.
    const at = html.indexOf(esc(en.listen.removeNowButton));
    const opening = html.lastIndexOf('<button', at);
    expect(opening).toBeGreaterThan(html.indexOf(esc(en.listen.letGoStuck)));
    expect(html.slice(opening, at)).toContain('role="button"');
    expect(html.slice(opening, at)).not.toContain('aria-label'); // no second name over the visible one
    // The line is there on arrival and never changes in place, so it is no live region (announce rules, PER4-018).
    const line = html.slice(html.lastIndexOf('<', html.indexOf(esc(en.listen.letGoStuck))), html.indexOf(esc(en.listen.letGoStuck)));
    expect(line).not.toContain('aria-live');
    expect(harness.announced).toEqual([]); // nothing is said on arrival; the page is read as it is
  });

  it('[NS-09-R6] two stuck recordings are still one line, never a list or a count', async () => {
    const html = await renderStorage(['0199a5b0-0000-7000-8000-000000000001', '0199a5b0-0000-7000-8000-000000000002']);
    expect(count(html, en.listen.letGoStuck)).toBe(1);
    expect(count(html, en.listen.removeNowButton)).toBe(1);
    expect(html).not.toMatch(/0199a5b0/); // no draft id reaches the page
  });

  it('[NS-09-R6] nothing stuck shows nothing', async () => {
    const html = await renderStorage([]);
    expect(count(html, en.listen.letGoStuck)).toBe(0);
    expect(count(html, en.listen.removeNowButton)).toBe(0);
  });
});
