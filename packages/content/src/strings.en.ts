// All in-app copy (English).
// Placeholders: {name}, {child}, {signsAs}, {count}, {month}, {weekday}, {year}, {inviter},
// {a} and {b} (two names joined), {minutes} and {seconds}, {letters} and {notes} (counted phrases).
// {app} is the public name. It is filled from packages/brand when the app loads this copy
// (apps/mobile/src/lib/copy.ts), so the name is never typed in in-app copy (CLAUDE.md).
// v1.0 family scope is co-parent only (Brief decision 5). Keys marked "v1.1" are for other family members
// (grandparents, contributors, approvals); the app hides those paths in v1.0 and no public copy uses them.
// Keys ending in "button", "cta" or "action" are button labels (22 characters or fewer).
// Keys ending in "link" are text links and may run longer. Keys ending in "A11y" are
// VoiceOver labels or hints, never shown on screen.
//
// v1.0 scope (docs/DECISIONS.md, founder decisions of 3 Oct 2026): letters are spoken in one of 7
// languages (D-056), one per letter, with no Hindi-English mixing in one sentence until v1.1 (D-059);
// family at launch is the co-parent only (D-055); recordings stay on the phone that made them and in
// that person's own iPhone backup, with Export as the second copy (D-085 amends D-073: our own encrypted backup
// needs sign-in and a server, so it returns with them; no copy may claim it before then); family members hear each other's recordings only
// from v1.1 (D-059); Read together plays recordings on this phone with no word highlight (D-059).
// Copy must not promise any of those early.
// Privacy is said calmly and the same way everywhere: see `trust` and VOICE.md (D-061).
//
// Experience pass (docs/design/EXPERIENCE_PASS_2026-10.md, package P0): keys marked
// "retired by EXPERIENCE_PASS_2026-10; delete in P7" are no longer shown once their screen package lands.
// They stay until P7 so screen code that still reads them keeps compiling. Never reuse their words.
// Keys marked "held until Pn" keep their old words on purpose: today's screen would show the new words wrongly.
// The new words are in section 4 of the spec, and that package switches them together with its screen.

import { brand } from '@scribe/brand';

