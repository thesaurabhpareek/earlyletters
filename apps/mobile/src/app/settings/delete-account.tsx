// web: apps/web /delete-account (Google Play web link, LEGAL-REQ-030; later) | android: same screen
/**
 * Settings > Delete account (EXPERIENCE_PASS_2026-10 S64, package P8c; PRD C-REQ-019, LEGAL-REQ-029, Apple 5.1.1(v),
 * DELETION_AND_EXPORT_SPEC 2.6.1). The logic is S14's (lib/account-deletion/**: the two steps, the 30-day window,
 * cancel, the per-book lines); this file is the page, and components/settings/delete-account.logic.ts what it decides.
 *
 * A pushed Settings page on paper: no lamp, no drawing (5.2).
 *  Step 1, What happens: the intro (held for counsel, C8), then a plain list, one line per book with BookOpen 20 pt
 *    (a family note sits under its book), then the copies line; "Keep a copy first" as a card with FileText and
 *    "Export everything" bordered; the Plus card with CreditCard only when Plus will renew; Continue at the bottom,
 *    enabled once every book's outcome is on the page.
 *  Step 2, Confirm: the heading in title2, the body with the date, the typed field, "Delete account" filled in the
 *    destructive colour and enabled only when "delete" is typed (it plays `warning` once), "Keep my account" quiet
 *    and the default (VoiceOver's escape gesture takes it).
 *  Scheduled: the date in title2, Cancel deletion bordered, Sign out of this phone (a native confirm first: it says the
 *    request stays open); a cancel says so in a toast. No
 *    export here: once the phone syncs after the request, Export no longer holds the person's own letters
 *    (DATA-REQ-053, S03 with S14), so the page offers it only before the request, on step 1.
 *  Executing explains; signed out offers Sign in; the kill path says only its line.
 * A failure is one line with WarningCircle (lib/auth/ui ErrorLine) that says nothing has changed, next to the button
 * that can try again; a page that could not load offers Try again.
 * The steps swap in place, as S14 built them (one deletion state for the page); see the P8c PR for the native push.
 * Each state has its own ScrollView (a new step starts at its top), and VoiceOver starts at step 2's and the
 * scheduled page's heading.
 * Completes in-app, without email or support (Apple 5.1.1(v)).
 */
