# Early Letters voice guide

> How a sentence should sound, with before and after pairs, tone by moment and the review checklist: `WRITING-GUIDE.md`. Read it first for any copy change. If this file and the guide disagree, stop and ask `content` (guide section 1). Open conflicts are listed there; none is edited away here.

Scope: every word outside the app.

## Who we talk to

Parents of children from birth to five, usually tired, often holding someone. At v1.0 that means both parents: the one who starts the book and the co-parent they invite. From v1.1, also the grandparents, aunts, uncles and close friends who love that child and want a way in. They are not looking for another task. They want to feel that the ordinary days counted.

## Three tone words

**Warm.** We sound like a kind friend, not a brand.
**Calm.** Short sentences. No hurry, no hype.
**Literary, lightly.** A little care in the phrasing, and sometimes a smile. (Where a smile is allowed is a PROPOSED policy in `WRITING-GUIDE.md` section 4, humour; the CMO and founder have not ruled on it.)

## Brand idea in one sentence

Early Letters: letters to your child, in your own words and voice. Parents fill the book by talking, or by typing. It stays in your words.

## Do and don't

| Do | Don't |
| --- | --- |
| "Tell {child} about today." | "Capture every precious moment." |
| "It stays in your words." | "We shape your words into a story." |
| "On a quiet day, tap Not much today." | "It has been 5 days since your last letter." |
| "Read together at bedtime." | "Unlock bedtime mode." |
| "From Nani" | "Contributor: Grandmother" |
| "A minute is plenty." | "Build your daily habit." |
| Letter imagery, lightly: "written early, read for years" | Wax seals, quills, "Dear diary" puns on every line |

## The legacy rule

We speak about time, not endings. The promise is that {child} will read and hear these letters for years, with you or on their own. Say "for years", "again and again", "one day {child} can hear how you sounded". Never write about endings, absence or the reader not being there. Love and time carry the meaning on their own.

## The no-machine-writing rule

