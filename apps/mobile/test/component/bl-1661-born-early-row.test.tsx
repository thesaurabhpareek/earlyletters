/**
 * BL-1661 (refines BL-472): the real child settings screen, mounted. The "{child} is here?" row and the due-date card
 * are decided by the screen's own call to the rules with the birthday, the due date, today and the hidden-for date, so
 * a change to any of those arguments shows here as the wrong row or card, not only as a changed line of source. The
 * row's VoiceOver hint says where it goes, because the shared "Opens to change it." follows a value this row lacks.
 * Fictional family "Asha" only. Everything the screen reaches outside its own rows is stood in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMarkup } from '../helpers/render-markup';

const h = vi.hoisted(() => ({
  child: null as null | Record<string, unknown>,
  today: '2026-11-20',
  settings: new Map<string, string>(),
}));

// Rows stood in so each row's title and hint can be read by testID; the other rows only render their titles.
const rows = vi.hoisted(() => new Map<string, { title: string; accessibilityHint?: string }>());
vi.mock('@/components/ui/list-row', () => ({
  ListSection: ({ children }: { children: unknown }) => children,
  ListRow: (p: { title: string; accessibilityHint?: string; testID?: string }) => {
    if (p.testID) rows.set(p.testID, { title: p.title, accessibilityHint: p.accessibilityHint });
    return `[${p.testID ?? ''}] ${p.title}`;
  },
  ToggleRow: (p: { title: string }) => p.title,
}));
vi.mock('@/components/ui/card', () => ({ Card: ({ testID, children }: { testID?: string; children: unknown }) => [`[${testID ?? ''}]`, children] }));
vi.mock('@/components/ui/button', () => ({ Button: ({ label }: { label: string }) => label }));
vi.mock('@/components/ui/text', () => ({ Text: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ show: () => undefined }) }));
vi.mock('@/components/child/child-editors', () => ({ BornEditor: () => null, DateEditor: () => null, NameEditor: () => null, SignsAsEditor: () => null }));
vi.mock('@/components/family/family-notice', () => ({ familyNotice: { take: () => null } }));
vi.mock('expo-router', () => ({
  router: { push: () => undefined, back: () => undefined },
  Stack: { Screen: () => null },
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => ({ id: 'asha' }),
}));
vi.mock('@/lib/auth/session-provider', () => ({ useAuth: () => ({ canSync: false, client: null }) }));
vi.mock('@/lib/family/invites', () => ({ listPendingInvites: async () => [] }));
vi.mock('@/lib/capabilities', () => ({ serverFeaturesEnabled: () => false, capabilities: { sync: false, signIn: false, analytics: false } }));
vi.mock('@/lib/haptics', () => ({ haptic: () => undefined }));
vi.mock('@/lib/store', () => ({
  getChild: () => h.child,
  listChildren: () => (h.child ? [h.child] : []),
  listMembers: () => [],
  subscribe: () => () => undefined,
  todayISO: () => h.today,
  getSetting: (k: string) => h.settings.get(k) ?? null,
  setSetting: (k: string, v: string) => void h.settings.set(k, v),
  deleteSetting: (k: string) => void h.settings.delete(k),
  updateChild: () => undefined,
  hideChild: () => undefined,
  setChildQuiet: () => undefined,
  localDeletionAllowed: () => true,
}));

const ASHA = { id: 'asha', name: 'Asha', birthday: null, dueDate: '2026-12-01', signsAs: 'Mama', remindersOn: true, quiet: false };

async function render(opts: { birthday?: string | null; dueDate?: string | null; today: string; hiddenFor?: string }): Promise<string> {
  h.child = { ...ASHA, birthday: opts.birthday ?? null, dueDate: opts.dueDate === undefined ? ASHA.dueDate : opts.dueDate };
  h.today = opts.today;
  h.settings.clear();
  rows.clear();
  vi.resetModules();
  const { bornCardHiddenKey } = await import('@/components/child/child-settings.logic');
  if (opts.hiddenFor) h.settings.set(bornCardHiddenKey('asha'), opts.hiddenFor);
  const { default: ChildSettings } = await import('@/app/settings/children/[id]');
  return renderMarkup(<ChildSettings />);
}

afterEach(() => vi.resetModules());

// Each case imports the whole screen afresh (resetModules), which is slow on a loaded runner.
describe('[BL-1661] the born-early row on the mounted child settings screen', { timeout: 30_000 }, () => {
  it('while expecting, before the due date: the row shows, with a hint that says where it goes, and no card', async () => {
    const html = await render({ today: '2026-11-20' });
    expect(rows.get('child.hereRow')).toEqual({ title: 'Asha is here?', accessibilityHint: "Opens a step to set Asha's birthday." });
    expect(html).not.toContain('[child.bornCard]');
  });

  it('the row keeps the shared hint off: VoiceOver does not say "Opens to change it." after a question', async () => {
    await render({ today: '2026-11-20' });
    expect(rows.get('child.hereRow')?.accessibilityHint).not.toBe('Opens to change it.');
  });

  it('after the due date (today passed in): the card leads and the row steps aside', async () => {
    const html = await render({ today: '2026-12-05' });
    expect(html).toContain('[child.bornCard]');
    expect(rows.has('child.hereRow')).toBe(false);
  });

  it('after the due date with the card hidden for that due date (hidden-for passed in): the row is back and the card is not', async () => {
    const html = await render({ today: '2026-12-05', hiddenFor: '2026-12-01' });
    expect(html).not.toContain('[child.bornCard]');
    expect(rows.get('child.hereRow')?.title).toBe('Asha is here?');
  });

  it('a card hidden for an earlier due date does not hide it for the new one', async () => {
    const html = await render({ today: '2026-12-05', hiddenFor: '2026-11-01' });
    expect(html).toContain('[child.bornCard]');
    expect(rows.has('child.hereRow')).toBe(false);
  });

  it('with a birthday (birthday passed in): neither the row nor the card', async () => {
    const html = await render({ birthday: '2026-11-10', dueDate: null, today: '2026-12-05' });
    expect(rows.has('child.hereRow')).toBe(false);
    expect(html).not.toContain('[child.bornCard]');
  });

  it('born early, with the due date still ahead (birthday passed in): the row goes once the birthday is set', async () => {
    const html = await render({ birthday: '2026-11-10', dueDate: '2026-12-01', today: '2026-11-20' });
    expect(rows.has('child.hereRow')).toBe(false);
    expect(html).not.toContain('[child.bornCard]');
  });

  it('with no due date (due date passed in): neither the row nor the card', async () => {
    const html = await render({ dueDate: null, today: '2026-12-05' });
    expect(rows.has('child.hereRow')).toBe(false);
    expect(html).not.toContain('[child.bornCard]');
  });
});
