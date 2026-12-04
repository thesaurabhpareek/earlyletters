// Moved from apps/mobile/src/lib/reminders/copy.ts on 3 Oct 2026; that file now re-exports this one.
/**
 * Reminder words. Written to VOICE.md: no dashes, curly quotes, ellipses or
 * emoji; no streaks, counts of days, "missed" or guilt.
 *
 * Neutral notification copy is used when "Names in notifications" is off
 * (the default, DECISIONS D-025, C-REQ-009): nothing on the lock screen names
 * a child. Variant order matches `copy.notifications.evening`, so a variant id
 * means the same idea with or without names.
 */
const NEUTRAL_TITLE = 'Something for the book today';
const LOCK_BODY_NEUTRAL = 'Whenever you have a minute.';

export const reminderCopy = {
  neutral: {
    evening: [
      { title: 'A minute to write?', body: 'One thing about today is plenty. A sentence will do.' },
      { title: 'A letter tonight?', body: 'What made you smile today? Say it out loud and keep it.' },
      { title: 'A minute for the book?', body: "Say whatever's on your mind. A line is plenty." },
      { title: 'A few words tonight?', body: 'A line or two for the book.' },
      { title: 'One small thing', body: 'What happened today that you want to remember?' },
      { title: 'Say a few words', body: 'Talk or type, whichever is easier.' },
      { title: 'Before you sleep', body: 'A line from today? Or tap Not much today.' },
      { title: 'A page for {weekday}', body: 'Something from today for the book?' },
    ],
    // TODO(founder): PROPOSED, needs word approval (BL-966c; E45, E82, G-D21 default). With names off a month or birthday
    // note carries no month number, age, "A year of letters." or "birthday": one fixed title and one fixed body
    // (`days.lock.body.neutral`, no {child} in any switch state). Names on use `en.notifications` (NS-13-R24).
    lockBody: LOCK_BODY_NEUTRAL,
    monthOpen: { title: NEUTRAL_TITLE, body: LOCK_BODY_NEUTRAL },
    birthday: { title: NEUTRAL_TITLE, body: LOCK_BODY_NEUTRAL },
    birthdays: { title: NEUTRAL_TITLE, body: LOCK_BODY_NEUTRAL },
    // PROPOSED words, behind the G3 words gate (NS-18-R3; WORDS.md D-S10.typedDay). A day the parent typed: this title
    // always, and this body unless the day-names switch is on (then the body is their words, unchanged).
    typedDay: { title: 'A day you wanted to remember', body: 'Tap to see the words you added for today.' },
    // PROPOSED words, behind the G3 words gate (WORDS.md D-S10 section 18.4: `days.lock.title.neutral` and
    // `days.lock.body.neutral`). A ticked library day: one fixed title and body, whatever the day and however many days
    // share the date; never its name, id or tradition (NS-46-R4, R8, R39).
    libraryDay: { title: NEUTRAL_TITLE, body: LOCK_BODY_NEUTRAL },
    // Approved as written by CDesO-53 (BL-873; NX-39-R17, NX-39-R25, NX-39-R26). A local reminder on a day the parent
    // typed on the occasions screen (R25). Fixed keys, picked when scheduled, carrying nothing from the library (R26):
    // no occasion name, place, photo, count or {child}, and none of "waiting", "missed", "still", "forgot", "don't"
    // (R17). The same lines whatever the day is, so the lock screen never hints at what the parent typed.
    // Nothing reads these yet. Whatever change switches `typedDayCopy` to them must also list them in the lock-screen
    // allowlist in `apps/mobile/src/lib/reminders/payload.ts`, or names-off notes fall back to the neutral line;
    // test/typed-day-reminders.test.ts holds them to the rules.
    typedDayLines: [
      { title: 'A day you added', body: "Anything you'd like to say about it?" },
      { title: "How's the day going?", body: 'Talk or type a line about it.' },
      { title: 'Anything for the book?', body: 'One thing about the day is enough.' },
      { title: 'A word about the day?', body: 'Say it or type it, whenever suits you.' },
    ],
  },
  /** Two or more books turn a month on the same day (twins, or siblings born on the same day of the month). */
  together: {
    // Each book's own new month (BRAND.md glossary: month, never chapter); the title is used when the month numbers differ.
    monthTitle: 'A new month begins',
    monthBodyNames: 'A new month is open for {child}.',
    monthBodyNeutral: 'A new month is open in each book.',
  },
  /**
   * The two reassurance lines. Once a sheet in front of the iOS alert; since CDesO-3 (1 Nov 2026) the switch goes
   * straight to the alert and these lines are the Reminders page footer, on screen before the switch is turned on
   * (CCO-10, LEGAL-REQ-007 "an in-app explanation" first; reminders-settings.md 1).
   */
  priming: {
    privacyLine: 'Notifications never show what you write. Names stay off the lock screen unless you turn them on.',
    quietLine: 'Only in the evenings you pick, and never late at night.',
  },
  settings: {
    enabledLabel: 'Reminders',
    howOftenTitle: 'How often',
    eveningsTitle: 'Which evenings',
    timeTitle: 'Time',
    timeLabel: 'Reminder time',
    lateNightClamp: 'Late nights stay quiet.',
    quietHelp: 'Reminders come between 7 AM and 9:30 PM, and stay quiet on a day you have already written.',
    // "Message", never "note", for what the app sends (BRAND.md glossary).
    monthNotesLabel: 'Month and birthday messages',
    monthNotesHelp: 'A short message on the day a new month begins in each book, and on birthdays.',
    namesHelpOff: 'Notifications leave child names off the lock screen.',
    namesHelpOn: 'Notifications can show names on the lock screen.',
    deniedTitle: 'Notifications are off',
    deniedBody: 'Turn them on in Settings to get these reminders.',
    openSettingsButton: 'Open Settings',
    // After returning from Settings with permission granted (S34), and after "Yes, evenings" on the card.
    onToast: 'Reminders are on.',
    // The action on that toast after the card: opens Settings, Reminders.
    changeButton: 'Change',
    // Inline choices (reminders-settings.md 2): iOS settings save on change, so the page says so once.
    savesAsYouGo: 'Changes save as you go.',
    previewTitle: 'How it will look',
    // From the planner's first planned notification; recomputed on every change.
    nextLine: 'Next: {weekday} at {time}.',
    // VoiceOver only, before the Next line, 600 ms after the last change.
    saved: 'Saved.',
    // Reminders on, iOS says no: the intent is kept, nothing is scheduled.
    notSendingYet: 'Not sending yet.',
    // rescheduleReminders could not schedule (it no longer swallows the error).
    scheduleFailed: "Couldn't set your reminders.",
    // The month row while no included book has a birth date yet.
    birthDateNote: 'Starts once a birth date is added.',
    // iOS Provisional or Deliver Quietly: allowed, but not on the lock screen.
    quietDelivery: 'iPhone delivers these quietly, to Notification Center only.',
    // account-security content.md 4.10, verbatim: with App lock on, names are off and the switch is disabled.
    lockNames: 'Names stay hidden while App lock is on.',
    offSummary: 'Off',
    channelName: 'Reminders',
  },
  /** For VoiceOver and chips. Index = Date.getDay(). */
  weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  weekdaysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
} as const;