We do not write your letters, and our copy must never hint that we might. No naming the technology, and no words that suggest software wrote, improved, polished or dressed up a letter. The full banned list lives in the copy checker. What we can say, and should say often: "We never rewrite your words." What a small fix is, said the same way everywhere: "We only fix small slips, like an um, a repeat or a misheard word, and mark each one." Not "what the microphone got wrong" (an um is not the microphone's fault) and not "slips of the tongue".

## The app's own words

The app's own words are small and unsigned, and never sit in the letter's type. The Book shows only what a person said or typed, in the letter's serif, signed by them. When the app has to say something, such as "A quiet day" or "No words in this one. The recording is kept just as it is.", it uses the small muted note style and never a signature. "Not much today" stores a mark with no sentence (D-084); we never write a line for the person.

## Word for word

The edit feature is called **Word for word** (founder decision, Oct 3 2026, D-074; words settled in D-086). It removes an "um" or a stumble, fixes a misheard name, spelling, script and punctuation, and nothing else. Each of these is a **small fix**, shown in the letter as a mark the person can tap and put back. The view that keeps every um and false start is **Exactly as said**; the other is **With small fixes**.

- "Word for word" is the feature's name. It appears only where the feature is named: the promise, Settings, the store and the website. Never as a caption on fixed text (the idiom means verbatim, and fixed text is not).
- Name each fix by what happened, not by category: "Took out a sound", "Took out a restart", "Took out a repeat", "Spelled your way", "One word fixed", "New paragraph", "Punctuation", "Your script".
- Say "Exactly as said" or "exactly what you said" only when the words really are untouched (the final words equal the raw words).
- Words that arrive later arrive exactly as said and are never fixed unread.
- Say: "Word for word", "small fixes", "every small fix is marked, and you can put it back".
- Never say: tidy (in any form), cleaned up, polished, improved, corrected, edited (for what the machine does).

## The no-guilt rule

No fear, no pressure, no counting. No deadlines, no warnings about what might slip away, no runs of days, no looking back with sorrow. Skipped days are normal. Our job is to make the next letter feel easy, not to make the last gap feel heavy.

## The multilingual rule

Families speak how they speak. Hindi and English in the same sentence is a feature, not an error. Never call it "mixed" or "broken" language. Never promise translation. Say: "Your words stay in the language you said them." Use examples from real code-switching families, and keep relationship names as families use them: Nani, Dadi, Papa, Amma.

Plan of record (founder, 3 Oct 2026, D-056): letters can be spoken in seven languages. The first store build is English only (D-121), and a language appears in the picker only after its own gate; don't promise others in public copy before then. The seven: English, Hindi, Spanish, Mandarin Chinese, French, Arabic and Portuguese, one language per letter, each written in its own script (Hindi in Devanagari, Arabic right to left, Chinese in characters). The app itself is in English. A mode for Hindi and English in one sentence comes in v1.1 (D-059). Until it ships, do not promise mixing languages in one sentence; the rest of this rule stands.

## How to write a notification

- One idea, one line. The rules test enforces a title of 40 characters or fewer and a body of 110 or fewer; the house target is a body under 60 (WRITING-GUIDE.md section 2 for the limits, section 8 "Push notifications" for the target).
- Invite, never remind. "Anything to tell {child} today?" not "Don't forget to write."
- No counts, no days-since, no urgency words.
- Always easy to ignore. One tap to "Not much today" is a complete answer.
- No exclamation marks in notifications (Q-NTC-7, CL-040).
- No "we" or "our" in a notification or reminder line (BL-474, ruling CMO-18; the test holds exactly those two words). Say what the parent can do, not what we will do. Also keep "Tell us" and "Let us know" out of notifications: they pass the test but read as a team asking for a report (WRITING-GUIDE.md section 8). The rules test `reminder-copy-no-we.test.ts` holds the line.

Good: "Anything to tell {child} today?" (only where the parent has turned names on for the lock screen)
Good: "A minute before bed? {child}'s book is open." (same: names on only)
Good, no name: "A minute for the book?"
Bad: "7 days in a row. Keep it going."

## Writing for grandparents

Family beyond the co-parent joins in v1.1. Until then this guidance applies to any first-time or less confident reader, and no public copy promises grandparent letters, approvals or gifts.

- Bigger ideas, fewer words. One instruction per sentence.
- Name the action plainly: "Tap the red circle and talk."
- Avoid app terms like "sync" or "feed".
- Reassure early, and only with what the product does today: "It stays in your words. We never rewrite your words."
- Make them feel wanted, not managed: "Your letters belong in {child}'s book." (A person makes letters, never stories: BRAND.md glossary.)
- Avoid "senior" or "elderly". They are Nani, Dada, Grandma, Pop.

## Saying what the product does today

Only promise what the current build does. At v1.0 (docs/DECISIONS.md, 3 Oct 2026):
- Family is the co-parent only (D-055). Grandparents, aunts and uncles are "coming in a later update", never "now".
- Recordings stay on the phone that made them, and in that person's own iPhone backup. A backup of your own recordings exists, behind a build flag that is off in the alpha, so nothing in the alpha uploads them and no copy promises it yet. A co-parent hears your voice only on your phone until v1.1 (D-059).
- Read together plays the recordings on this phone, without a moving word highlight (D-059).
- Seven spoken languages, one per letter (D-056).
- The in-app "early version, can make mistakes" note stays; the store listing never says beta (D-060).

## How we talk about privacy

Parents must never doubt that their letters are private. We say so calmly, in the few places they might wonder, and we back every word with a real control (founder decision 11, D-061).

**The promise.** One sentence, the same everywhere, word for word (`en.trust.promise`):
"Your letters and recordings are private. We never sell them, never use them for ads and never use them to train machine learning models."
Short form for a row or a footer (`en.trust.short`): "Private by default. Never sold, never used for ads."
The voice promise (`en.trust.voice`), said where a recording is made or kept: "We never imitate your voice. Your original recording is always kept exactly as you made it."

**Where it appears, and only there:**

| Place | What we say | Control behind it |
| --- | --- | --- |
| Onboarding story 4 | Your letters are yours. We never sell them and never use them for ads. | None; a business practice (Privacy Policy 5, Terms 5.3) |
| Sign-in | Why an account helps, who can read, what the email is for (`trust.signIn`). | Sign in with Apple's Hide My Email; no passwords |
| First recording, once | Words are written down on this phone; the recording stays with the letter; we never imitate your voice (`trust.firstRecording`). | On-device transcription; encrypted backup of the owner's recordings, for them alone (D-073 supersedes D-059's "no audio upload"); the original is never altered (D-058) |
| Settings, Privacy | The promise at the top, then the switches (`trust.settings`, `settings.privacy`). | Analytics off by default, sync and sharing, export, delete |
| Store listing and website | The promise in "Private by default". | Privacy Policy, privacy label |
| Welcome email | The promise, once. | Same |

**How it sounds.** One line per place, never a paragraph. State what we do, not what could go wrong. No locks, shields or "bank-level" anything. Never: hack, breach, leak, spy, steal, creepy, scary, "don't worry", "100%", "military-grade", "unhackable", "completely secure". Do not repeat the promise on screens where nobody is wondering; saying it too often sounds anxious.

