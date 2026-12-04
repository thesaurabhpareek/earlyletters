// android: same (no "Open Mail" there)
/**
 * "Check your email" (PRD A F4, A-REQ-018, -025, -027; EXPERIENCE_PASS S54): the address the email
 * went to, a code field (one-time-code AutoFill, paste, submits at full length), Open Mail, "Send a
 * new email" after a minute, "Use a different email", and "Trouble signing in?".
 *
 * Also the custom-scheme fallback target: the website's "Open the app" button lands here without any
 * secret, and the person types the code from the same email. When the app restarted in between, it
 * asks for the address (the address is never stored, PRD A F6.2).
 *
 * Visual (S54): "A link and a code are on their way to {email}." with the address in `text` and the
 * rest in `textMuted`. The code is one field in tabular figures, Mukta SemiBold 28 pt, tracking 6,
 * centred, at title1's size and cap. "Continue" stays at the foot for VoiceOver and Switch Control.
 * "Open Mail" bordered, then the quiet buttons; "Trouble signing in?" opens its help line in place.
 * Motion: a wrong code clears and refocuses the field, and its line fades in (swapMs, ErrorLine);
 * no shake, no red, no haptic.
 *
 * While the email is on its way, and only when this phone holds a book, "Your letters are still
 * on this phone." sits under the field (a fresh install has no letters here). "Not now" sits top right, in
 * the header, so it stays in reach with the number pad up at every text size; it closes the sheet and
 * changes nothing on this phone, as on the first step (P8a critics S2, lens A3).
 * After five wrong codes the pause (S01's rule, errors.logic codeEntryPause; the server's own limit still
 * holds) is read here from the same in-memory list, never from the error state: while it holds, typing a
 * code waits, and the error line also says that the link in the email still works, and so do Apple and
 * Google (verifyEmailLink never reads the pause, F02-U14). "Send a new email" stays: its link works, and
 * sending never clears or shortens the pause. A render is scheduled for when the pause ends, and the
 * field comes back with the stale line gone (P8a critics S1, lens A2).
 */
import { router } from 'expo-router';
import { useChildren } from '@/components/child/use-children';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, TextInput, View } from 'react-native';
import { tokens } from '@scribe/design-tokens';
import { announce } from '@/lib/a11y';
import { appleSignInAvailable } from '@/lib/auth/apple';
import { RegionRefusedScreen } from '@/components/onboarding/region-refused-screen';
import { Button } from '@/components/ui/button';
import { useFontsReady } from '@/components/ui/fonts';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { authCopy } from '@/lib/auth/copy';
import { EMAIL_CODE_LENGTH, EMAIL_CODE_MIN_LENGTH, RESEND_WAIT_MS } from '@/lib/auth/email';
import { codeEntryPause, looksLikeEmail, normaliseCode, shouldAnnouncePauseEnd } from '@/lib/auth/errors.logic';
import type { AuthErrorKind } from '@/lib/auth/machine.logic';
import { getPendingEmail, setPendingEmail, wrongCodeTimes } from '@/lib/auth/pending';
import { authErrorMessage } from '@/lib/auth/messages';
import { useAuth, type Outcome } from '@/lib/auth/session-provider';
import { AppleButton, ErrorLine, QuietButton, SheetBody, SheetFrame, SheetTitle, useColors } from '@/lib/auth/ui';
import { hasSessionState, recoverySet, shouldAnnounceRecovery } from '@/lib/first-run/handoff.logic';
import { useIsAccessibilitySize } from '@/lib/a11y';
import { copy } from '@/lib/copy';
import { cn } from '@/lib/utils';

/** At accessibility sizes the digits sit tight (no letter spacing) and the side padding is halved: 10 digits at the cap are
 *  318 pt with spacing and about 258 pt without, in an inner field width of about 317 pt on a 375 pt screen (375 - 2 x 20 gutter - 2 x 8 padding - 2 x 1 border). The figures
 *  are estimates from font metrics and tokens, not measured on a device (A11Y audit FE-9). The size does not change. */
