// web: apps/web (no sync settings on the web page) | android: same component
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/ui/button';
import { ErrorLine } from '@/components/ui/error-line';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { withdrawServerLine } from '@/components/settings/privacy.logic';
import { capabilities } from '@/lib/capabilities';
import { copy } from '@/lib/copy';
import { haptic } from '@/lib/haptics';
import { useAuth } from '@/lib/auth/session-provider';

/**
 * The sensitive-data withdrawal sheet (BL-1040, NS-42-R17, FR-CMP-16; D-128, CL-081). Opened by the "Sync across your
 * phones" row while sync is On. The words are `settings.privacy.withdraw.*`, hashed as `sensitive-withdraw`.
 *
 * - Shown: title, what stops, what stays on this phone, what stays on our servers, and how to turn it on again.
 * - Records: one policy act by `withdraw_sensitive_data` (document sensitive-data, action withdraw, method settings_toggle),
 *   with the build facts and the hash of these words. Nothing else: no name, no letter text, no free text.
 * - Never: nothing is deleted, on this phone or on our servers; the local copy stays; recording, reading and export keep working.
 * - Decline: "Keep syncing" and closing the sheet leave sync On and record nothing.
 * Two taps from Settings (LEGAL-REQ-008): the row, then "Stop syncing". "Save a copy first" opens Export and leaves the sheet.
 * Delete account is not offered here: D-129 keeps Settings home the only screen that names that route (an open question
 * against CL-081 in the PR that added this sheet).
 */
export function WithdrawSensitiveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = copy.settings.privacy.withdraw;
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  const stop = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    haptic('tap');
    try {
      const r = await auth.withdrawSync();
      if (r.ok) onClose();
      else setError(r.error === 'network' ? t.offline : t.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={t.title}
      testID="privacy.withdraw"
      footer={
        <View className="gap-3">
          <Button size="lg" fullWidth label={t.confirm} loading={busy} disabled={busy} onPress={stop} testID="privacy.withdraw.confirm" />
          <Button variant="outline" size="lg" fullWidth label={t.keep} disabled={busy} onPress={close} testID="privacy.withdraw.keep" />
        </View>
      }
    >
      <View className="gap-3">
        <Text variant="body">{t.stops}</Text>
        <Text variant="body">{t.phoneKept}</Text>
        <Text variant="body">{t[withdrawServerLine(capabilities.accountDeletion)]}</Text>
        <Text variant="footnote">{t.turnOnLater}</Text>
        <Button
          variant="quiet"
          label={t.saveCopy}
          disabled={busy}
          onPress={() => {
            close();
            router.push('/settings/export' as never);
          }}
          testID="privacy.withdraw.saveCopy"
        />
        <ErrorLine message={error} />
      </View>
    </Sheet>
  );
}