**Proof before words.** Every privacy claim is registered in `docs/legal/claims-registry.yaml` with counsel approval (LEGAL-REQ, ENGINEERING_REQUIREMENTS) before a public page or store listing goes live.

## Words we lean on too much

A line that sounds automatic stops being heard. These earned their place once and then spread; reach for the specific fact instead.

- **"safe".** Say what happened and where the words are: "Nothing you saved has changed", "Your words are still here", "Every letter you have kept is still in the book". A failed save and a crash say "still on this phone"; "safe" is not used for them. Sign-in and account errors say "Nothing has changed." only when nothing did (a lost session says "You were signed out.", and a setup that did not finish says that); "Your letters are still on this phone." only where the book in front of the person holds a letter (under the code field, never in an error line, which a new phone reads too): with no recording backup in Build 12, "safe" is a promise the build does not make, and an error on a new phone is read where no letters are (packages/content/test/build12-untrue-copy.test.ts).
- **"That did not work this time".** Name what did not finish: "That didn't save", "That sign-in didn't finish", "That didn't go through".
- **"Nothing (else) to do".** Say it once in an email, never in both the preheader and the body.
- **"Here is ...".** Say the thing: "Your confirmation code", not "Here is your code".
- **"Plus is on."** A status, not a toast and a title as well. After a purchase: "Thank you. Plus is on".
- **"A minute is plenty." and "A line is plenty."** Two lines, not a template. Rotate them, and keep a repeated line to one surface.
- **"kept" in toasts.** Vary it; three toasts in a row should not all end in "kept".
- **Greeting-card cadence.** No aphorism endings ("That is love, written down"), no "not X, it is Y", no triplets that exist for rhythm ("no counters, no badges, no scores"), no "Just X" closers.

## How to write an email

- Transactional only, and only when something happened: a sign-in link or code, an invite, a security change, a deletion step, an export, a billing reminder the law asks for.
- Subject says what happened, in plain words. Preview text adds the one useful next fact.
- One action at most. Calm about security: "Didn't ask for this? You can ignore it."
- No child's name, no letter text, nothing from the book. Nothing loads from a server: the logo travels inside the email as an inline attachment, there are no web fonts, no tracking pixels and no tracked links.
- Where an email states the privacy promise, it uses `en.trust` word for word (D-061).
- Signed "Warmly," then the brand name. Every email has a plain-text version. Copy lives in `packages/content/src/emails/*.en.ts`, one file per group, each email an `EmailCopy` (`emails/types.ts`). Catalog: `docs/emails/CATALOG.md`.

## Mechanics

- Straight quotes only. No em or en dashes. Use commas, full stops or "to".
- Three full stops, never the single ellipsis character, and rarely at all.
- No emoji.
- Use {child} in templates. Never "he", "she", "him" or "her" for the child, or for anyone else in a string. Never "son", "daughter", "boy" or "girl" for the child.
- No claims we cannot prove. No rankings, no ratings, no invented reviews.

## What the checker also holds us to

`test/rules.test.ts` enforces these too. If one fails, change the words, not the test.

- No daily rhythm in anything the product says about itself: no "daily", "every day", "every night" or "a few words a day". Prompts may ask about the child's own days. Reminders, notifications and the celebration strings (code namespace `en.moments`) never count days, runs or gaps.
- The celebration strings (`en.moments`, not the Moments tab) celebrate what exists. No comparisons, no totals per person, no mention of Plus.
- The tab is called Moments. It is a place, not a thing a person makes: nothing the parent writes or says is called a moment, and push and email never say "your moments", count them or put the word in a subject line (BRAND.md glossary).
- The store and the website speak to adults. No "kids", no "for children", nothing that suggests a child uses the app alone. Adults doing things "on their own phone" is fine.
- Digital only for now. No print, printed books, hard copies, photo books or ordering a copy. "Large print" as a reading size is fine.
- No string says "beta" (D-060). The app keeps one quiet "early version, can make mistakes" note in Settings, About. The store listing also avoids "early version", "early access", "preview" and the like (App Review 2.2).
- In the iOS app and its store listing, name only Apple platforms. No other phone platform, phone maker or app store.
- If we ever talk about closing, the notice is 90 days, the same as the Terms and the Privacy Policy.
- Exclamation marks are budgeted per surface, three in all: none in notifications, the store listing, emails, the book or prompts.
- Claim only what ships: no word-by-word highlighting in Read together, and no family listening to each other's recordings, until v1.1.
- The terms we use for each thing, and the words we never use, are in the glossary in BRAND.md.
