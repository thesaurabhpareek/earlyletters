/**
 * Purchase confirmation (G-15; in-app-disclosures section 3; Q-003 memo point
 * 3; decision of 15 Oct 2026, delegated by the founder). Opened by
 * presentPlusStore() right after Apple's sheet closes with a new purchase of
 * the person's own.
 *
 * Shows what they agreed to, from StoreKit on this phone: the plan, the trial
 * end or renewal date, the cancel-by date, automatic renewal, how to cancel,
 * Apple's role, Family Sharing and the courtesy reminders. No price (D-083):
 * Apple's subscription screen showed it and Apple's receipt holds it. "Save a copy" opens the share sheet with the same terms as plain
 * text (Mail to yourself, Notes, Files): the person keeps it, we never see it.
 * One plain ask, "Remind me before ...", appears only while iOS has never been
 * asked about notifications; the system prompt follows only on that tap.
 *
 * Route: /plus/confirmed (a pushed screen; Done goes back).
 */
import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Share, Text as RNText, View } from 'react-native';
import { brand } from '@scribe/brand';
import { joinLastTwoWords } from '@/components/onboarding/finale-title.logic';
import { Button } from '@/components/ui/button';
import { PINNED_ACTION } from '@/components/ui/pinned-action.logic';
import { SafeAreaView } from '@/components/ui/safe-area-view';
import { Text } from '@/components/ui/text';
import {
  askPlanReminderPermission,
  billingCopy,
  canAskForReminders,
  getPlanReminderPermission,
  purchaseConfirmation,
  trialDaysOf,
  usePlan,
} from '@/lib/billing';
import { saveCopyLine } from '@/lib/billing/confirmed.logic';
import { announce, useFocusOnMount } from '@/lib/a11y';
import { longDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';

const c = billingCopy.confirmation;

function timeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export default function PlusConfirmed() {
  const plan = usePlan();
  const [askable, setAskable] = useState(false);
  const [reminders, setReminders] = useState<'on' | 'off' | null>(null);
  const [saveLine, setSaveLine] = useState<string | null>(null);
  // On arrival VoiceOver lands on the title, which reads "Thank you. Plus is on" (BL-1722); once, not on re-render.
  const heading = useRef<RNText>(null);
  useFocusOnMount(heading);

  useEffect(() => {
    let live = true;
    void canAskForReminders().then((can) => {
      if (!live) return;
      setAskable(can);
      if (!can) void getPlanReminderPermission().then((p) => live && setReminders(p === 'granted' ? 'on' : 'off'));
    });
    return () => {
      live = false;
    };
  }, []);

  const d = plan.details;
  const confirmation = useMemo(
    () =>
      purchaseConfirmation({
        details: d,
        appName: brand.name,
        termsUrl: brand.web.terms,
        timeZone: timeZone(),
        now: Date.now(),
        words: c,
        formatDay: (ymd) => longDate(ymd),
      }),
    [d],
  );

  const trial = d.status === 'trial';
  const remindLabel = trial ? (trialDaysOf(plan) > 31 ? c.remindTrialMonths : c.remindTrialOneMonth) : c.remindRenewal;

  const save = async () => {
    haptic('tap');
    setSaveLine(null);
    try {
      await Share.share({ message: confirmation.summary, title: c.title });
    } catch {
      // The share sheet could not open: one plain line, spoken too (iOS ignores live regions). Settings, Plan offers the same copy.
      const line = saveCopyLine('failed', c);
      setSaveLine(line);
      if (line) announce(line);
    }
  };

  const remind = async () => {
    haptic('tap');
    const p = await askPlanReminderPermission();
    setAskable(false);
    setReminders(p === 'granted' ? 'on' : 'off');
  };

  const done = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: true }} />
      <ScrollView testID="plusConfirmed.screen" contentContainerClassName="gap-5 px-5 pb-10 pt-8">
        {/* Balanced (BL-418): at the larger text sizes the title wraps; the last two words stay together. Words unchanged. */}
        <Text ref={heading} role="heading" variant="title1">
          {joinLastTwoWords(c.title)}
        </Text>
        <Text variant="headline">{confirmation.planName}</Text>
        <View className="gap-3">
          {confirmation.lines.map((line, i) => (
            <Text key={i} variant={i < 2 ? 'body' : 'footnote'}>
              {line}
            </Text>
          ))}
        </View>

        <View className="gap-3 pt-2">
          <Button variant="secondary" label={c.saveCopy} onPress={save} accessibilityHint={c.saveCopyHelp} testID="plusConfirmed.saveCopy" />
          <Text variant="footnote">{c.saveCopyHelp}</Text>
          {saveLine ? (
            <Text variant="footnote" accessibilityLiveRegion="polite" testID="plusConfirmed.saveFailed">
              {saveLine}
            </Text>
          ) : null}
          {askable && plan.details.ownership === 'purchased' && <Button variant="outline" label={remindLabel} onPress={remind} />}
          {reminders && (
            <Text variant="footnote" accessibilityLiveRegion="polite">
              {reminders === 'on' ? c.remindOn : c.remindOff}
            </Text>
          )}
        </View>
      </ScrollView>
      {/* Pinned at every text size (BL-1722): at AX5 the terms are long and a Done at the end of the scroll is below the fold. */}
      <View style={{ paddingHorizontal: PINNED_ACTION.gutter, paddingTop: PINNED_ACTION.top, paddingBottom: PINNED_ACTION.bottom }} testID="plusConfirmed.doneBar">
        <Button size="lg" fullWidth label={c.done} onPress={done} testID="plusConfirmed.done" />
      </View>
    </SafeAreaView>
  );
}