import { Redirect, Stack, router } from 'expo-router';
import { BookOpenIcon } from 'phosphor-react-native/src/icons/BookOpen';
import { CreditCardIcon } from 'phosphor-react-native/src/icons/CreditCard';
import { FileTextIcon } from 'phosphor-react-native/src/icons/FileText';
import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, View, type Text as RNText } from 'react-native';
import { afterAccountChange, afterCancel, afterSignInAgain, bookRowKey, bookRowLabel, cancelFailureLine, cancelPressedThisSession, canDelete, confirmDay, failureLine, HELD, loadFailureLine, phoneLine, scheduledDay, STEP_ONE, switchedLine, whatHappens, type ConfirmPage } from '@/components/settings/delete-account.logic';
import { shelfActions } from '@/components/book/shelf.logic';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useToast } from '@/components/ui/toast';
import { useFocusOnMount, useTheme } from '@/lib/a11y';
import { accountDeletionCopy as c, stepFor, useAccountDeletion } from '@/lib/account-deletion';
import { confirmSignOut } from '@/lib/account-deletion/confirm-sign-out';
import { ErrorLine } from '@/lib/auth/ui';
import { manageSubscription } from '@/lib/billing';
import { capabilities } from '@/lib/capabilities';
import { copy, fill } from '@/lib/copy';
import { longDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { cn } from '@/lib/utils';

/**
 * v1.0 has no account, and a build without EXPO_PUBLIC_ACCOUNT_DELETION=on (the alpha, founder, 30 Oct 2026) offers no
 * deletion (lib/capabilities.ts): Settings draws no row, and a stale route goes back to Settings. The open-request
 * screen (components/settings/open-deletion.tsx) does not pass through here and is not behind this switch: a phone that
 * lists no book and has an open request still gets the deletion screen with Cancel deletion. A phone that still lists a
 * book does not, because its Cancel button is on this page.
 */
export default function DeleteAccountRoute() {
  return capabilities.accountDeletion ? <DeleteAccount /> : <Redirect href="/settings" />;
}

/** Try again opens the page afresh (S14's state reloads with it). */
function DeleteAccount() {
  const [attempt, setAttempt] = useState(0);
  return <DeleteAccountPage key={attempt} onRetry={() => setAttempt((n) => n + 1)} />;
}

const PAGE = 'gap-7 px-5 pb-12 pt-4';

function DeleteAccountPage({ onRetry }: { onRetry: () => void }) {
  const colors = useTheme().c;
  const toast = useToast();
  const d = useAccountDeletion();
  // `tried`: step 2 shows a failure only from its own Delete press: S14's hook keeps the last error until the next request,
  // so without this an old line would come back (and be announced again) on a later visit to step 2.
  const [p, setP] = useState<ConfirmPage>(STEP_ONE);
  const { wanted, typed, tried } = p;
  // BL-362 review: step 2 belongs to the signed-in user it was opened for. When that user changes (a fresh sign-in that
  // ended in another account, a sign-out), the page goes back to step 1 with the word cleared, adjusted during render as
  // the hook does, so no frame draws Delete armed for the new account.
  const [pageSession, setPageSession] = useState(d.session);
  if (pageSession !== d.session) {
    setPageSession(d.session);
    setP(afterAccountChange);
  }
  // The scheduled page's failure is a Cancel deletion's only once Cancel was pressed: then the line says the outcome is
  // not known yet (BL-491 point 5), never "nothing has changed", which reads as if the request were blocked. Pressed in
  // this session only: after a sign-out and sign-in on the same page, a read that fails is the page's own failure again,
  // not an answer to a press made before (review follow-up on #2166; the hook clears its error then too).
  const [cancelTriedIn, setCancelTriedIn] = useState<number | null>(null);
  const cancelTried = cancelPressedThisSession(cancelTriedIn, d.session);
  const step = stepFor(d.status, wanted);
  // Each step is its own page: VoiceOver starts at its heading (as onboarding's steps do, TDD 09 A11Y-F09).
  const confirmHeading = useRef<RNText>(null);
  const scheduledHeading = useRef<View>(null);
  useFocusOnMount(confirmHeading, step === 'confirm', step);
  useFocusOnMount(scheduledHeading, step === 'scheduled', step);

  const header = <Stack.Screen options={{ title: c.title }} />;
  const failure = <ErrorLine message={failureLine(d.error)} />;
  const cancelFailure = <ErrorLine message={cancelFailureLine(d.error, d.signedIn, d.outcomeUnknown)} />;
  // The page could not load: nothing was tried, so it does not say that nothing has changed.
  const loadFailure = <ErrorLine message={loadFailureLine(d.error)} />;
  const tryAgain = <Button variant="outline" size="lg" className="self-start" label={copy.common.tryAgainButton} onPress={onRetry} />;

  // Each state's ScrollView has its own key, so a new step starts at its top instead of keeping the last one's offset.
  if (!d.configured || !d.signedIn) {
    return (
      <ScrollView key="signed-out" testID="deleteAccount.screen" contentContainerClassName={PAGE} contentInsetAdjustmentBehavior="automatic">
        {header}
        <Text variant="body" testID="deleteAccount.signedOut">{d.configured ? c.signedOut.body : c.notConfigured}</Text>
        {d.configured ? <Button size="lg" className="self-start" label={c.signedOut.button} onPress={() => router.push('/settings/account')} /> : null}
      </ScrollView>
    );
  }

  if (step === 'loading') {
    return (
      <ScrollView key="loading" testID="deleteAccount.screen" contentContainerClassName={cn(PAGE, 'flex-grow justify-center')} contentInsetAdjustmentBehavior="automatic">
        {header}
        {d.error ? (
          <>
            {loadFailure}
            {tryAgain}
          </>
        ) : (
          <ActivityIndicator color={colors.accent} accessibilityLabel={c.open.checking} />
        )}
      </ScrollView>
    );
  }

  if (step === 'executing') {
    return (
      <ScrollView key="executing" testID="deleteAccount.screen" contentContainerClassName={PAGE} contentInsetAdjustmentBehavior="automatic">
        {header}
        <Text variant="body">{c.executing}</Text>
      </ScrollView>
    );
  }

  if (step === 'scheduled' && d.status && d.status.state !== 'none' && d.status.state !== 'executing') {
    const date = longDate(scheduledDay(d.status));
    return (
      <ScrollView key="scheduled" testID="deleteAccount.screen" contentContainerClassName={PAGE} contentInsetAdjustmentBehavior="automatic">
        {header}
        <View className="gap-2">
          <View ref={scheduledHeading} accessible accessibilityRole="header" className="gap-1" testID="deleteAccount.scheduled">
            <Text variant="subhead" tone="muted">
              {c.scheduled.heading}
            </Text>
            <Text variant="title2">{date}</Text>
          </View>
          <Text variant="body">{fill(c.scheduled.body, { date })}</Text>
          <Text variant="footnote">{c.scheduled.emailNote}</Text>
        </View>
        {cancelTried ? cancelFailure : failure}
        <View className="gap-2">
          <Button
            variant="outline"
            size="lg"
            fullWidth
            loading={d.busy}
            label={c.scheduled.cancelButton}
            testID="deleteAccount.cancel"
            onPress={async () => {
              setCancelTriedIn(d.session);
              if (await d.cancel()) {
                haptic('success');
                toast.show({ message: c.scheduled.cancelled });
                // The page underneath would otherwise fall back to "What happens ... Continue".
                if (afterCancel(router.canGoBack()) === 'back') router.back();
                else router.replace('/settings');
              }
            }}
          />
          <Button variant="quiet" fullWidth disabled={d.busy} label={c.scheduled.doneButton} testID="deleteAccount.signOut" onPress={() => confirmSignOut(date, () => void d.signOut())} />
        </View>
      </ScrollView>
    );
  }

  if (step === 'confirm') {
    const date = longDate(confirmDay(new Date()));
    const ready = canDelete(typed, d.busy);
    const keep = () => setP(STEP_ONE);
    return (
      <ScrollView
        key="confirm"
        testID="deleteAccount.screen"
        contentContainerClassName={PAGE}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        onAccessibilityEscape={() => (d.busy ? undefined : keep())}>
        {header}
        <View className="gap-2">
          <Text ref={confirmHeading} variant="title2" asHeading>
            {c.confirm.heading}
          </Text>
          <Text variant="body">{fill(c.confirm.body, { date })}</Text>
        </View>
        <TextField
          label={c.confirm.typeLabel}
          testID="deleteAccount.confirm.input"
          value={typed}
          onChangeText={(t) => setP((q) => ({ ...q, typed: t }))}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          returnKeyType="done"
          editable={!d.busy}
        />
        {tried ? failure : null}
        {/* BL-362: the server asked for a fresh sign-in, and nothing was requested. Sign in runs it in place and then sends
            the request once more (useAccountDeletion signInAgain); an email account goes to Settings > Account, as the
            backup screen's "Sign in again" row does. Nothing is sent again without this press. */}
        {tried && d.error === 'sign_in' ? (
          <Button
            variant="outline"
            size="lg"
            className="self-start"
            disabled={d.busy}
            label={c.signedOut.button}
            testID="deleteAccount.confirm.signIn"
            onPress={async () => {
              if (!d.signInHere) return router.push('/settings/account');
              const outcome = await d.signInAgain();
              setP((q) => afterSignInAgain(q, outcome));
            }}
          />
        ) : null}
        <View className="gap-2">
          {/* Filled in the destructive colour only when it will act; until then, and while the request is on its way, the
              outline of a filled button that waits, with the spinner inside it. */}
          <Button
            variant="destructive"
            size="lg"
            fullWidth
            disabled={!ready}
            loading={d.busy}
            accessibilityLabel={c.confirm.button}
            testID="deleteAccount.confirm.button"
            className={ready ? 'bg-destructive' : 'border border-input'}
            onPress={async () => {
              // Once per visit to this step: an offline retry does not play it again (BL-492 point 5).
              if (!tried) haptic('warning');
              setP((q) => ({ ...q, tried: true }));
              if (await d.request()) keep();
            }}>
            <Text tone={ready ? 'onDestructive' : 'muted'}>{c.confirm.button}</Text>
          </Button>
          <Button variant="quiet" fullWidth disabled={d.busy} label={c.confirm.back} onPress={keep} />
        </View>
      </ScrollView>
    );
  }

  const list = whatHappens(d.lines);
  return (
    <ScrollView key="review" testID="deleteAccount.screen" contentContainerClassName={PAGE} contentInsetAdjustmentBehavior="automatic">
      {header}
      <View className="gap-4">
        <Text variant="title2" asHeading>
          {c.what.heading}
        </Text>
        <Text variant="body">{HELD.intro}</Text>
        {list.books.map((b, i) => (
          <View key={bookRowKey(b, i)} accessible accessibilityLabel={bookRowLabel(b)} className="flex-row items-start gap-3">
            <BookOpenIcon size={20} color={colors.textMuted} style={{ marginTop: 2 }} />
            <View className="flex-1 gap-1">
              <Text variant="body">{b.line}</Text>
              {b.note ? (
                <Text variant="subhead" tone="muted">
                  {b.note}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
        {list.empty ? <Text variant="body">{list.empty}</Text> : null}
        {/* CPrivO-56: "until you erase them" only where the shelf shows Erase now (the same capability as the shelf). */}
        {list.books.length > 0 ? <Text variant="body">{phoneLine(shelfActions({ sync: capabilities.sync, serverErase: capabilities.serverErase }).eraseNow)}</Text> : null}
        {list.copies ? (
          <Text variant="subhead" tone="muted">
            {list.copies}
          </Text>
        ) : null}
      </View>

      <Card variant="raised" radius="md" padding={4} testID="deleteAccount.exportFirst">
        <View className="flex-row items-center gap-3">
          <FileTextIcon size={24} color={colors.accent} />
          <Text variant="headline" asHeading className="flex-1">
            {c.exportFirst.heading}
          </Text>
        </View>
        <Text variant="body" tone="muted">
          {c.exportFirst.body}
        </Text>
        <Button
          variant="outline"
          size="lg"
          className="self-start"
          label={c.exportFirst.button}
          onPress={() => router.push('/settings/export')}
        />
      </Card>

      {d.subscriptionNotice ? (
        <Card variant="raised" radius="md" padding={4} testID="deleteAccount.subscription">
          <View className="flex-row items-center gap-3">
            <CreditCardIcon size={24} color={colors.accent} />
            <Text variant="headline" asHeading className="flex-1">
              {c.subscription.heading}
            </Text>
          </View>
          <Text variant="body" tone="muted">
            {c.subscription.body}
          </Text>
          <Button variant="outline" size="lg" className="self-start" label={c.subscription.button} onPress={() => void manageSubscription()} />
        </Card>
      ) : null}

      <ErrorLine message={switchedLine(p)} />
      {list.known ? null : (
        <>
          {loadFailure}
          {tryAgain}
        </>
      )}
      <Button variant="outline" size="lg" fullWidth disabled={!list.known} label={c.continueButton} testID="deleteAccount.continue" onPress={() => setP({ ...STEP_ONE, wanted: 'confirm' })} />
    </ScrollView>
  );
}
