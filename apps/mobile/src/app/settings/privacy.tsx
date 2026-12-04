import { router, Stack, useFocusEffect, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { brand } from '@scribe/brand';
import { consentCopy } from '@/components/consent/copy';
import { canWithdrawSync, privacyPage } from '@/components/settings/privacy.logic';
import { WithdrawSensitiveSheet } from '@/components/settings/withdraw-sensitive-sheet';
import { Text } from '@/components/ui/text';
import { capabilities } from '@/lib/capabilities';
import { ListRow, ListSection, ToggleRow } from '@/components/ui/list-row';
import { copy, fill } from '@/lib/copy';
import { getActiveChild } from '@/lib/store';
import { grantAnalytics, withdrawAnalytics } from '@/lib/analytics';
import { useAnalyticsConsent } from '@/lib/analytics/use-analytics-consent';
import { internalTesterOn, internalTesterRowShown, setInternalTester } from '@/lib/analytics/internal-tester';
import { sensitiveStatusWords, useSensitiveDataStatus } from '@/lib/analytics/privacy-sources';
import { lockScreenNamesOn } from '@/lib/reminders';
import { readLockAbility, useAppLock } from '@/lib/app-lock/controller';
import { appLockCopy } from '@/lib/app-lock/copy';
import type { LockMethod } from '@/lib/app-lock/machine';

/**
 * Settings > Privacy (PRD.md K-01, K-17; C-REQ-016; LEGAL-REQ-003, -006), as ruled 1 Nov 2026 (CPrivO-5;
 * proposals/privacy-settings.md 3 and 4; docs/design/screens/SETTINGS_AND_ACCOUNT.md 11). Facts first, then what a
 * parent can do, then the documents:
 *
 * - Top: `trust.promise`, word for word, plain text, no icon (D-061; VOICE.md: no locks, no shields). It replaces
 *   the "What we never do" list, whose third line named photos, a feature v1.0 does not have (M13 rule 4).
 * - Where your book is kept: P2 (no sync, or sync status 'off') or P2b (status 'on'), none while unknown or signed
 *   out; the iPhone backup line (CCO-8 wording, same as Where your letters live); P3; P4 or the usage switch
 *   (capabilities.analytics; P4 only where the build cannot collect, D-095); the sync row when the build has sync.
 * - Who can see it: the plain fact while the app lock is off (`whoLockOff`), and "You, after Face ID or your passcode."
 *   (`appLock.privacy.whoLockOn.*`, by the phone's method) while it is on; the App lock row, On or Off, which opens
 *   Settings > App lock (CDesO-1: one setting, two doors); Names in notifications, which opens Reminders; P8 as the
 *   footer. Until the device answers, the lock-on line is the passcode one, which is true on every phone.
 * - What you can do: Export your book, Recently deleted, and P9 in a build with no account. Delete account stays on
 *   Settings home only (D-129: the one screen that names its route). ERASE_ROW: "Erase everything on this phone"
 *   joins here when #520 lands (design.md 2.11).
 * - Our promises in full: the Privacy Policy and the Terms, the two pages the website serves
 *   (test/privacy-documents.test.ts). Then `trust.short`, the "Private by default" line, moved here from Settings home.
 *
 * Each consent stays visible and changeable here, within two taps of Settings. Which lines show is decided by
 * privacyPage() (components/settings/privacy.logic.ts), so test/privacy-page.test.ts runs every build's variant.
 */
export default function PrivacySettings() {
  const p = copy.settings.privacy;
  const analytics = useAnalyticsConsent();
  const sensitive = useSensitiveDataStatus();
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [names, setNames] = useState(lockScreenNamesOn);
  // The tester switch (BL-1250, CPrivO-61): no row, and no read of the setting, in a store build.
  const testerRow = internalTesterRowShown();
  const [tester, setTester] = useState(() => testerRow && internalTesterOn());
  // Names in notifications changes on the Reminders page: re-read it when Privacy comes back.
  useFocusEffect(useCallback(() => setNames(lockScreenNamesOn()), []));
  const child = getActiveChild()?.name || consentCopy.childFallback;
  const lockOn = useAppLock().enabled;
  const [method, setMethod] = useState<LockMethod>('passcode');
  useEffect(() => {
    let live = true;
    void readLockAbility().then((a) => live && a.available && setMethod(a.method));
    return () => {
      live = false;
    };
  }, []);
  const page = privacyPage({
    sync: capabilities.sync,
    syncStatus: sensitive.status,
    analytics: capabilities.analytics,
    signIn: capabilities.signIn,
  });

  const setAnalytics = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (on) await grantAnalytics('settings');
      else await withdrawAnalytics();
    } finally {
      setBusy(false);
    }
  };

  const rowOpen = sensitive.open ?? (canWithdrawSync(sensitive.status) ? () => setWithdrawOpen(true) : undefined);
  const open = (url: string) => () => void WebBrowser.openBrowserAsync(url);
  const go = (route: string) => () => router.push(route as Href);

  return (
    <>
      <Stack.Screen options={{ title: p.title }} />
      <ScrollView contentContainerClassName="gap-7 px-5 pb-12 pt-4" contentInsetAdjustmentBehavior="automatic">
        {/* The promise, word for word, at the top (D-061, CPrivO-5). No icon. */}
        <Text variant="body" className="px-4" testID="privacy.promise">
          {copy.trust.promise}
        </Text>

        <ListSection title={p.whereTitle}>
          {page.facts.map((key) => (
            <ListRow key={key} title={p[key]} testID={`privacy.fact.${key}`} />
          ))}
          <ListRow title={p.iphoneBackupTitle} subtitle={p.iphoneBackup} testID="privacy.iphoneBackup" />
        </ListSection>

        {/* Sync and family sharing (D-128, BL-1040): while sync is On the row opens the withdrawal sheet; in every other
            status it is the plain status row it was (an owner's `open`, if one registers, still wins). */}
        {page.syncRow ? (
          <ListSection footer={fill(p.sensitiveHelp, { child })}>
            <ListRow
              title={p.sensitiveLabel}
              value={sensitiveStatusWords(sensitive.status)}
              trailing={rowOpen ? 'chevron' : 'none'}
              onPress={rowOpen}
              disabled={!rowOpen && sensitive.status === 'signed_out'}
            />
          </ListSection>
        ) : null}

        {capabilities.analytics ? (
          <ListSection title={consentCopy.analyticsSection} footer={p.analyticsOffNote}>
            <ToggleRow title={p.analyticsLabel} description={p.analyticsHelp} value={analytics === 'granted'} onValueChange={setAnalytics} disabled={busy} />
          </ListSection>
        ) : null}

        {testerRow ? (
          <ListSection>
            <ToggleRow
              title={p.testerLabel}
              description={p.testerHelp}
              value={tester}
              onValueChange={(on) => setInternalTester(on) && setTester(on)}
              testID="privacy.internalTester"
            />
          </ListSection>
        ) : null}

        <ListSection title={p.whoTitle} footer={p.notificationsLine}>
          <ListRow title={lockOn ? appLockCopy.privacy.whoLockOn[method] : p.whoLockOff} testID="privacy.who" />
          <ListRow title={p.staffAccess} testID="privacy.staffAccess" />
          <ListRow
            title={appLockCopy.settingsHome.appLock}
            value={lockOn ? appLockCopy.settingsHome.appLockOn : appLockCopy.settingsHome.appLockOff}
            trailing="chevron"
            onPress={go('/settings/app-lock')}
            testID="privacy.appLock"
          />
          <ListRow
            title={p.lockScreenLabel}
            value={names ? p.namesValueOn : p.namesValueOff}
            trailing="chevron"
            onPress={go('/settings/reminders')}
            testID="privacy.names"
          />
        </ListSection>

        <ListSection title={p.canDoTitle} footer={page.noAccountLine ? p.noAccount : undefined}>
          <ListRow title={copy.settingsHome.exportLabel} trailing="chevron" onPress={go('/settings/export')} />
          <ListRow title={copy.settings.delete.recentlyDeleted} trailing="chevron" onPress={go('/settings/recently-deleted')} />
          {/* ERASE_ROW: "Erase everything on this phone" (#520) joins here once it is merged. */}
          {/* No Delete account row here: D-129 keeps Settings home the only screen that names that route
              (test/account-deletion-switch.test.ts). */}
        </ListSection>

        {/* Only documents the website serves (P6b critics' M1): it took /health-privacy and /subprocessors down (#169), and
            their content sits inside /privacy. Their content keys wait for S14 and #163. */}
        <ListSection title={p.documentsTitle} footer={copy.trust.short}>
          <ListRow accessibilityRole="link" title={p.privacyPolicyLink} trailing="chevron" onPress={open(brand.web.privacy)} />
          <ListRow accessibilityRole="link" title={p.termsLink} trailing="chevron" onPress={open(brand.web.terms)} />
        </ListSection>
      </ScrollView>
      {page.syncRow ? <WithdrawSensitiveSheet open={withdrawOpen} onClose={() => setWithdrawOpen(false)} /> : null}
    </>
  );
}