export const en = {
  app: {
    name: "{app}",
    category: brand.category,
    tagline: brand.tagline,
    // One descriptor everywhere (BRAND.md glossary; positioning A, D-139).
    oneLine: "{app}: letters to your child, in your own words and voice.",
  },

  common: {
    continueButton: "Continue",
    backButton: "Back",
    doneButton: "Done",
    saveButton: "Save",
    cancelButton: "Cancel",
    skipButton: "Skip for now",
    notNowButton: "Not now",
    tryAgainButton: "Try again",
    undoButton: "Undo",
    closeButton: "Close",
    editButton: "Edit",
    playButton: "Play",
    pauseButton: "Pause",
    signature: "From {signsAs}",
    // Two or more names: "Asha and Dev", "Asha, Dev and Nina" (the app joins the first ones with commas).
    andJoin: "{a} and {b}",
  },

  // Tab titles (experience pass S57): they move here from apps/mobile/src/app/(tabs)/_layout.tsx.
  tabs: {
    // Founder, 11 Nov 2026: Home, Book, Me, in every build. Label-only renames: the route files stay index.tsx and you.tsx,
    // and the keys stay `tonight` and `you`. Family is never a tab, so there is no `family` key.
    tonight: "Home",
    book: "Book",
    you: "Me",
  },

  onboarding: {
    // SET-05: said where a step needs the child and no name is typed yet (onboarding.tsx used to type it).
    childFallback: "your child",
    welcome: {
      title: "{app}",
      subtitle: "Letters to your child, in your own words and voice.",
      body: "Talk for a minute, or type a few lines. Each letter is there for {child} to read, and to hear if you spoke it.",
      // Founder decision F5 (1 Nov 2026): said once at setup, in the store build; the same words as billingCopy.membership.line.
      // An alpha build shows billingCopy.alpha.note here instead (billing/alpha.ts plusLineFor).
      freeLine: "Your first two letters are free. After that, Plus keeps the book growing. Reading, listening and your copy stay free.",
      startButton: "Begin the book",
      signInButton: "I already have a book",
      joinButton: "I was invited",
    },

    promise: {
      title: "It stays in your words.",
      // S04, directly under the title: the true promise (D-133), then the two other claims. The title and this line
      // are the sanctioned sentence, "It stays in your words. Every change is marked, and your original recording is
      // kept unchanged." Every build uses it, the alpha included (founder, 31 Oct 2026).
      body2: "Every word we change is marked, and your original recording is kept unchanged. We never rewrite your words, shorten them or write for you.",
      // The promise specimen (S04). The sample's raw words are cleaned at runtime by the real engine in packages/core,
      // verifyEdits included, and render whatever it returns. They are fictional and name no child.
      sampleLabel: "For example",
      sampleRaw: "Today, um, you you held the spoon all by yourself.",
      sampleHint: "Word for word marks every small fix. Tap one to put it back.",
      // First run only: backup cannot be on yet, so "on this phone" is true here (lawyer-2 H4).
      recordingBody: "The recording is kept on this phone, so one day {child} can hear you say it.",
      privateNote: "Private by default. You choose what goes in the book.",
      cta: "Continue",
    },

    child: {
      title: "Who is this book for?",
      nameLabel: "Name",
      // The second and later name rows (twins or more).
      nameLabelMore: "Another child's name",
      // Short enough for the serif 22 pt name field on a 375 pt phone: 272 of 302 pt, where "First name, or the name you use at home" (421 pt) was clipped.
      namePlaceholder: "First name, or a nickname",
      // NX-36 S7 (account-first first run): the name is optional, the date is not. Each needs founder word approval.
      nameOptionalLabel: "Name, if you like",
      nameOptionalHelp: "You can add a name later.",
      // SET-04: the born or expecting choice has its own question and option, so "Birthday" is said once, above the
      // date field. No {child}: with twins the step has more than one name.
      bornQuestion: "Here yet, or on the way?",
      bornLabel: "Born",
      birthdayLabel: "Birthday",
      expectingLabel: "Not here yet",
      expectingHelp: "Letters written before the birth go in Before You.",
      dueDateLabel: "Due date",
      // Twins: removes an extra name row.
      removeA11y: "Remove {child}",
      addAnotherButton: "Add another child",
      // Twins or more, same birthday or due date, during first run (PRD.md K-12).
      addAnotherHelp: "Twins or more? Each child gets their own book.",
      // Why Continue is waiting (shown in words, never only a greyed button).
      needNameMany: "Fill in or remove this name to continue.",
      needBirthday: "Choose {child}'s birthday to continue.",
      needDueDate: "Choose the due date to continue.",
      chooseDate: "Choose a date",
      bornToday: "Born today",
      // A long name: said gently, once the field is close to its limit.
      nameLimit: "A name can have up to {n} characters.",
      // Account-first slice 4a (exec council decision, 9 Nov 2026, A).
      // Under the date field, for a signed-in person: so one who picked the wrong sign-in method can notice. {email} is the
      // masked address (a***@example.com); a screen reader says it with spokenAddress (below). Each needs founder word approval.
      signedInAs: "Signed in as {email}.",
      signedInAsLabel: "Signed in as {email}.",
      // How VoiceOver says the masked address inside signedInAsLabel (a screen reader reads "a***" as punctuation):
      // "a, hidden, at example.com". {first} is the one visible character. Needs founder word approval.
      spokenAddress: "{first}, hidden, at {domain}",
      spokenAddressNoFirst: "hidden, at {domain}",
      useAnother: "Use another account",
      useAnotherHint: "Signs out and goes back to the start. Your book isn't made yet.",
      cta: "Continue",
    },

    signsAs: {
      title: "What does {child} call you?",
      // Twins or more: {child} is the joined names, so the verb is plural.
      titleMany: "What do {child} call you?",
      placeholder: "Papa, Mama, Amma, Baba, Dad",
      examplesLabel: "A few ideas",
      // US storefront only (D-087), so "Mommy".
      examples: ["Mama", "Papa", "Amma", "Appa", "Mommy", "Daddy", "Ma", "Baba"],
      notYetHelp: "Not talking yet? Pick the name you hope to hear.",
      preview: "From {signsAs}",
      needSignsAs: "Add what {child} calls you to continue.",
      // Twins or more: {child} is the joined names, so the verb is plural (as titleMany).
      needSignsAsMany: "Add what {child} call you to continue.",
      cta: "Sign my letters",
    },

    dictionary: {
      title: "Your words, spelled your way",
      body: "Add names and home words you use often. They'll be spelled the way you write them.",
      examples: "Like Nani, chhotu, or the name of a stuffed rabbit.",
      addPlaceholder: "Add a word or name",
      addButton: "Add word",
      emptyHint: "You can always add more from Settings.",
      cta: "Continue",
    },

    nameCheck: {
      title: "Say {child}'s name three times",
      body: "So we hear it the way you say it.",
      countLabel: "{count} of 3",
      listeningLabel: "Listening",
      heardLabel: "Heard:",
      correctPrompt: "Is that how you spell it?",
      yesButton: "Yes, that's it",
      fixButton: "Let me spell it",
      spellPlaceholder: "Type it your way",
      doneTitle: "Got it.",
      doneBody: "{child} will be spelled your way in every letter.",
      cta: "Continue",
    },

    // Shown as a card on Tonight after the first letter is saved, never during first run (PRD.md K-02).
    reminder: {
      title: "A gentle nudge, now and then?",
      body: "A couple of evenings a week, at a time you pick, to add to {child}'s book. Never late at night.",
      yesEveningsButton: "Yes, evenings",
      pickTimeButton: "Pick a time",
      timeLabel: "Remind me at",
      noneOption: "No reminders",
      noneHelp: "You can write whenever you like.",
      cta: "Set reminder",
    },

    // v1.0: the co-parent only (Brief decision 5).
    invite: {
      title: "Writing this with someone?",
      body: "Invite {child}'s other parent to add letters of their own, each one signed.",
      addButton: "Invite co-parent",
      laterButton: "Maybe later",
    },

    finish: {
      title: "The book is open.",
      body: "Say one thing about {child} today. That is a letter.",
      cta: "Write the first one",
    },

    // BL-1657 (wired by BL-2144): the calm card when making the book fails at the finish step. What happened, then
    // what's still fine, then one way on. "Still here" and not "on this phone": the answers stay on the screen, while
    // keeping the first-run draft can itself fail quietly (onboarding.tsx). No {child}: with twins the line would need
    // "books". While the card shows it takes the place of `finish.title` and `finish.body`, so the screen never says
    // the book is open and not open at once (CDesO-52's placement condition for BL-2144).
    // Exec reading CDesO-52 (BL-1657): approved as written.
    finishRetry: {
      title: "The book isn't open yet",
      body: "Everything you typed is still here.",
      tryAgainButton: "Try again",
    },
  },

  tonight: {
    greeting: {
      earlyMorning: "Early start, {name}.",
      morning: "Good morning, {name}.",
      midday: "Hello, {name}.",
      afternoon: "Good afternoon, {name}.",
      evening: "Good evening, {name}.",
      night: "The house is quiet, {name}.",
      lateNight: "Still up, {name}. Take your time.",
    },
    // Accessibility hint of the prompt only, never visible (S09).
    promptLabel: "A thought to start with",
    newPromptButton: "Another thought",
    writeFreelyButton: "Just talk",
    speakButton: "Speak",
    typeButton: "Type",
    notMuchButton: "Not much today",
    noteOrLetter: {
      label: "What is this?",
      note: "A note",
      noteHelp: "Something small, right now.",
      letter: "A letter",
      letterHelp: "Something you want {child} to keep.",
    },
    states: {
      ready: "Ready when you are.",
      readyHint: "Tap and talk. Pauses are fine.",
      listening: "Listening.",
      listeningHint: "Say it however it comes.",
      stillHere: "Still here. Take your time.",
      // BL-432: after 30 minutes of one take. Nothing stops and nothing is cut; this only says Finish is there.
      longTake: "This is a long one. Finish whenever you like, or keep talking.",
      paused: "Paused.",
      // Under "Paused." only (BL-1787): auto-lock ends a take that is paused, because only a live take keeps the screen awake (D-087). Says what happens and promises nothing about what is kept.
      pausedLock: "If the phone locks while paused, the recording ends.",
      resumeButton: "Keep talking",
      stopButton: "Finish",
      saving: "Saving your words.",
      saved: "Saved.",
      savedLetter: "Signed and kept.",
      transcribing: "Writing down what you said.",
    },
    typing: {
      placeholder: "Write it the way you would say it.",
      saveButton: "Save",
    },
    // A take that was recorded but not yet read back (TDD 01 3.4).
    draftWaiting: {
      // The first row of a draft card on Tonight: a spoken draft whose words are ready but not shown (S09, P3).
      title: "A recording is ready to read back.",
    },
    // One card per unfinished letter on Tonight, newest first, never a total (S09). A card shows the person's own
    // first words when it has them; these are the state lines and actions. Spoken and waiting for its words reuses
    // `book.waitingForWords`; read back reuses `tonight.afterSave.reviewButton`.
    draft: {
      held: "Waiting to be kept.",
      // Two or more held letters fold into one row on Tonight that opens their list (F14-REQ-041). One held letter
      // keeps its own card, so this line is only ever plural.
      heldMany: "Letters waiting to be kept.",
      heldShowButton: "Show them",
      heldHideButton: "Hide them",
      // Not "Kept": that is the Keep step's word, and this card is not kept yet.
      swept: "Recorded before the app closed.",
      typedA11y: "A letter you started, {date}.",
      pickUpButton: "Pick it up",
      openButton: "Open",
      keepButton: "Keep it",
    },
    // When no draft is waiting and a letter is 28 to 35 days old: the newest one, never a count or a gap,
    // never a private letter (S09, DESIGN_LANGUAGE 12).
    resurfaced: {
      kicker: "A month ago",
      a11y: "A letter from {date}. Opens the letter.",
    },
    // No title here: a private letter reaches this moment too, so a line saying "the book" would be false for it.
    // The saved moment's own line is review.destination.* (rules.test.ts pins that this card has no title).
    afterSave: {
      body: "One more page for {child}.",
      reviewButton: "Read it back",
      doneButton: "Done for tonight",
      anotherButton: "Add another",
    },
  },

  // Listening screen (DESIGN_LANGUAGE 12).
  listen: {
    toChild: "To {child}",
    audience: "Only you, until you add it to the book.",
    elapsedA11y: "{minutes} min {seconds} s recorded",
    // Shown when Listen opens without a tap on Speak (a link, a restored screen): nothing records until the person taps.
    ready: {
      // Listening at rest: the red circle is the start control (BRAND.md glossary phrase).
      hint: "Tap the red circle and talk.",
      // With a screen reader on, the red circle is not seen, so the line names the control instead (BL-1827, PER4-019).
      // Exec reading CDesO-51 (BL-2242): approved as written.
      hintScreenReader: "Double tap Start recording and talk.",
      startA11y: "Start recording",
    },
    discardButton: "Let it go",
    discardTitle: "Let this recording go?",
    discardBody: "It will be removed from this phone.",
    // TODO(founder): PROPOSED, needs word approval (BL-925 for NS-09-R9). Replaces discardBody on Review and Listen
    // once approved; BL-977 switches both screens and retires discardBody. Option A, recommended: the claim NS-09
    // section 19 enables, plus the R9 clause. "From this phone" matches the experience pass's ON_DEVICE_ONLY pattern,
    // which covers only that pass's keys; C avoids it. Every option's "cannot be brought back" meets TDD 08 K2: when
    // the server keeps a let-go held draft (newer words from another phone, or a legal hold:
    // 20261016000000_sync_v1_server.sql:782-784), the phone returns it as ready with its words (sync/merge.ts:585-591).
    // The recording file is gone, but the draft comes back. So counsel reads every option until K2 is ruled.
    // B: "It will be removed, and it cannot be brought back." (no place: also promises the account copy goes).
    // C: "It will be removed from the phone, and it cannot be brought back." (e2e area A).
    discardBodyNoUndo: "It will be removed from this phone, and it cannot be brought back.",
    discardConfirm: "Remove it",
    keepButton: "Keep it",
    // TODO(founder): PROPOSED, needs word approval (BL-925 for NS-09-R6). One row per recording whose let-go has not
    // finished after 3 launches, with Remove now; the same words stay if Remove now does not finish either. Kept here
    // with the other let-it-go words, so the row reads the same whichever screen shows it (Storage, as the card says,
    // or Where your letters live: TDD 08 K3). Option A, recommended (e2e area A): no count, and two rows never both
    // say "One". B: "One recording is still on this phone." (the card's intent; reads as a count).
    letGoStuck: "A recording you let go is still on this phone.",
    removeNowButton: "Remove now",
    removeNowA11yHint: "Tries again to remove this recording.",
    // VoiceOver name of the Pause / Keep talking button. One name for the whole recording, so VoiceOver never re-reads
    // it into the letter when it flips (F04-REQ-041); "Paused." is said once the recording has stopped.
    toggleA11y: "Pause or keep talking",
    // Our own short note before the iOS microphone question, shown once: the first tap on Speak, while iOS has not
    // asked yet (SR-C-05, F04-REQ-034, F04-REQ-047). "Continue" opens the iOS question; "Type instead" is
    // `errors.micDenied.typeButton`. The iOS purpose string itself is `permissions.microphone` (counsel's wording).
    primer: {
      title: "Your phone will ask about the microphone",
      body: "{app} uses it to hear the letters you speak to {child}. It listens only while you record.",
      continueButton: "Continue",
    },
  },

  // Write screen (COMPONENTS 2.8).
  write: {
    label: "Your letter",
    autosaved: "Saved on this phone",
    // Autosave failed; shown in the same place, retried on the next pause.
    notSaved: "Not saved yet",
    // BL-378: past about 100,000 characters. Nothing is cut and the field is never capped (a cap would trim a paste or
    // a composing keyboard); every word is kept and this line only suggests a second letter.
    tooLong: "This is a very long letter. Every word is kept. You can start another letter to say more.",
  },

  // D-084: "Not much today" stores a mark with no text. The app never writes a sentence for the person.
  notMuch: {
    button: "Not much today",
    confirmBody: "Marks today without writing anything.",
    // True at any hour; the same words as `book.quietDay.a11y`.
    savedToast: "Marked as a quiet day.",
    undo: "Undo",
  },

  review: {
    title: "Read it back",
    // The date sheet (F04 6.2 E; F09 6.2 step 6 reuses it on the letter page): a day, or a month of age.
    date: {
      label: "When was this?",
      dayTab: "A day",
      monthTab: "A month",
      // VoiceOver labels, so the sheet title is the only "When was this?" read (Review B on #513).
      tabsLabel: "Day or month",
      dayLabel: "Day",
    },
    // The edit feature is called "Word for word" (D-074) and only where the feature is named (D-086: the promise,
    // Settings, store, website). Here, plain words: a "small fix" is named by what happened, and "Exactly as said"
    // is said only when it is true. Never "edit", "correct", "clean" or "tidy" in text a person reads.
    // The letter sheet's header row, left (S17). The right side is `common.signature`.
    headerTo: "To {child} · Month {month}",
    headerToNewborn: "To {child} · The first weeks",
    headerToBefore: "To {child} · Before You",
    // Writing down a take (BL-399, J05-03): the waiting card says it is working, that the voice is kept and that
    // Review can be closed. After 15 s with no progress it says so plainly and offers Keep or Type.
    waitingBody: "Listening back to what you said. Your voice is kept. You can close this and come back to it from Tonight.",
    waitingSlow: "This is taking longer than usual. Your voice is kept, and you can close this.",
    laterButton: "Read it back later",
    // Keep the recording tapped while the save is still running (the hung-save case, #618): nothing is kept yet, so say so.
    keepStillSaving: "This recording is still being saved. Give it a moment, then tap Keep again.",
    // The take's file is missing, or the take ended before any sound (S16). Never claims a recording is kept.
    missingFile: {
      title: "The recording didn't save",
    },
    // BL-379: under about a second, with no words from it. Let it go comes first; nothing is removed without a confirm.
    shortTake: {
      title: "That was very short",
      body: "Keep it, or let it go?",
    },
    // TODO(founder): PROPOSED, needs word approval (BL-925; NS-09-R4a, R4b). Let it go was confirmed but the phone
    // would not remove the file yet: one muted line under the words, once for that recording on that Review visit,
    // read by VoiceOver once the screen settles (BL-926). Shown only when the row is still marked discarding (the
    // delete threw); letItGo also returns false for a missing draft or a row removal that failed after the file went.
    // What the code does: the launch sweep tries again once per launch, after the first frame (sweep.ts:152-153).
    // The failure counter (NS-09-R15) and the Storage row (R6) are not built, and Remove now can fail again.
    // No "we" (only the sanctioned promises say it), and none of "failed", "error", "deleted everywhere", "instantly".
    // Option A, recommended: says only what the sweep does. B: "This recording is still on this phone. {app} will
    // finish removing it." (the card's intent; a promise of completion the code retries but cannot ensure).
    // C: "This recording is not removed yet. {app} tries again each time it opens." (e2e area A; the sweep runs at
    // launch, not each time the app comes back from the background).
    letGoPending: "This recording is still on this phone. {app} will try again the next time it starts.",
    emptyTake: {
      title: "Nothing was recorded",
      body: "The recording ended before any sound came in.",
    },
    // Review opened with nothing to read back (a stale link, S23). `errors.generic` stays for real failures.
    noDraft: {
      title: "Nothing to read back here",
      button: "Go to the book",
    },
    // A save that failed: a caution line above the primary, which reads "Try again" for that attempt (S17).
    // What happened, then where the words are (LNG-05).
    saveFailed: "That didn't save. Your words are still here.",
    // The one view control, "With small fixes | Exactly as said": the view and the choice for this letter, until it is saved.
    view: {
      fixes: "With small fixes",
      exact: "Exactly as said",
      a11y: "How this letter reads",
    },
    changesLabel: "{count} small fixes",
    changesLabelOne: "1 small fix",
    // The folded count row (spec 14, BL-1788). It describes the marks that exist and nothing wider: no "every",
    // "all" or "exactly" (QD-06, D-169 item 2). Same count as changesLabel; the marked clause is the only addition.
    changesMarked: "{count} small fixes, marked in your words.",
    changesMarkedOne: "1 small fix, marked in your words.",
    // Spoken hints of the count row. The open or closed state is spoken by the control, not by these words.
    foldOpenHint: "Shows the fixes and how this letter reads.",
    foldCloseHint: "Folds them away.",
    // Zero fixes, three honest wordings.
    noChanges: "Nothing to fix here.",
    noChangesAfterUndo: "Every fix put back.",
    // A language with no fix rules yet: never a "nothing needed fixing" claim there.
    noChangesNoRules: "Nothing was changed.",
    originalLabel: "Exactly what you said",
    cardYouSaid: "You said",
    cardNowReads: "Now it reads",
    cardTakenOut: "Taken out",
    // A fix that changed a word: "Usher to Asha".
    rowChange: "{a} to {b}",
    undoEditButton: "Put it back",
    putBackToast: "Put back.",
    editTextButton: "Change words",
    editA11yHint: "Small fix. Double tap to see what you said.",
    removedA11y: "Words taken out here",
    removedWordsA11y: "Taken out: {name}",
    toChildA11y: "To {child}. Change",
    // A recording kept before the words are ready on this phone (ADR 0001, TDD 03 FM-9).
    voiceOnlyButton: "Keep the recording",
    waiting: {
      title: "Your voice is kept",
      body: "Your words will appear once the download finishes.",
    },
    // Development builds only: the sample transcriber's words are never saved.
    dev: {
      sampleBanner: "Sample words for testing, not your recording.",
      sampleNotSaved: "Sample words are never saved. Keep the recording only, or type it.",
    },
    // Each fix is named by what happened, never by category (D-086).
    edits: {
      filler: {
        label: "Took out a sound",
        explain: "An um or an uh, taken out.",
      },
      falseStart: {
        label: "Took out a restart",
        explain: "A sentence begun twice. The second try is kept.",
      },
      repeat: {
        label: "Took out a repeat",
        explain: "A word said twice in a row. One is kept.",
      },
      misheardName: {
        label: "Spelled your way",
        explain: "A misheard name, spelled your way.",
      },
      punctuation: {
        label: "Punctuation",
        explain: "Commas and periods, where you paused.",
      },
      grammarSlip: {
        label: "One word fixed",
        explain: "A small slip, like \"a apple\". Only that word changed.",
      },
      paragraph: {
        label: "New paragraph",
        explain: "A long pause. A new paragraph starts here.",
      },
      // A punctuation edit that only wrote a character in the author's chosen script (ADR 0014
      // section 4; packages/core describeEdit returns 'script'). Same word, same letters.
      script: {
        label: "Your script",
        explain: "The same word, in the script you chose.",
      },
    },
    lock: {
      button: "Keep this as said",
      explain: "Locked phrases are never fixed, slips and all.",
      lockedLabel: "Kept as said",
      unlockButton: "Allow small fixes",
    },
    destination: {
      title: "Where should this go?",
      addButton: "Add to {child}'s book",
      // Used when the filled `addButton` label would pass 22 characters (a long or two-word name).
      addButtonShort: "Add to the book",
      privateButton: "Keep private",
      // One line under each button, also the button's spoken hint (spec 14 section 5, BL-1788). They say what the
      // button does to the letter. Not shown when a save failed. No printed book (D-010), no other readers.
      addLine: "It goes in the book, and Read together can play it.",
      privateLine: "It stays in your book, marked Private, and Read together skips it.",
      addedToast: "Added to {child}'s book.",
      // The saved moment's chip: where the letter now sits in the book (S21, MOTION 5e).
      filedChip: "Kept in Month {month}",
      filedChipNewborn: "Kept in the first weeks",
      filedChipBefore: "Kept in Before You",
      privateToast: "Kept private.",
      voiceOnlyToast: "Recording kept on this phone.",
    },
    addWordToDictionary: "Add \"{name}\" to your words",
    playButton: "Hear it",
    // One-time card, the first time a spoken letter is transcribed on this install (in-app-disclosures.md section 2).
    firstNote: {
      title: "Please have a read",
      body: "We take out small slips, like an um or a repeat, and mark each one. Tap a mark to see it and put it back. We can mishear a name, so please read it before you save.",
      dismissButton: "Got it",
    },
  },

  quickNote: {
    title: "Quick note",
    subtitle: "Something small, right now.",
    placeholder: "What just happened?",
    speakButton: "Speak",
    typeButton: "Type",
    photoButton: "Add a photo",
    saveButton: "Save note",
    savedToast: "Added to Month {month}.",
    widgetLabel: "Quick note for {child}",
    lockScreenLabel: "Note for {child}",
  },

  book: {
    title: "{child}'s book",
    subtitle: "{app}: Year One",
    yearTitle: "{app}: Year {year}",
    beforeYouChapter: "Before You",
    chapterTitle: "Month {month}",
    // Month openers (S26): the kicker above the numeral (caps by style), then the date range of that month of age.
    // {a} and {b} are the first and last day, for example "September 13 to October 12".
    monthKicker: "Month",
    monthRange: "{a} to {b}",
    // PROPOSED (BL-947, NS-24; B-S07): the "Read a year together" rows in Go to a month. Not shown until the feature is on.
    // monthsHintWithYears replaces the Go to a month hint only when year rows exist; the current hint stays for every other book.
    monthsHintWithYears: "Shows the months and years that have letters.",
    years: {
      sectionTitle: "Read a year together",
      y1: "{child}'s first year",
      y2: "{child}'s second year",
      y3: "{child}'s third year",
      y4: "{child}'s fourth year",
      y5: "{child}'s fifth year",
      yN: "{child}'s year {n}",
      noName: "Year {n}",
      rowA11y: "Opens Read together at the first letter of this year.",
    },
    // PROPOSED (BL-938, NS-22-R3; B-S01, B-S02): the Book header's end control and its sheet title. The hint is given
    // only when the menu holds Hide (two or more books); with one book the menu holds Quiet only.
    menu: {
      label: "More for this book",
      labelA11y: "Quiet or hide this book.",
    },
    // v1.0 makes no notes (S26).
    chapterSubtitleOne: "1 letter",
    chapterLetters: "{count} letters",
    chapterNotes: "{count} notes", // retired by EXPERIENCE_PASS_2026-10; delete in P7
    chapterNoteOne: "1 note", // retired by EXPERIENCE_PASS_2026-10; delete in P7
    chapterMixed: "{letters} and {notes}", // retired by EXPERIENCE_PASS_2026-10; delete in P7
    // A spoken letter kept before its words were ready (TDD 01 OQ-11).
    waitingForWords: "A recording, waiting for its words.",
    // The waiting card's live reason when the words are there to read back.
    waitingReady: "Ready to read back",
    chapterNewborn: "The first weeks",
    thisMonthLabel: "This month",
    signature: "From {signsAs}",
    together: "From {signsAs} and {child}",
    // A month opener's signature line when both parents wrote that month (S26).
    fromTwo: "From {a} and {b}",
    provenance: {
      spokenFixed: "Spoken, with small fixes",
      spokenExact: "Spoken, exactly as said",
      // Another parent's letter: this phone never holds their raw words (book_entries leaves them out), so it cannot
      // know whether any fix was made and says only that the letter was spoken (P5 critics' pass, S8).
      spokenOther: "Spoken",
      typed: "Typed",
    },
    hearLink: "Hear it in {signsAs}'s voice",
    hearShort: "Hear {signsAs}",
    recordingOnPhone: "Recording kept on this phone",
    // The letter page when encrypted backup holds the recording too (S27; option B, D-100, D-102). P8 shows it.
    recordingBackedUp: "Recording kept on this phone and backed up",
    // v1.0: recordings stay on the phone that made them (D-059), so a co-parent's voice is on their own phone.
    recordingElsewhere: "Recording kept on {signsAs}'s phone",
    privateLabel: "Private",
    // D-084: a quiet-day mark is the app's own small line, never a letter: no text, no signature.
    quietDay: {
      label: "A quiet day",
      a11y: "{date}. Marked as a quiet day.",
      remove: "Remove this mark",
      removedToast: "Mark removed.",
    },
    familyLabel: "From family", // v1.1
    filters: {
      all: "All",
      letters: "Letters",
      notes: "Notes",
      family: "Family",
      private: "Private",
    },
    empty: {
      bookTitle: "Your first letter will show up here.",
      bookBody: "Tell {child} one thing about today.",
      bookCta: "Write a letter",
      // v1.1: family members beyond the co-parent.
      familyTitle: "Letters from family will show up here.",
      familyBody: "Invite a grandparent, aunt or uncle to add their words.",
      familyCta: "Invite family",
      privateTitle: "Nothing private yet.",
      privateBody: "Letters you keep private will show up here.",
      searchTitle: "No letters match that word.",
    },
    entryMenu: {
      moveToBook: "Add to book",
      makePrivate: "Make private",
      editButton: "Edit words",
      showOriginal: "Show exactly what I said",
      shareButton: "Share",
      deleteButton: "Delete",
      // Spoken hint on the Delete row: says the result, not the label (BL-1827, PER4-014). The 30 days is `delete.entryBody`.
      deleteHint: "Asks first. It waits in Recently deleted for 30 days.",
      // F09 6.2 step 6: own letters only. Opens the date sheet (`review.date.*`).
      changeDate: "Change the date",
    },
    // A letter dated to a month, not a day (F09-REQ-003, F04-REQ-015): no weekday and no day. Before You uses
    // `beforeYouChapter`.
    dateline: {
      monthOnly: "Sometime in Month {month}",
      monthOnlyNewborn: "Sometime in the first weeks",
      // The age sentence after the day for a letter the Book files in Before You: no birthday yet, or a day before
      // it. Never an age counted from a due date (QE-01).
      beforeBirth: "Before {child} was born.",
    },
    changeDate: {
      // {label} is the month's name in the book: "Month 2", "The first weeks" or "Before You".
      movedToast: "Moved to {label}.",
    },
    // No printed-book prompt: v1 is digital only; printed books are a future launch (PRD.md K-32).
  },

  readTogether: {
    title: "Read together",
    // v1.0: plays the recordings on this phone (D-059); no word highlight yet (D-059).
    subtitle: "Open the book with {child}. Letters spoken on this phone play in the voice that said them.",
    chooseMonth: "Pick a month",
    chooseAuthor: "Letters from",
    everyone: "Everyone",
    startButton: "Start reading",
    playButton: "Play",
    pauseButton: "Pause",
    nextButton: "Next letter",
    previousButton: "Earlier letter",
    replayButton: "Hear it again",
    autoplayLabel: "Keep playing",
    // The dateline (S30): the month first, then who signed it, in the same shape for all three chapters. VoiceOver
    // hears it without the separator ("Month 4, from Mama").
    nowReading: "Month {month} · From {signsAs}",
    nowReadingNewborn: "The first weeks · From {signsAs}",
    nowReadingBefore: "Before You · From {signsAs}",
    // VoiceOver only; the screen shows a hairline progress line, never "1 / 5".
    positionA11y: "Letter {n} of {count}",
    noRecording: "This one was typed. Read it aloud together.",
    recordingElsewhere: "{signsAs}'s voice is on their phone. Read this one aloud together.",
    empty: "Letters you add to the book will be here to read together.",
    // The app adds no sentiment of its own; the letters carry the love (VOICE, the app's own words).
    endOfMonth: "That was Month {month}.",
    // PROPOSED (BL-947, NS-24): {label} is the year row's filled name, "Asha's first year". Before You has its own line.
    endOfYear: "That was {label}.",
    endOfBefore: "That was every letter from Before You.",
    // PROPOSED (BL-1792, spec 13 section 5): "Read from here" on a letter page and on each month in Go to a month.
    // The hints say where reading starts, in plain words, with no count. Not shown until the feature is on.
    fromHere: "Read from here",
    fromHereLetterA11y: "Opens Read together at this letter.",
    fromHereMonthA11y: "Opens Read together at the first letter of this month.",
    endOfBook: "That's every letter so far.",
    againButton: "Read it again",
    nextMonthButton: "On to Month {month}",
    finishButton: "Done reading",
    makeLetterTogether: {
      title: "Write one together",
      body: "Ask {child} a question and record the answer, together.",
      cta: "Write together",
    },
  },

  // v1.1 except `title`: invites for family beyond the co-parent, contributor welcome, approvals and the
  // contributor's own view. The app hides these paths in v1.0 (Brief decision 5).
  family: {
    title: "Family",
    invite: {
      title: "Invite someone to write",
      body: "They can send letters to {child}. You choose which ones go in the book.",
      nameLabel: "Their name",
      signsAsLabel: "What does {child} call them?",
      signsAsPlaceholder: "Nani, Dadi, Grandpa, Aunty",
      relationLabel: "Who are they to {child}?",
      sendButton: "Send invite",
      copyLinkButton: "Copy invite link",
      sentToast: "Invite sent to {signsAs}.",
      pendingLabel: "Invited",
      resendButton: "Send again",
      removeButton: "Remove",
    },
    shareMessage: {
      imessage: "Hi {signsAs}, it's {inviter}. I'm keeping a memory book of letters for {child}, and I'd love yours in it. Just talk, and your words and voice are kept for {child}. This link opens the free app on your iPhone, or helps you get it:",
      whatsapp: "{signsAs}, it's {inviter}. We're making a book of letters for {child}. Will you add yours? You just talk, in your own words. Get the free app and join here:",
      short: "{inviter} would love your letters in {child}'s book.",
    },
    contributorWelcome: {
      title: "Welcome, {signsAs}.",
      body: "{inviter} is keeping a book of letters for {child}. Yours can be part of it.",
      howTitle: "How it works",
      howStep1: "Tap the red circle and talk.",
      howStep2: "It stays in your words. Every word we change is marked, and your original recording is kept unchanged.",
      howStep3: "{inviter} adds your letter to {child}'s book.",
      voiceNote: "Your recording is kept on your phone too, so one day {child} can hear you tell it.",
      privacyNote: "Only {child}'s parents see your letters until they go in the book.",
      cta: "Write my first letter",
      firstPrompt: "Tell {child} about the first time you met.",
    },
    approval: {
      listTitle: "Letters from family",
      newBadge: "New",
      cardTitle: "A letter from {signsAs}",
      cardBody: "{signsAs} wrote to {child}. Would you like it in the book?",
      addButton: "Add to the book",
      keepAsideButton: "Keep it aside",
      keepAsideHelp: "It stays just outside the book. {signsAs} will not be told.",
      thankButton: "Send a thank you",
      thankMessage: "Your letter is in {child}'s book. Thank you, {signsAs}.",
      addedToast: "{signsAs}'s letter is in the book.",
      settingLabel: "Add family letters automatically",
      settingHelp: "Skip the check and add every letter from {signsAs} straight to the book.",
    },
    contributorBook: {
      title: "Your letters to {child}",
      inBookLabel: "In the book",
      waitingLabel: "With {inviter}",
      emptyTitle: "Your first letter is waiting to be written.",
    },
  },

  notifications: {
    // TODO(founder): PROPOSED, needs word approval (BL-966c; NS-32-R13, NS-13-R33; words-packet row 18, option A). The
    // one line iOS shows for a reminder when previews are hidden. No name, count, day or brand.
    previewPlaceholder: "Something for the book, whenever you have a minute.",
    evening: [
      { title: "A minute for {child}?", body: "Tell {child} one thing about today. A sentence will do." },
      { title: "A letter tonight?", body: "What made you smile today? Say it out loud and keep it." },
      { title: "A minute for {child}'s book?", body: "Say whatever's on your mind. A line is plenty." },
      { title: "A few words tonight?", body: "A line or two for {child}'s book." },
      { title: "One small thing", body: "What did {child} do today that you want to remember?" },
      { title: "Say a few words to {child}", body: "Talk or type, whichever is easier." },
      { title: "Before you sleep", body: "Something {child} did or said? Or tap Not much today." },
      { title: "A page for {weekday}", body: "Something from today for {child}'s book?" },
    ],
    gentleReturn: {
      title: "{child}'s book is right here",
      body: "Open it whenever you like. A few words are enough.",
    },
    // v1.1: familyLetter and familyAdded.
    familyLetter: {
      title: "A letter from {signsAs}",
      body: "{signsAs} wrote something for {child}. Take a look.",
    },
    familyAdded: {
      title: "Your letter is in the book",
      body: "{inviter} added your letter to {child}'s book. Thank you.",
    },
    monthOpen: {
      title: "Month {month} begins",
      body: "A new month in {child}'s book is open.",
    },
    birthday: {
      title: "Happy birthday to {child}",
      body: "A year of letters. Want to read them together today?",
    },
  },

  moments: {
    firstLetter: {
      title: "The first letter.",
      body: "Every book starts with one. This one is in your words.",
    },
    letters10: {
      title: "10 letters.",
      body: "Ten letters for {child}.",
    },
    letters50: {
      title: "50 letters.",
      body: "Fifty letters for {child}.",
    },
    letters100: {
      title: "100 letters.",
      body: "A hundred letters to {child}, every one in your words.",
    },
    letters365: {
      title: "365 letters.",
      body: "365 letters for {child}, in your words.",
    },
    firstMonthComplete: {
      title: "Month {month} is in the book now.",
      body: "{count} letters, there for {child} to read one day.",
      cta: "Read this month",
    },
    // v1.1.
    firstGrandparentLetter: {
      title: "{signsAs} wrote to {child}.",
      body: "Another voice joins the book.",
    },
    firstReadTogether: {
      title: "You read it together.",
      body: "The first of many times {child} will hear these letters.",
    },
    monthSummary: "{count} letters this month",
    monthSummaryFamily: "{count} letters from family this month", // v1.1
    dismissButton: "Close",
  },

  settings: {
    title: "Settings",
    sections: {
      book: "The book",
      voice: "Recordings",
      words: "Your words",
      family: "Family",
      reminders: "Reminders",
      data: "Your data",
      // Labels the emails point to (customer review CUS-03): "Settings, Plan, Manage subscription" and friends.
      plan: "Plan",
      account: "Account",
    },
    // Settings > Plan. Every billing email and the Subscription terms name these exact labels.
    plan: {
      manageLabel: "Manage subscription",
      refundLabel: "Request a refund",
      // Plus reaches a co-parent only through Apple Family Sharing (Terms 14.12, D-080).
      includedByFamilySharing: "Included through Family Sharing",
      familySharingHelp: "Plus is shared through Apple Family Sharing. {child}'s other parent gets it too if you are in the same Apple family. Otherwise each of you has your own plan, and everything free stays free for both of you.",
    },
    // Settings > Account. The sign-in emails name these exact labels.
    account: {
      emailLabel: "Sign-in email",
      methodsLabel: "Sign-in methods",
      signOutButton: "Sign out",
      signOutOthersButton: "Sign out other devices",
    },
    signsAsLabel: "Sign my letters as",
    childLabel: "Child",
    birthdayLabel: "Birthday",
    dictionaryLabel: "Names and words",
    dictionaryHelp: "Spelled your way, every time.",
    // D-074: the edit feature's changes are small fixes, marked and undoable. The Settings switch is labelled with
    // what On means, `tidyOn` (founder, build 1: "Word for word" read as the opposite of what On does), and the
    // footer names both choices. `tidyOff` names the Off choice and the 1 Dec two-choice picker.
    tidyOn: "Small fixes, marked",
    tidyOff: "Exactly as said",
    tidyHelp: "With this on, new letters open with small fixes marked, and you can put any of them back. With it off, they open Exactly as said, with every um and false start. Either way, we never rewrite your words.",
    // D-085 (amends D-073): v1.0 has no backup of our own; onPhone* is the honest line. Our encrypted backup,
    // with its strings, returns with sign-in and a server (v1.1).
    recordings: {
      title: "Recordings",
      keepLabel: "Keep recordings",
      onPhoneTitle: "Kept on this phone",
      onPhoneBody: "Recordings are kept on this phone and in your iPhone's own backup, if you use one. Export any time to keep a copy of your own.",
      // Option B (D-100, D-102; experience pass S42): the Recordings card with our encrypted backup off, and on.
      // Nothing shows these until P8 builds the backup screens.
      onPhoneBodyBackupOff: "Recordings are kept on this phone and in your iPhone's own backup, if you use one. Our encrypted backup can keep them too, so they come back on a new phone.",
      backedUpTitle: "Kept on this phone and backed up",
      // Disclosure text with "we" (D-102, counsel item C7): it names the recovery key we hold. Counsel must approve it
      // before any screen shows it; `P0_WE_ALLOWED` in test/support/copy-surfaces.ts (enforced by rules.test.ts) allows its "we" for that reason only.
      backedUpBody: "Recordings are kept on this phone and in our encrypted backup. We hold a recovery key under strict, logged access, so they can come back on a new phone. We never listen to them, sell them or use them to train models.",
      exportFooter: "Export any time to keep a copy of your own.",
      storageUsed: "{count} MB used on this phone",
      // Audio the launch sweep found with no letter while no book existed (TDD 01 3.2.4). Never deleted.
      orphansTitle: "Recordings without a letter",
      orphansOne: "1 recording on this phone is not part of a letter yet. It stays on this phone.",
      orphansMany: "{count} recordings on this phone are not part of a letter yet. They stay on this phone.",
      // D-085: a take a kill cut off that would not open is kept, never dropped. Counts as a plain sentence.
      unplayableTitle: "Recordings that may not play",
      unplayableOne: "This recording may not play. Export keeps the file.",
      unplayableMany: "{count} recordings may not play. Export keeps the files.",
    },
    export: {
      title: "Export",
      button: "Export everything",
      preparing: "Gathering every letter. This can take a minute.",
      ready: "Your export is ready.",
      whereItGoes: "You choose where to keep it, for example in the Files app.",
      // D-085: no claim of a backup. The date is when a copy was last prepared, not proof it was saved.
      lastExport: "Last export: {date}",
      neverExported: "Not exported yet",
      exportNudge: "Save a copy of your book in Files or iCloud Drive. It is yours to keep.",
    },
    delete: {
      entryTitle: "Delete this letter?",
      entryBody: "It waits in Recently deleted for 30 days.",
      entryConfirm: "Delete letter",
      entryToast: "Letter deleted.",
      recentlyDeleted: "Recently deleted",
      restoreButton: "Restore",
      // D-085: Recently deleted shelf (30 days, Restore, Erase now).
      keepButton: "Keep it",
      shelfHelp: "Letters you delete wait here for 30 days.",
      shelfEmpty: "No deleted letters.",
      deletedOn: "Deleted {date}",
      // A future date, so it never reads as already done (S38).
      erasesOn: "Kept here until {date}",
      eraseNow: "Erase now",
      eraseNowTitle: "Erase this letter now?",
      // Option B (D-100): a synced letter is not only on this phone, so the erase lines name no place.
      // Counsel claims review (listed in the P0 pull request).
      eraseNowBody: "The letter and its recording are erased from this phone. Backups and exports you already saved are not changed.",
      // After Restore (S38), with "Open"; {child} is the restored letter's book.
      restoredToast: "Back in {child}'s book.",
      // Restore when no book can be named (the letter's book is gone and none is open): the same line without a name,
      // so the toast never reads "Back in 's book." (P5 critics' pass, L9).
      restoredToastNoName: "Back in the book.",
      // Restore refused because the letter's book is one this person left (BL-1959). What did not happen, then what is true.
      restoreRefusedToast: "That letter wasn't restored. Its book is one you left.",
      // The toast action after Restore (S38).
      openButton: "Open",
      // After Erase now. It carries no action, so it may time out.
      erasedToast: "Letter erased.",
      // Erase now when the recording's file could not be removed: the letter was not erased, the row stays for another try
      // (D-085, file first). What did not happen, then what is true; it makes no claim about the recording's file.
      eraseFailedToast: "That letter wasn't erased. It's still in Recently deleted.",
      bookTitle: "Delete the whole book?",
      bookBody: "Every letter in {child}'s book will be removed from this phone and from our servers. Every recording will be removed from this phone.",
      bookBodyCoParent: "{child}'s book stays with your co-parent. Your own letters and recordings in it will be removed.",
      bookUndo: "You have 30 days to change your mind. After that, it cannot be restored.",
      bookExportFirst: "You can export everything first, free.",
      bookConfirm: "Delete the book",
      // Rev (F17 6.2 D step 4, section 13 Q8): the same typed word as account deletion, not the child's name.
      bookTypeToConfirmLabel: "Type delete to confirm",
      bookTypeWord: "delete",
      // BL-387, F17 6.2 D: a phone that never signed in. The book is only here, so the line names no server.
      bookBodyThisPhone: "Every letter and recording in {child}'s book will be removed from this phone.",
      // Child settings row (F17 6.2 D step 1), under Hide this book.
      deleteBookRow: "Delete this book",
      // Back out of the book delete flow.
      bookKeep: "Keep the book",
      bookDeletedToast: "{child}'s book is in Recently deleted.",
      // Recently deleted: a deleted book waits as one card (F17 6.2 D step 5).
      bookCardTitle: "{child}'s book",
      restoreBookButton: "Restore the book",
      bookRestoredToast: "{child}'s book is back.",
      bookEraseNowTitle: "Erase {child}'s book now?",
      bookEraseNowBody: "Every letter and recording in it is erased for good.",
      bookErasedToast: "Book erased.",
      // A file would not go: the erase is already begun, so the book leaves Recently deleted and the next launch finishes it.
      bookEraseFailedToast: "The book wasn't erased yet. The erase will finish the next time the app opens.",
      accountTitle: "Delete your account",
      accountConfirm: "Delete account",
      // Shown while a deletion request is in its 30-day grace period. The date is shown beside it.
      accountScheduledTitle: "Your account is set to be deleted",
      accountScheduledDateLabel: "Deletion date",
      cancelDeletionButton: "Cancel deletion",
    },
    // Erase everything on this phone (BL-387; F17 6.2 F step 1; DATA-REQ-024). Signed out only. Claims here are
    // proven by apps/mobile/test/erase-all.test.ts (rows and files gone, no request sent, the free count reset).
    erase: {
      rowLabel: "Erase everything on this phone",
      // Final strings: proposals/account-security/content.md 4.11 (design 2.12), word for word: title, body, exportFirst,
      // exportButton, button, confirmTitle, confirmBody, confirmButton, busy, doneA11y. `failed`, `backups` and
      // `plusStays` are the council's wording of 8 Nov (founder decision), not 4.11's.
      title: "Erase everything on this phone",
      heading: "What is erased",
      body: "This removes every book, letter and recording from this iPhone, and your settings. We hold no copy.",
      // D-083: the free count starts again, because the person asked for deletion. Store build only, last of the
      // notes and in the same muted style as the others (council on #520, founder decision of 8 Nov).
      freeLetters: "Your free letters start again.",
      // F17 6.2 F step 3: speech stays, it holds nothing of the person's.
      speechStays: "Your spoken language stays ready, because it holds nothing of yours. You can remove it in Storage.",
      onThisPhone: "This happens on this phone only. Nothing is sent anywhere.",
      // Privacy Review A on #520 and the council of 8 Nov: the same facts the deletion page stated ("What stays", in
      // pages.en.ts until BL-556 removed it). Read straight after the body; names exports because the screen itself offers "Save a copy first?".
      backups: "Exports you already saved, and backups of this phone such as iCloud Backup, are not changed.",
      // Council on #520 (founder decision, 8 Nov): the account-deletion screen's Plus line (features/account-deletion.en.ts
      // subscription.body) with this screen's own first words. Store build only, and only while Plus will renew
      // (showSubscriptionNotice); never in alpha.
      plusStays: "Erasing does not cancel Plus. Billing continues through Apple until you cancel.",
      exportFirst: "Save a copy first?",
      exportButton: "Export your book",
      // Step 1's button: destructive, not the large button. It opens the confirm.
      button: "Erase everything",
      confirmTitle: "Erase everything on this phone?",
      confirmBody: "This cannot be undone.",
      // Second in the confirm, never the default.
      confirmButton: "Erase",
      // The confirm's way back (first, the cancel button).
      back: "Keep everything",
      // The Erasing screen (StateScreen loading), with no way out until the erase ends. Titles take no full stop.
      busy: "Erasing",
      // Announced as the app returns to the start.
      doneA11y: "Everything on this phone is erased.",
      // A file would not go: the rows stay and the mark stays. Erase everything again finishes it now; the next launch
      // finishes it too, and it erases every row then present, so a letter added in between goes as well
      // (store.ts eraseEverythingLocal, lib/erase-everything.ts resumeEraseAtLaunch; pinned in erase-all.test.ts).
      failed: "Erasing did not finish. Try again now. If you wait, the app finishes it the next time it opens, and that erases anything you add before then.",
      // A phone that has signed in (F17-REQ-026 is not built here): the row is hidden, this guards a deep link.
      signedIn: "This phone is signed in. Delete your account from Settings instead.",
      // The signed-in Erase (F17-REQ-026, F17 6.2 F step 2, F17-U38; BL-2287). Words: CDesO-67, for the erase-anyway
      // path CPO-106 rules (docs/agents/exec/RULINGS.md). The signed-in screen shows `heading`, `backups`,
      // `speechStays`, `plusStays`, `exportFirst`, `exportButton`, `busy` and `doneA11y` from above, and never `body`,
      // `onThisPhone` or `freeLetters`, which are false on a signed-in phone. The three `...Pictures` lines are the same
      // lines with pictures named, shown only in a build where pictures are on; the server holds no recording and no
      // picture (ADR 0028), so neither comes back.
      signedInIntro: "You can delete your account, or erase this phone only and keep your account. If you keep it, your letters come back when you sign in again.",
      // The second choice's button (F17 6.2 F step 2's words).
      thisPhoneOnly: "Erase this phone only",
      signedInBody: "This removes every book, letter and recording from this iPhone, and your settings. Letters in your account stay there. Recordings aren't saved to your account, so they don't come back.",
      signedInBodyPictures: "This removes every book, letter, recording and picture from this iPhone, and your settings. Letters in your account stay there. Recordings and pictures aren't saved to your account, so they don't come back.",
      // Store build only, as `freeLetters` is.
      signedInLedgerLine: "Your free letters don't start again, because the letters in your account still count.",
      // While the last queued letters go before the sign-out (F17-U07, F17-U38).
      sendingLast: "Sending your newest letters first.",
      // The `only_here` stop: above the Erase this phone only button, with "Save a copy first?" (CPO-106).
      onlyHere: "Some things on this phone aren't in your account: recordings, and any letters your account doesn't have. Erasing this phone removes them, and signing in again won't bring them back.",
      onlyHerePictures: "Some things on this phone aren't in your account: recordings, pictures and any letters your account doesn't have. Erasing this phone removes them, and signing in again won't bring them back.",
      // The `not_drained` end: signed out, nothing erased (the fact is `auth.account.signOutEarly`'s).
      notDrained: "You're signed out, and nothing was erased. Your newest letters are still on this phone. They're sent the next time you sign in to this account.",
      // The confirm sheet. Its buttons reuse `back` (first, the default) and `confirmButton`.
      thisPhoneOnlyConfirmTitle: "Erase this phone only?",
      thisPhoneOnlyConfirmBody: "Your letters come back when you sign in again.",
      // The sheet's body when something is only here; only this sheet's Erase passes the erase-anyway input (CPO-106).
      onlyHereConfirmBody: "Recordings and any letters your account doesn't have are erased from this phone. This can't be undone.",
      onlyHereConfirmBodyPictures: "Recordings, pictures and any letters your account doesn't have are erased from this phone. This can't be undone.",
    },
    reminders: {
      cadenceLabel: "Reminders",
      timeLabel: "Reminder time",
      offLabel: "Off",
      weeklyLabel: "Weekly",
      fewTimesLabel: "A few times a week",
      // LNG-06 (31 Oct 2026): kept on purpose. PRD C-REQ-002 (P0) lists Every evening among the options; it labels the
      // cadence a person chooses, not a rhythm the product sets, and `help` below no longer says "a few evenings".
      everyEveningLabel: "Every evening",
      help: "A nudge in the evening, as often as you choose. Never late at night.",
    },
    privacyLine: "Private by default. You decide what goes in the book.",
    help: {
      mistakes: "Your words are kept as you said them. We can mishear, so read each letter and fix anything we got wrong.",
      // Shutdown and portability pledge (PRD-REQ-009, PRD.md K-05). Same number and promise as Terms 17
      // and Privacy Policy 18; counsel to confirm. Change all of them together or none.
      pledgeTitle: "If we ever close",
      pledge: "If we ever plan to close, we will tell you at least 90 days ahead and keep export working the whole time.",
    },
    about: {
      title: "About",
      // In-app only (Brief decision 10). The store listing and website never say "beta".
      beta: {
        // Not shown since 8 Nov 2026 (founder: About said "early" three times). It is a heading, not part of the
        // registered note (in-app-disclosures.md section 1); the body below is the note. K-13 still pins the key.
        label: "Early version",
        // D-030: no beta line in the store listing; this small in-app note stays until the founder ends it.
      body: "{app} is an early version, and it can make mistakes. Some things may change. Export a copy of your letters now and then.",
        exportCta: "Export a copy",
      },
    },
    neverRewrite: "We never rewrite your words. We only fix small slips, like an um, a repeat or a misheard word, and mark each one, so you can put it back.",
    // Settings > Privacy (PRD.md K-01, K-17). Each consent is visible and changeable here.
    privacy: {
      title: "Privacy",
      // PROPOSED (BL-389): usage only; no crash reporter exists in v1.0 (claims test: consent-claims.test.ts). Needs an exec-team reading (D-172).
      analyticsLabel: "Share usage",
      // PROPOSED (BL-389): "like" so the line does not read as the full list of what is sent (the registry has more than screens). Needs an exec-team reading (D-172).
      analyticsHelp: "How you use the app, like which screens you open. Never your letters, recordings or anyone's names.",
      analyticsOffNote: "Turning this off stops sharing right away. Nothing else changes.",
      // Test builds only (BL-1250, CPrivO-61): never shown in the App Store build, and only where usage can be sent.
      testerLabel: "Team test phone",
      testerHelp: "Test builds only. Marks this phone's usage counts as the {app} team's own, so they stay out of the totals.",
      sensitiveLabel: "Sync across your phones",
      // Names the health category, as Washington and Connecticut consent requires (lawyer-2 H4, CHD policy HN-4).
      // D-128: build 2 has no withdrawal control yet, so the footer promises none. It returns before anyone outside the family signs in.
      // CPrivO-5 (1 Nov 2026): "yet" dropped, it leaned toward a promise (privacy-settings.md 4, flag).
      sensitiveHelp: "Letters can hold health details about you or {child}. This row shows whether syncing is on.",
      sensitiveOn: "On",
      sensitiveOff: "Off, kept on this phone",
      sensitiveSignedOut: "Not signed in",
      lockScreenLabel: "Names in notifications",
      // The Names in notifications row's value on Privacy: its own words, not the sync status words.
      namesValueOn: "On",
      namesValueOff: "Off",
      promiseTitle: "Our promise",
      // The Privacy page as ruled (CPrivO-5; privacy-settings.md 3 and 4; SETTINGS_AND_ACCOUNT.md 11): the promise
      // (`trust.promise`) at the top, then facts, then controls, then the documents. Every line below is a privacy
      // statement for the claims registry (LEGAL-REQ-044) once it exists; `legal` reviews them before release.
      whereTitle: "Where your book is kept",
      // P2. Shown only where nothing can have reached us: a build without sync (every build 1 profile: SERVER_FEATURES
      // off), or a sync build whose status is exactly 'off' (consent declined, nothing ever sent). Never while the
      // status is unknown or signed out (CTO ruling, 8 Nov 2026: a parent who synced and signed out has letters on our
      // servers). The backup clause moved to its own line, worded as on Where your letters live (CCO-8).
      keptOnPhone: "Your letters and recordings are kept on this phone. They are not sent to us.",
      // P2b, sync on (build 2, D-128): text syncs, recordings do not while owner backup is off.
      keptSynced: "Your letters are kept on this phone and on our servers, so they reach your other devices. Your recordings are kept on this phone.",
      // The iPhone backup, one wording on both pages (CTO ruling, 8 Nov 2026): CCO-8's recordings-only variant
      // (content.md 1 item 14) until the device restore drill passes. Same words as whereLive.iphoneBackup.
      iphoneBackupTitle: "iPhone backup",
      iphoneBackup: "Includes your recordings, if iCloud Backup is on.",
      // P3: on-device speech (ADR 0015); Privacy Policy 2.
      speechOnPhone: "Your speech is written down on this phone.",
      // P4: shown only in a build without the analytics switch (capabilities.analytics off, D-095); no crash SDK.
      noReports: "This version collects no usage or crash reports.",
      whoTitle: "Who can see it",
      // content.md 4.10 privacy.whoLockOff: the plain fact while there is no app lock (CPrivO-5 replaces P6's
      // "Only you, on this phone.", false for anyone who knows the passcode).
      whoLockOff: "Anyone who can unlock this iPhone can open the book.",
      // Exec ruling 23 Nov 2026 (item 2c): a present-tense practice claim, true while no one looks; Privacy Policy 3 names the cases.
      // Never add "every access is logged" (F17 8.2 conditions not met).
      staffAccess: "We don't look at your letters. The few times we could are written in the Privacy Policy.",
      // P8: reminders fill names and months only (planner.ts), never letter text (M13 rule 3, Privacy Policy 5).
      notificationsLine: "Notifications never show the words of a letter.",
      canDoTitle: "What you can do",
      // P9, ruled `deleteAccountNotYet` (build without accounts). Claims no more than the phone.
      noAccount: "There is no account in this version. Deleting the app removes its letters and recordings from this phone.",
      documentsTitle: "Our promises in full",
      privacyPolicyLink: "Privacy Policy",
      healthPrivacyLink: "Consumer Health Data Privacy Policy",
      subprocessorsLink: "Who helps us run the app",
      termsLink: "Terms of Service",
    },
  },

  // Sensitive-data consent, one plain screen after a new account is created and before the first sync
  // (PRD.md K-15, PRD-REQ-002; text from consumer-health-data-notice.md HN-4, counsel to approve).
  sensitiveConsent: {
    title: "Before your book syncs",
    body: "Letters can hold private things, like health details about you or {child}. To sync your book across your phones, we store what you write on our servers.",
    use: "We use it to keep and show your book. We never sell it, use it for ads or use it to train machine learning models.",
    // Names only controls that exist (in-app-disclosures.md row "Sensitive-data agreement": no withdrawal control yet,
    // D-128, BL-485, so the sheet promises none). Settings, Account shows "Agree and sync" after a no (account-view.logic.ts
    // `offerSync`) in every servers-on build. It says nothing about deleting: Delete account is hidden in the preview
    // profile (no EXPO_PUBLIC_ACCOUNT_DELETION), and the erasure clocks (30, 31, 38, 45 days) are not a sheet sentence.
    changeLater: "You can turn syncing on later in Settings, Account.",
    // v1.0 has no backup (D-059); counsel to re-approve this line with the HN-4 text.
    declineHelp: "If you keep it on this phone, syncing stays off.",
    agreeButton: "Agree and sync",
    declineButton: "Keep on this phone",
  },

  // Product analytics consent. Third ask after the first letter, on a later session (PRD.md K-01, PRD-REQ-001).
  analyticsConsent: {
    title: "Help us make it better?",
    // PROPOSED (BL-389): says only what v1.0 sends (usage, no crash data) and drops "photos". Needs an exec-team reading before it ships as final.
    body: "Share how you use the app, like which screens you open. Never your letters, recordings or anyone's names.",
    detail: "Nothing is shared unless you say yes. Saying no changes nothing else.",
    changeLater: "You can change this any time in Settings, Privacy.",
    yesButton: "Share usage",
    noButton: "Don't share",
    // PROPOSED (BL-389): the label the sheet's close control speaks, in place of "Close". Closing is not a no (the ask may return once).
    notNowLabel: "Not now",
  },

  // One book per child (PRD.md K-12, PRD-REQ-011 to PRD-REQ-015).
  children: {
    switcher: {
      label: "For {child}",
      hint: "Switch to another child's book",
      title: "Whose book?",
      addButton: "Add a child",
      hiddenLink: "Hidden books",
      toLabel: "To {child}",
      changeLink: "Write to another child",
    },
    add: {
      title: "Add a child",
      // D-082, D-083: starting a book is free; the free letters are one pool across every book.
      twinsHelp: "Twins or more? Each child gets their own book.",
      cta: "Add {child}'s book",
      // Before a name is typed, or when the filled `cta` would pass 22 characters.
      ctaShort: "Add this book",
      // PROPOSED (spec 10, AB-1, 21 Nov 2026): the local write failed. The page stays, the typed name and date are kept.
      // Shown in a notice with the common Try again button. A full phone uses errors.phoneFull.
      saveFailed: "This book did not save. What you typed is still here.",
      // PROPOSED (IA OI-3, 21 Nov 2026): the Me row that opens this page. The built title "Add a child" is unchanged until
      // the founder approves the new words; nothing reads this key yet.
      rowLabel: "Add a book",
    },
    settings: {
      sectionTitle: "Children",
      // PROPOSED (IA OI-3, 21 Nov 2026): the Me group title for the books. Nothing reads this key until the founder approves it.
      booksSectionTitle: "Books",
      title: "{child}'s book",
      detailsLabel: "Name and birthday",
      signsAsLabel: "Sign my letters to {child} as",
      remindersLabel: "Include {child} in my reminders",
      // "Note" only ever means a short letter someone makes; never anything we send (BRAND.md glossary).
      remindersHelp: "Month and birthday messages for {child} follow this switch.",
      celebrationsLabel: "Pause celebrations for {child}",
      celebrationsHelp: "Only for you. Month and birthday messages and milestones for {child} rest until you turn them back on.",
      familyLabel: "Who writes to {child}",
      familyCanReadLabel: "Family can read {child}'s book", // v1.1
      themeLabel: "How the book looks",
      hideLabel: "Hide this book",
      // Names no one else: hiding is kept on this phone today (store.hideChild does not sync it).
      hideBody: "Hiding {child}'s book quiets every reminder and message about {child}. Nothing is deleted.",
      // With a co-parent in the book (S46): hiding stays on this person's phone. {coParent} is their name.
      hideShared: "Hiding is only for you. {coParent} still sees {child}'s book as before.",
      showButton: "Show this book again",
      hiddenTitle: "Hidden books",
      hiddenEmpty: "No hidden books.",
    },
    // TODO(founder): PROPOSED, needs word approval (BL-985, BL-965; NS-22-R3, R7; F12-REQ-011). Words verbatim from
    // docs/design/e2e/B-book-and-reading/WORDS.md section 2 (B-S02, B-J05). Nothing reads these keys until BL-985 lands.
    // What the code does today (22 Nov): setChildQuiet stores Child.quiet; the reminders planner skips a quiet book
    // (no month or birthday note, no evening nudge when every book is quiet); Home's past letter is not shown.
    // Not yet true in code: Home's prompt, the Save a copy slip and Read together suggestions do not read Child.quiet.
    // `help` says "Home and reminders stay quiet" as the design words it: show it only when BL-985 makes that so.
    quiet: {
      label: "Quiet this book",
      help: "Home and reminders stay quiet about {child}, for you. Your letters stay as they are.",
      offLabel: "Turn Quiet off",
      quietedToast: "{child}'s book is quiet for you.",
      offToast: "Quiet is off for {child}'s book.",
      saveFailed: "That did not save, so {child}'s book is as it was.",
    },
    sharing: {
      pickerTitle: "Which books?",
      oneBookNote: "This invite is for {child}'s book only.",
      separateNote: "Each child's book has its own family list. Inviting someone to one book doesn't open the others.",
    },
  },

  // Web contribution page (apps/web), ships in v1.1 (PRD.md K-35). Same text as review.firstNote.body (in-app-disclosures.md section 2).
  web: {
    firstNote: {
      title: "Please have a read",
      body: "We fix small slips, like \"um\" and repeats. We can also mishear a word or a name. Please read it before you save.",
    },
    ageConfirm: "I am 18 or older",
  },

  // Plus sheet store-required disclosure (in-app-disclosures.md section 3). {price} is the localized store price.
  plus: {
    legal: {
      renewAnnual: "Free for 2 months, then {price} a year. Renews automatically until you cancel, at least 24 hours before it renews.",
      renewMonthly: "Free for 1 month, then {price} a month. Renews automatically until you cancel, at least 24 hours before it renews.",
      renewNoTrialAnnual: "{price} a year, charged now. Renews automatically until you cancel, at least 24 hours before it renews.",
      renewNoTrialMonthly: "{price} a month, charged now. Renews automatically until you cancel, at least 24 hours before it renews.",
      cancel: "Cancel any time in Settings, Plan, Manage subscription, or in your Apple Account subscriptions.",
      termsLink: "Terms of Service",
      privacyLink: "Privacy Policy",
      subscriptionTermsLink: "Subscription terms",
      restoreLink: "Restore",
      agree: "By continuing, you agree to the Subscription terms and Terms of Service.",
    },
  },

  errors: {
    saveFailed: {
      title: "Not saved to the book yet",
      body: "Your words are still on this phone.",
      button: "Try again now",
    },
    // Three causes, three screens (S13): permission off, the microphone held by a call or another app, a full phone.
    // Off: "Type instead" first, "Open Settings" quiet. Busy and full: `common.tryAgainButton` and `micDenied.typeButton`.
    // Switched by P4 with Listen telling the three apart (listen.logic.ts `startBlocker`, `startFailure`): only a
    // microphone that is really off reaches these words.
    micDenied: {
      title: "The microphone is off",
      body: "Turn it on in Settings, or type this one.",
      settingsButton: "Open Settings",
      typeButton: "Type instead",
    },
    micBusy: {
      title: "The microphone is in use",
      body: "A call or another app has it right now.",
    },
    phoneFull: {
      title: "This phone is full",
      body: "Free some space to record, or type this one.",
    },
    transcriptionFailed: {
      title: "No words yet for this one",
      body: "The recording is kept.",
      button: "Try again",
    },
    offline: {
      title: "You're offline",
      body: "Keep talking. Everything is saved on this phone.",
    },
    inviteExpired: {
      title: "This invite has expired",
      body: "Ask {inviter} to send a new one.",
    },
    generic: {
      title: "That didn't work",
      body: "Try again. Nothing you saved has changed.",
    },
    // A screen could not draw (root error boundary). Calm, no codes, no stack.
    // Error and state titles carry no full stop.
    crash: {
      title: "This page didn't open",
      body: "Your letters and recordings are still on this phone.",
      tryAgainButton: "Try again",
      tonightButton: "Go to Home",
    },
    // A link or route the app does not have (replaces the router's developer page).
    notFoundPage: {
      title: "Nothing at this link",
      body: "Your book is right where you left it.",
      button: "Back to Home",
    },
    // The book could not be opened at launch (database open or update step failed). No button here deletes the book's data: Export reads the originals and writes only its own ZIP in the cache, and Try again opens the book again, which runs the update steps (claims row E8).
    // Every line here except `readme` is a statement the code can back (docs/reviews/2026-10-claims-inventory.md, section 3f,
    // rows E1, E3 and E4): the body says what Export does (recovery-export.logic.ts copies the files byte for byte); it does not
    // say the letters are safe. `readme` is the line written inside the ZIP, and row E8 holds it as unverified ("Nothing here was
    // changed or removed"). Its wording is the spec's (S51, KEEP) and is not changed here.
    launch: {
      title: "The book couldn't open",
      body: "Export saves a copy of the recordings and book files it can read, exactly as they are.",
      hint: "Try again, or restart the phone.",
      tryAgainButton: "Try again",
      // The Try again button's words while it opens the book again, and the line after an open that did not work.
      tryingAgainButton: "Trying again",
      stillClosed: "It didn't open this time either.",
      exportButton: "Export what's readable",
      exportingTitle: "Gathering your files",
      exportNothing: "There's nothing to export right now.",
      exportFailed: "The export didn't finish. Your files are still on this phone.",
      readme:
        "These are the files found on this phone when the book could not be opened.\nThe recordings folder holds your voice recordings; they play in any audio app.\nThe database folder holds the book itself, exactly as it was. Nothing here was changed or removed.\nKeep this export somewhere safe, and write to us if you would like help getting it back into the book.",
    },
  },

  // Appended by Mobile B (Book, letter view, children, Family, Settings). PM to review.
  reader: {
    readingSizeTitle: "Reading size",
    readingSizeButton: "Aa",
    // BL-1823: at accessibility sizes the word stands beside "Aa", so a reader new to apps knows what it is.
    readingSizeWord: "Size",
    readingSizeA11y: "Reading size",
    sizes: {
      standard: "Standard",
      large: "Large",
      largePrint: "Large print",
    },
    // Appearance with no letter yet: the glyph specimen at each size.
    previewEmpty: "Aa",
    notFoundTitle: "This letter isn't in the book",
    // Shown only when a deleted copy of this letter is on the shelf (S37).
    notFoundDeleted: "It's in Recently deleted.",
    openShelfButton: "Open Recently deleted",
    notFoundCta: "Back to the book",
    openHint: "Opens the letter.",
  },

  // Keys the children section above does not cover yet.
  childrenExtra: {
    dueDateLabel: "Due date",
    nameRequired: "Add a name to continue.",
    notSet: "Not set",
    // Editing a child's details (Settings > the child's book). Letters are never changed by these.
    edit: {
      nameLabel: "Name",
      rowHint: "Opens to change it.",
      save: "Save",
      nameEmpty: "Add a name to save.",
      nameLimit: "A name can have up to {n} characters.",
      nameTooLong: "Up to {n} characters.",
      signsAsEmpty: "Add what {child} calls you to save.",
      signsAsLimit: "Up to {n} characters.",
      signsAsTooLong: "Up to {n} characters.",
      signsAsNewOnly: "Letters already written keep their signature.",
      // Shared by the first-run child step and Settings (S05, S46).
      birthdayFuture: "Choose today or an earlier day.",
      birthdayMissing: "Choose a date to save.",
      dueDateRange: "Choose a due date from today up to ten months ahead.",
      dateInvalid: "That date doesn't look right. Try again.",
      // The due-date card once the due date has passed (S46). It never presumes a birth and never celebrates:
      // no count of days, never a notification, never on Tonight. "Hide" hides it until the Due date row is opened.
      born: {
        title: "{child}'s birthday",
        offerBody: "Add it when you are ready.",
        pickerLabel: "{child}'s birthday",
        confirm: "Set the birthday",
        hideButton: "Hide",
        // The row while the book is expecting (BL-472, F12-U16): a baby can arrive before the due date. It opens the same
        // birthday step as the card. A question, not a prompt: no count, no notification, never on Tonight.
        hereRow: "{child} is here?",
        keepNote: "Letters written before this day stay in Before You.",
      },
    },
    familyCanReadHelp: "Family see the letters you add to {child}'s book. This starts once family can join.",
    plusNotYet: "Plus is not available on this device yet.",
  },

  familyTab: {
    membersTitle: "Who writes to {child}",
    youLabel: "You",
    rolesTitle: "Two ways to join", // v1.1 (one way in v1.0: co-parent)
    coParentLabel: "Co-parent",
    coParentBody: "Writes to {child} and reads the whole book, as an equal.",
    // v1.1: familyLabel and familyBody.
    familyLabel: "Family",
    familyBody: "Writes to {child}. You choose which letters go in the book.",
  },

  settingsMore: {
    accountTitle: "Account",
    signedOutLabel: "Not signed in",
    appearanceTitle: "Appearance",
    themeLabel: "Theme",
    themes: {
      system: "Match this phone",
      light: "Light",
      dark: "Dark",
    },
    // No "beta" in app copy: the only release-stage note is About's "early version" (D-060, K-13).
    // Q4 (exec rulings 1 Nov 2026): say what this version does, promise no update.
    remindersNotYet: "Reminders are not on in this version.",
    legalTitle: "Legal",
    versionLabel: "Version",
  },

  // Settings home (PRD C, C-REQ-016; regrouped 8 Nov 2026 per proposals/account-security settings-ia.md 3, CDesO-1,
  // CCO-9; settings-ia.md 3 [F] read literally, CTO ruling 8 Nov 2026): a header card (the name and "On this phone",
  // or the sign-in line; it opens Account with sign-in and nothing without), then the Plan row under it in every build
  // (the "Settings, Plan" path the Terms and Subscription Terms name), then Children, Writing, Your letters, Privacy
  // and security, Help and legal, About. Words from account-security/content.md 4.6. Removed with the regroup:
  // settingsHome.sections.account ("Account") and sections.data ("Your data"), no longer read.
  settingsHome: {
    sections: {
      writing: "Writing",
      plus: "Plus",
      letters: "Your letters",
      privacy: "Privacy and security",
      help: "Help and legal",
      about: "About",
    },
    // Header card (content 4.6). Build without sign-in: "On this phone"; signed in or out lines reuse
    // auth.account.signedInWith and signedOutTitle. The card is one VoiceOver element; with sign-in its hint says it
    // opens Account. Without sign-in the card opens nothing: the Plan row under it is the one way to Plan.
    cardOnPhone: "On this phone",
    cardHint: {
      account: "Opens Account.",
    },
    // You tab, signed out (YOU-TAB-STATES-9nov, section 4; BL-801). Each says where the letters are and names no
    // co-parent, family or sharing. Founder word approval and counsel read pending; see the PR body.
    signedOut: {
      // Red-team 10 Nov: no "any phone" claim (recordings stay on the phone; with consent declined not even the words move).
      // TODO(founder, counsel): placeholder, needs word approval.
      body: "Your letters are on this phone.",
    },
    localStart: {
      // Red-team 10 Nov: it is added, not moved (the phone keeps it). Second paragraph under signedOut.body, so "them"
      // is the letters named there; the card does not say "on this phone" twice (Review B, 13 Nov).
      // TODO(founder, counsel): placeholder, needs word approval.
      body: "Signing in adds them to your account after you agree.",
    },
    // Spoken hint of the You tab button (spec key tabs.youA11yHint; kept here so tabs stays single words, NX-30a-R9).
    youTabHint: "Settings and account",
    legalLabel: "Legal",
    accountLabel: "Account",
    accountHelp: "Sign in, and the ways you sign in.",
    // Rows from account-security/content.md 4.6: Where your letters live replaces Recordings (Your letters); Your words
    // replaces the Word for word switch (Writing).
    whereLive: "Where your letters live",
    yourWords: "Your words",
    // Transcription language (D-056). The app itself is in English at v1.0.
    languageLabel: "Spoken language",
    languageHelp: "The language you speak your letters in.",
    // "Settings, Plan" is the path the Plus legal text and Subscription Terms name.
    planLabel: "Plan",
    planHelp: "Your first two letters are free. Plus lets you keep adding letters.", // D-082; under the Plan row only while Plus is off (PL-3)
    remindersLabel: "Reminders",
    exportLabel: "Export your book",
    exportHelp: "Every letter and recording, free, any time.",
    privacyLabel: "Privacy",
    // Language packs and speech files, downloaded only when needed (D-065).
    storageLabel: "Storage",
    storageHelp: "Languages and space on this phone.",
    recordingsLabel: "Recordings",
    appearanceLabel: "Appearance",
    deleteAccountLabel: "Delete account",
    termsLabel: "Terms of Service",
    privacyPolicyLabel: "Privacy Policy",
    helpLabel: "Help",
    helpValue: "Write to us",
    helpSubject: "Help with the app",
    // US spelling on screen; the key keeps its old name so nothing breaks.
    licencesLabel: "Licenses",
    // PROPOSED (spec 08, L1, 21 Nov 2026): a Terms or Privacy link the iPhone could not open. ST-NOTICE above the list,
    // with the common Try again button. Says what did not happen, no cause.
    legalOpenFailed: "That page did not open. Nothing has changed.",
    versionLabel: "Version",
    // "1.0.0 (42)": app version and build number, read from the installed app. "early" is not added here: the
    // registered note under About already says it once (CLO-5, 1 Nov 2026).
    versionValue: "{version} ({build})",
    // The last line of Settings, under About (CDesO-2, 1 Nov 2026). Text only; no emoji. Fallback if the place
    // ever stops being true: "Made with care".
    signOff: "Made with care in California",
    strugglingA11yHint: "Shows free, confidential support lines.",
  },

  // Settings, Where your letters live (settings-ia.md 4; design.md 2.7; content.md 4.7; rulings CCO-8, CPrivO-4).
  // Replaces the Recordings page. Language downloads live only in Storage.
  whereLive: {
    title: "Where your letters live",
    onPhoneTitle: "On this phone",
    // Build 1: SERVER_FEATURES and BACKUP off in every profile.
    onPhone: "Your letters and recordings are kept on this iPhone.",
    // Build 2, sync on, owner backup off (privacy P2b). Never "stay" (in-app-disclosures 2, rule 2).
    onPhoneSynced: "Your letters are kept on this iPhone and on our servers. Your recordings are kept on this iPhone.",
    newPhoneTitle: "If you get a new phone",
    iphoneBackup: {
      title: "iPhone backup",
      // CCO-8: until the device restore drill passes, no line says the iPhone backup brings the book back. This is
      // content.md 1 item 14's recordings-only variant: recordings sit in Documents, which iOS backs up (D-033); the
      // letters database line ("Includes your letters and recordings, ...") waits for the drill.
      body: "Includes your recordings, if iCloud Backup is on.",
      howTo: "How to check",
      howToHint: "Opens Apple's help page.",
    },
    // The date is when a copy was prepared, not proof it was saved (settings.export.lastExport, D-085).
    exportEmpty: "Save a copy any time.",
    backupTitle: "Encrypted backup",
    // Exec Q4, D-126: say what this version does, promise no update.
    backupLater: "Not in this version",
    // CPrivO-4 and CCO-8: an export is a copy, never a restore. Content's full footer opens with "Your iPhone backup
    // brings the book to a new iPhone."; that sentence waits for the restore drill, so it is not here.
    footer: "An export is a copy to open and keep. We hold no copy.",
  },

  // Settings, Your words (settings-ia.md 4; design.md 2.8; content.md 4.8). Two named choices replace the Word for
  // word switch; the stored setting (review.defaultView, 'fixes' or 'exact', D-086) is unchanged.
  yourWords: {
    title: "Your words",
    marked: {
      label: "Small fixes, marked",
      line: "An um or a repeat comes out, marked, and you can put it back.",
    },
    exact: {
      label: "Exactly as said",
      line: "Every um and false start stays in.",
    },
    footer: "Either way, we never rewrite your words.",
    // PROPOSED (spec 09, YW-1, 21 Nov 2026): the choice could not be written. One quiet line; the radio stays where it was.
    saveFailed: "That choice didn't save. It is as it was.",
  },

  // If you are struggling (D-034): v1.0 has no on-device safety classifier; this is a static page, never behind a
  // flag. The lines are picked by the phone's own region (struggling-page.md section 2; CCO-11): helplines.ts holds
  // them for US, CA, GB, IE, AU, NZ and IN, each with the official pages it rests on and the day they were read, and
  // helplines.test.ts fails when a reading passes 90 days (`helplinesDueOn()`). Any other region gets the general
  // emergency words and Find A Helpline. This replaces D-087's "keep the US list with a clear scope line"; the
  // amendment is the founder's (see PR #675). FT-36: the 988 line says "Press 2 for Spanish", read on
  // 988lifeline.org/get-help on 8 Nov 2026; interpreters are not described there, so they stay out. Clinician
  // (BL-105) and counsel (Q25) review the wording and the non-US lines before a public release. The words below are
  // pinned exactly in test/helplines.test.ts, so none changes unnoticed.
  struggling: {
    title: "If you are struggling",
    // struggling-page.md section 4 working copy; the lines themselves live in helplines.ts with their sources.
    body: "The early months ask a lot of anyone. If you want to talk to someone, these lines are there.",
    emergencyTitle: "Are you or your baby in danger right now?",
    emergencyCall: "Call {n}",
    emergencyLocal: "Call your local emergency number.",
    call: "Call",
    text: "Text",
    callA11y: "Call {name}",
    textA11y: "Text {name}",
    directory: "Find a free helpline near you",
    directoryBody: "A directory of verified lines in many countries.",
    otherCountries: "Lines in other countries",
    otherCountriesBody: "If you are travelling, or your phone is set to somewhere you are not.",
    emergencyIn: "Emergency: {n}",
    privacy: "Nothing on this page is recorded or sent.",
  },

  // Help links (F20-REQ-005, F20-REQ-007): shared by every help row, the crisis lines and Write to us alike.
  // `struggling.*` is founder-owned (FT-36); these words are about the tap, not the lines.
  helpLinks: {
    // VoiceOver hints on a phone row: a call is promised only where the device says it can make one.
    callHint: "Starts a call.",
    callHintNoPhone: "Shows the number to call from a phone or copy.",
    // When this device cannot call: the number to copy.
    noCallTitle: "Call from a phone",
    noPhoneBody: "This device cannot make calls right now. Copy the number and use it on a phone.",
    // When this device cannot send a text: the number to copy.
    noTextTitle: "Text from a phone",
    noTextBody: "Messages did not open on this device. Copy the number and use it on a phone.",
    textHint: "Opens Messages, or shows the number to copy.",
    webHint: "Opens the directory in a browser.",
    copyNumber: "Copy number",
    numberCopied: "Number copied",
    // When Mail cannot open: our address to copy.
    noMailTitle: "Write to us",
    noMailBody: "Mail didn't open on this device. Copy our address and write from any email app.",
    copyAddress: "Copy address",
    addressCopied: "Address copied",
  },

  // Calm privacy reassurance (D-061). One promise, said the same way wherever a parent might
  // wonder, and backed by real controls in Settings, Privacy. Never fearful, never long, never more
  // than one line in a place. The store listing and website use `trust.promise` word for word.
  trust: {
    promise: "Your letters and recordings are private. We never sell them, never use them for ads and never use them to train machine learning models.",
    // For tight spaces: a row subtitle, a footer.
    short: "Private by default. Never sold, never used for ads.",
    // The voice promise. Said where a recording is made or kept, never as a scare.
    voice: "We never imitate your voice. Your original recording is always kept exactly as you made it.",
    // Sign-in screen, under the buttons (Apple, Google, email link).
    signIn: {
      why: "An account keeps the words of your letters with you when you change phones.",
      privacy: "Your letters are yours. We never sell them and never use them for ads.",
      email: "We use your email only to sign you in and to write to you about your account.",
    },
    // Once, the first time someone records (a quiet line on Listening or under the first Review).
    firstRecording: {
      title: "Your voice stays here",
      body: "Your words are written down on this phone, and the recording stays with your letter. We never imitate your voice or use it to train machine learning models.",
      dismissButton: "Good to know",
    },
    // Settings, Privacy, at the top.
    settings: {
      title: "Our promise",
      body: "Your letters and recordings are private. We never sell them, never use them for ads and never use them to train machine learning models.",
      voice: "We never imitate your voice. Your original recording is always kept exactly as you made it.",
    },
  },

  // Sign-in help the emails point to (customer review CUS-03, CUS-06, CUS-07). The code screen itself is
  // features.auth.code. Copy only; the mobile lane wires them.
  auth: {
    troubleButton: "Trouble signing in?",
    noEmailHelp: `Nothing yet? Wait a minute, then check Spam, Junk or Promotions for an email from ${brand.email.fromAddress}. Still nothing? Use Sign in with Apple or Google, or write to us.`,
    emptyBookHelp: "See an empty book? You may have signed in a different way from the first time. Sign out, then use the way you first joined: Apple, Google, or the same email.",
  },

  // In-app card for the remaining parent when a co-parent deletes their account (CNT-08, CUS-04).
  // The coparent-left email says the same; the card stays until dismissed.
  coParentLeft: {
    title: "Some letters are no longer in the book",
    body: "The person who wrote them is closing their account. Letters you wrote are not affected.",
    dismissButton: "Okay",
  },

  // 18+ only (founder decision, Oct 2 2026). Asked before any child details; only "yes" is stored, never an age.
  // The stop screen becomes one line in P2 (S02, LEGAL-REQ-002): the app "is currently for adults 18 and over".
  ageGate: {
    title: "Are you 18 or older?",
    yesButton: "Yes",
    noButton: "No",
    // The stop screen's one line (S02, LEGAL-REQ-002), a title, so no full stop.
    stopTitle: "{app} is currently for adults 18 and over",
    mistakeButton: "I answered by mistake",
  },
  // Before you begin (founder decision F2, 8 Nov 2026; proposals/account-security/content.md 4.1, final strings word for
  // word): the age question above plus an unticked agreement box, on one screen. The agreement sentence is hashed and
  // stored with the local record (apps/mobile/src/lib/agreements.logic.ts), so changing a word here is a new record
  // text, not a typo fix. Q-D (agree or acknowledge the Privacy Policy) is with counsel.
  beforeBegin: {
    agree: "I agree to the Terms of Service and Privacy Policy.",
    termsLink: "Terms of Service",
    privacyLink: "Privacy Policy",
    linkA11yHint: "Opens in a browser inside the app.",
    // The reason line under the links when Continue is tapped too early (announced).
    chooseAnswer: "Choose Yes or No.",
    tickBox: "Check the box to continue.",
    // Installs that passed the old age gate see only the agreement row and Continue, once (counsel Q-C).
    returningTitle: "Before you continue",
  },
} as const;