const CODE_SPACING_AX = 0;
/** The code is set at title1's size (28 pt), so it takes title1's Dynamic Type cap: the digits stay on one line. */
const CODE_TYPE = { fontSize: tokens.type.title1.fontSize, letterSpacing: 6, maxScale: tokens.type.title1.maxScale } as const;

/** "A link and a code are on their way to {email}.": the address in ink, the rest muted. */
function SentTo({ email }: { email: string }) {
  const [before, after = ''] = authCopy.code.sentToEmail.split('{email}');
  return (
    <Text variant="body" tone="muted">
      {before}
      <Text variant="body" tone="default" selectable>
        {email}
      </Text>
      {after}
    </Text>
  );
}

export default function CodeStep() {
  // React Compiler leaves this component as written: the pause is read from Date.now() at each render (below), which a
  // memoised render would read once. (The compiler also skips it today for its try/finally; this says it on purpose.)
  'use no memo';
  const auth = useAuth();
  // The has-a-book signal the sign-in sheet uses for its cover: "still on this phone" is true only with a book here.
  const { active } = useChildren();
  const c = useColors();
  const ax = useIsAccessibilitySize();
  const ready = useFontsReady();
  const k = authCopy.code;
  const known = getPendingEmail();
  const [email, setEmail] = useState(known ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const sentAt = auth.state.status === 'awaitingCode' ? auth.state.sentAt : null;
  const [now, setNow] = useState(Date.now());
  const submitted = useRef('');
  // Set before the first await: a second submit in the same frame (auto-submit and Continue) asks once.
  const inFlight = useRef(false);
  const field = useRef<TextInput>(null);

  // Re-render once the minute has passed so "Send a new email" turns on (no ticking numbers).
  useEffect(() => {
    if (sentAt === null) return;
    const left = sentAt + RESEND_WAIT_MS - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(t);
  }, [sentAt]);

  const canResend = sentAt === null || now >= sentAt + RESEND_WAIT_MS;
  // The recovery set (NX-31-R11, NX-36 S5): after the minute, "Send a new email", "Use a different email" and Apple together.
  const [appleReady, setAppleReady] = useState(false);
  useEffect(() => {
    void appleSignInAvailable().then(setAppleReady);
  }, []);
  // Signed in (the code, the Mail link or Apple just worked) the set is closed, not "unknown send time" and so open: the
  // sheet is still mounted for a few frames, and the set must not draw or be announced at the moment of success.
  const recovery = recoverySet({ sentAt, now, waitMs: RESEND_WAIT_MS, appleAvailable: appleReady, signedIn: hasSessionState(auth.state) });
  // Said once, when the minute passes (a change), never on arrival at a screen that is already open.
  const wasOpen = useRef(recovery.open);
  useEffect(() => {
    if (shouldAnnounceRecovery(wasOpen.current, recovery.open)) announce(k.announceResend);
    wasOpen.current = recovery.open;
  }, [recovery.open, k.announceResend]);
  const address = email.trim();
  // Read at every render, so the pause shows from the fifth wrong code on; `now` only schedules the render when it lifts.
  const pause = codeEntryPause(wrongCodeTimes(address), Date.now());
  const paused = pause.paused;

  // Re-render when the pause lifts, so the field comes back and the paused line goes on their own. `now` re-arms it:
  // a timer that fires while the pause still holds (the phone's clock moved) sets `now`, and this schedules the rest.
  useEffect(() => {
    if (pause.until === null) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, pause.until - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [pause.until, now]);
  useEffect(() => {
    if (!paused && error === 'code_paused') setError(null);
  }, [paused, error]);
  // BL-476, LEGAL-REQ-051: the paused line was the live region, so when it goes nothing is spoken. Say once that a code can be
  // typed again (spoken on iOS, shown in the polite note line for Android, where announce() does nothing) and move focus to
  // the field, which has just become editable. No count, never on arrival.
  const wasPaused = useRef(paused);
  const wasAddress = useRef(address);
  useEffect(() => {
    if (shouldAnnouncePauseEnd(wasPaused.current, paused, wasAddress.current, address)) {
      announce(k.pauseEnded, { queue: true });
      setNote(k.pauseEnded);
      setTimeout(() => field.current?.focus(), 0);
    }
    wasPaused.current = paused;
    wasAddress.current = address;
  }, [paused, address, k.pauseEnded]);

  const verify = async (value: string) => {
    if (busy || inFlight.current || value.length < EMAIL_CODE_MIN_LENGTH || value.length > EMAIL_CODE_LENGTH || !looksLikeEmail(address)) return;
    inFlight.current = true;
    submitted.current = value;
    setBusy(true);
    setError(null);
    setNote(null);
    let r: Outcome;
    try {
      r = await auth.verifyEmailCode(address, value);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    if (r.ok) {
      setPendingEmail(null);
      router.replace('/sign-in/consent');
    } else if (r.error !== 'cancelled') {
      setError(r.error);
      // A wrong code clears and the field takes focus again, ready for the next try.
      setCode('');
      submitted.current = '';
      if (r.error !== 'code_paused') setTimeout(() => field.current?.focus(), 0);
    }
  };

  const onCode = (v: string) => {
    const all = normaliseCode(v);
    const digits = all.slice(0, EMAIL_CODE_LENGTH);
    setCode(digits);
    if (error && error !== 'code_paused') setError(null);
    // More digits came than the target holds (a stray digit and then a pasted 8-digit code): the field keeps the first ones,
    // which may not be the code, so nothing is sent until Continue.
    if (all.length > EMAIL_CODE_LENGTH) return;
    // At the target length, or a whole shorter code that arrived at once (AutoFill or paste of a 6-digit code while the server
    // is still on 6). A code typed one digit at a time that stops short waits for Continue: it may be the start of an 8-digit one.
    // A whole code counts only into an empty field: a stray digit and then a pasted 6-digit code are 7 digits, a wrong code that
    // would use up a try, so they wait for Continue too.
    const arrivedWhole = code.length === 0 && digits.length >= EMAIL_CODE_MIN_LENGTH;
    if ((digits.length === EMAIL_CODE_LENGTH || arrivedWhole) && digits !== submitted.current) void verify(digits);
  };

  const resend = async () => {
    if (inFlight.current) return;
    if (!looksLikeEmail(address)) {
      setError('invalid_email');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let r: Outcome;
    try {
      r = await auth.sendEmailLink(address);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    if (r.ok) {
      setPendingEmail(address);
      setNow(Date.now());
      setNote(k.resent);
      submitted.current = '';
    } else if (r.error !== 'cancelled') {
      setError(r.error);
    }
  };

  // While paused, one line in one live region: the pause, and the ways in that still work (VoiceOver hears both).
  const message = paused ? `${authErrorMessage('code_paused')} ${k.pausedOtherWays}` : authErrorMessage(error);

  const signInWithApple = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let r: Outcome;
    try {
      r = await auth.signInWithApple();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    // Cancelled at Apple's sheet: nothing recorded as a failure, the person stays here.
    if (r.ok) {
      setPendingEmail(null);
      router.replace('/sign-in/consent');
    } else if (r.error !== 'cancelled') setError(r.error);
  };

  // FP-6: refused after the code step (E62): the refused-region screen, never a line under the field or an outage.
  if (error === 'region_refused') return <RegionRefusedScreen />;

  return (
    <SheetFrame
      closeLabel={authCopy.sheet.later}
      closeDisabled={busy}
      footer={
        <Button
          size="lg"
          fullWidth
          loading={busy}
          label={busy ? authCopy.sheet.busy : k.verify}
          disabled={code.length < EMAIL_CODE_MIN_LENGTH || !looksLikeEmail(address) || paused}
          onPress={() => void verify(code)}
        />
      }>
      <SheetTitle>{k.title}</SheetTitle>
      {known ? (
        <View className="gap-2">
          <SentTo email={known} />
          <SheetBody muted>{k.body}</SheetBody>
        </View>
      ) : (
        <View className="gap-4">
          <SheetBody muted>{k.body}</SheetBody>
          <TextField
            label={k.emailLabel}
            value={email}
            onChangeText={setEmail}
            placeholder={authCopy.email.placeholder}
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            inputClassName="min-h-14"
            autoFocus
          />
        </View>
      )}

      <View className="gap-2">
        <Text variant="labelSmall" tone="muted">
          {k.label}
        </Text>
        <View>
          {/* The shared field's focus ring (TextField): 2 pt in `focus`, drawn outside the edge so nothing shifts. */}
          {focused ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: -3,
                left: -3,
                right: -3,
                bottom: -3,
                borderRadius: tokens.radius.md + 3,
                borderWidth: tokens.focusRing.width,
                borderColor: c.focus,
              }}
            />
          ) : null}
          <TextInput
            ref={field}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            value={code}
            onChangeText={onCode}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={EMAIL_CODE_LENGTH + 4}
            editable={!busy && !paused}
            accessibilityLabel={k.label}
            autoFocus={!!known}
            maxFontSizeMultiplier={CODE_TYPE.maxScale ?? undefined}
            selectionColor={c.accent}
            cursorColor={c.accent}
            className={cn('bg-card text-center text-foreground', Platform.select({ web: 'outline-none' }))}
            style={{
              minHeight: tokens.target.capture,
              borderRadius: tokens.radius.md,
              borderWidth: tokens.stroke.control,
              borderColor: c.controlBorder,
              paddingHorizontal: ax ? tokens.space[2] : tokens.space[4],
              fontSize: CODE_TYPE.fontSize,
              letterSpacing: ax ? CODE_SPACING_AX : CODE_TYPE.letterSpacing,
              fontVariant: ['tabular-nums'],
              ...(ready ? { fontFamily: tokens.fontFamily.sansSemiBold, fontWeight: 'normal' as const } : { fontWeight: '600' as const }),
            }}
          />
        </View>
      </View>

      {/* While waiting, the one thing that is true whatever happens with the email (errors.network's first sentence),
          and only when this phone holds a book: on a fresh install there are no letters here to be safe. */}
      {message ? (
        <ErrorLine message={message} />
      ) : active ? (
        <Text variant="subhead" tone="muted">
          {k.lettersSafe}
        </Text>
      ) : null}
      {/* "A new email is on its way." also while paused: the new email's link works then too. */}
      {note && (!message || paused) ? (
        <Text variant="subhead" tone="muted" accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}

      <View className="gap-1">
        {Platform.OS === 'ios' && (
          <Button size="lg" fullWidth variant="outline" label={k.openMail} onPress={() => void Linking.openURL('message:').catch(() => {})} />
        )}
        {/* Offered while paused too: the new email's link signs in (F02-U14); sending never clears the pause. */}
        <QuietButton label={k.resend} onPress={() => void resend()} disabled={busy || !canResend} />
        {!canResend && (
          <Text variant="footnote" tone="muted" className="text-center">
            {k.resendWait}
          </Text>
        )}
        <QuietButton
          label={k.differentEmail}
          disabled={busy}
          onPress={() => {
            setPendingEmail(null);
            if (router.canGoBack()) router.back();
            else router.replace('/sign-in/email');
          }}
        />
        {/* After the minute: Apple joins the two options above, then one plain help line, then the trouble link. */}
        {recovery.options.includes('apple') ? <AppleButton signIn disabled={busy} onPress={() => void signInWithApple()} /> : null}
        {recovery.open ? (
          <Text variant="footnote" tone="muted" className="text-center">
            {k.noMailHelp}
          </Text>
        ) : null}
        <QuietButton label={copy.auth.troubleButton} onPress={() => setHelpOpen((v) => !v)} />
        {helpOpen ? (
          <Text variant="subhead" tone="muted" accessibilityLiveRegion="polite">
            {copy.auth.noEmailHelp}
          </Text>
        ) : null}
      </View>
    </SheetFrame>
  );
}
