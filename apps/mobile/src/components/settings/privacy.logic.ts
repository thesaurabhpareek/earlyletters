/**
 * Settings > Privacy: which lines a build shows (CPrivO-5; proposals/privacy-settings.md 3 and 4;
 * SETTINGS_AND_ACCOUNT.md 11). Pure, so test/privacy-page.test.ts runs every build's variant in Node.
 *
 * - Where your book is kept (CTO ruling, 8 Nov 2026, on reviews A and B of #631):
 *   P2 `keptOnPhone` ("...They are not sent to us.") only where nothing can have reached us: a build without sync, or
 *   a sync status of exactly 'off'. P2b `keptSynced` only while the status is 'on'. While the status is 'unknown'
 *   (not read yet, offline) or 'signed_out' (a parent may have synced, then signed out), no location line at all:
 *   neither is known to be true. Then the iPhone backup line (CCO-8 wording, same as Where your letters live), P3
 *   `speechOnPhone` always, and P4 `noReports` only where the build has no analytics switch.
 * - The sync row only in a build with sync; the analytics switch only in a build with analytics (D-095).
 * - P9 `noAccount` only in a build with no sign-in; Delete account is never here (D-129: only Settings home names its route).
 */
export type PrivacyFact = 'keptOnPhone' | 'keptSynced' | 'speechOnPhone' | 'noReports';
export type SyncStatus = 'on' | 'off' | 'unknown' | 'signed_out';

export type PrivacyPage = {
  facts: PrivacyFact[];
  syncRow: boolean;
  analyticsSwitch: boolean;
  noAccountLine: boolean;
};

export function privacyPage(input: { sync: boolean; syncStatus: SyncStatus; analytics: boolean; signIn: boolean }): PrivacyPage {
  const facts: PrivacyFact[] = [];
  if (!input.sync || input.syncStatus === 'off') facts.push('keptOnPhone');
  else if (input.syncStatus === 'on') facts.push('keptSynced');
  facts.push('speechOnPhone');
  if (!input.analytics) facts.push('noReports');
  return {
    facts,
    syncRow: input.sync,
    analyticsSwitch: input.analytics,
    noAccountLine: !input.signIn,
  };
}

/**
 * The "Sync across your phones" row opens the withdrawal sheet only while sync is On (BL-1040, NS-42-R17, D-128).
 * Off already is the answer; "Waiting for a connection" and "Not signed in" are not a state to withdraw from, so the row stays
 * a plain row there (a withdrawal on an unread gate could record nothing true). Turning it on again is Settings, Account.
 */
export function canWithdrawSync(status: SyncStatus): boolean {
  return status === 'on';
}

/**
 * What the sheet says about the letters already on our servers: the form that names Delete account only where the build
 * has it (D-129: the row is a build switch), so the sheet never points at a route this build hides.
 */
export function withdrawServerLine(accountDeletion: boolean): 'serverKept' | 'serverKeptNoDelete' {
  return accountDeletion ? 'serverKept' : 'serverKeptNoDelete';
}