// Retired 3 Oct 2026 (bring back from git history if the feature returns):
// - book.recordingBackedUp, settings.recordings.backedUpTitle and backedUpBody, errors.backupFailed:
//   no recording upload or backup in v1.0 (D-059). The first three returned on 16 Oct 2026 with new words
//   (experience pass, option B: D-100, D-102); errors.backupFailed has not.
// - settings.backup.* (Encrypted backup: on, off, turn on, last backed up) and settingsMore.backupNotYet:
//   removed 4 Oct 2026 (D-085 amends D-073): our own backup needs sign-in and a server, so no claim until then.
// - settings.privacy.aiLabel: cloud transcription is v1.1 (ROADMAP).
// - settingsMore.signedOutHelp, deleteAccountNotYet, exportNotYet: sign-in, account deletion and
//   export ship in v1.0; Settings home links to their screens.
// - settingsHome.helpLabel "Write to us" moved to settingsHome.helpValue; the row is "Help".
// - storeListing beta paragraph and promotionalTextBeta: D-030, D-060.
// - pendingCopy in apps/mobile/src/lib/copy.ts: every string now lives here; it is a thin re-export.
// Unread today (no screen reads them), left for the dead-copy sweep: settingsMore.remindersNotYet (reminders)
// and childrenExtra.plusNotYet (Plus gate).

export type Strings = typeof en;
