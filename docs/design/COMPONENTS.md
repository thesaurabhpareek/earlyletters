# Early Letters component inventory and specs

Library decision: `COMPONENT_LIBRARY.md` and ADR 0101 (revised Oct 1 2026: Apple first, Android later, one codebase). Mobile: RNR copies + Uniwind + Expo UI (SwiftUI on iOS, Jetpack Compose on Android, only behind `platform/` wrappers) + Expo Router sheets + Phosphor icons. Web: shadcn/ui with the same names. Motion: `MOTION.md` is the source; this file only says which MOTION rule each component uses.
Location: `apps/ios/src/components/ui/<kebab-name>.tsx` (primitives), `apps/ios/src/components/letters/<kebab-name>.tsx` (product components), `apps/ios/src/components/platform/<kebab-name>.{ios,android}.tsx` + `<kebab-name>.tsx` fallback (the only place platform libraries may be imported; see COMPONENT_LIBRARY section 5).
Every spec ends with an **Android later** line: what changes when Android ships. "Same code" means no Android file is needed; only device QA (TalkBack, font size, animator scale 0).
Tokens are referenced by contract name only. Values belong to the designer in `packages/design-tokens/src/tokens.ts`.

**Paths (Oct 3 2026):** the app is `apps/mobile` (not `apps/ios`). Everything below marked "built" is exported from `@/components/ui` (`apps/mobile/src/components/ui/index.ts`); `components/content-blocks` and screens import from there only.

## Built on Oct 3 2026 (API summary)

| Component | Import | Key props | Accessibility built in |
|---|---|---|---|
| `Text` | `@/components/ui` | `variant` (ramp: display, hero, title1, title2, headline, body, callout, subhead, footnote, caption, label, labelSmall, letterBody, letterDateline, signature, prompt, promptHero, nameField, numeral; old shadcn names still work), `tone` (default, muted, accent, destructive, success, caution, inverse...), `caps`, `asHeading`, `scale`, `trim` (`figures`) | caps from tokens only (body and letter text uncapped to AX5); `caps` keeps the spoken name in sentence case; bundled face, no synthesis; figure features from the token (`fontVariant`); `trim="figures"` pulls the line box in to the figures' ink (`text-trim.logic.ts`, needs `tokens.fontMetrics` for the face) |
| `Button` | same | `variant` primary, secondary, outline, quiet, destructive (old: default, ghost, link); `size` sm, md, lg, capture, icon; `label`, `icon` (Phosphor component), `loading`, `fullWidth`, `haptic` | min heights not fixed heights (grows at AX); the pill holds up to two label lines, `radius.xl` from the third (BL-490); label is the accessible name; busy and disabled states; press scale 0.97 |
| `IconButton` | same | `icon`, `label` (required), `variant` plain, tinted, filled; `size` sm (hitSlop to 44), md, lg; `selected`, `color` | Large Content Viewer on iOS |
| `ButtonRow` | same | children | side by side, stacks from xxxLarge text |
| `Card` | same | `variant` raised, flat, outlined, tinted; `padding`; `radius` md, lg, xl; `onPress` + `accessibilityLabel` | pressable card is one element; press scale 0.98; inside a `CardSource`, the page that opens from it holds the press through its hold (MOTION 5f) |
| `TextField` | same | `label` (always the name), `labelHidden`, `helper`, `error`, `variant` field or letter, `trailing`, `scale` | 3:1 edge, 2 pt focus ring outside the edge, error = icon + words + announce |
| `ChoiceGroup` | same | `label`, `options` ({value, label, description, render}), `value`, `onChange`, `layout` segmented or list | radiogroup + radio with `checked`; selected = fill + edge + check; stacks at large text; `tap` haptic |
| `Chip`, `ChipGroup` | same | `label`, `variant` suggestion, filter, tag; `selected`, `icon`, `onPress`, `role` button, radio, checkbox, `accessibilityLabel` | 36 pt visual, 44 pt with hitSlop; selected = fill + edge + check; radio and checkbox read as checked |
| `Sheet` | same | `open`, `onClose`, `title`, `description`, `footer`, `hideClose`, `dismissible` | heading focus on open, modal for VoiceOver, escape gesture, visible Close; `dismissible={false}` for permission priming |
| `ListSection`, `ListRow`, `ToggleRow` | same | `title`, `subtitle`, `leading`, `trailing` (chevron, value, node), `variant` destructive, `onPress` | one element per row; value stacks under title at AX; a pressable row always shows a chevron, a value then chevron, or its own control (`showsChevron`) |
| `SpeechRow` | `@/components/settings/speech-row` | `language`; also exports `languagesInUse()` and `packsShownAsLanguages()` | One `ListRow` per spoken language in Storage, from `speechRow(state)`: here (word Remove, which asks first), downloading (22 pt progress ring and the word Stop), waiting for Wi-Fi (Stop), no space and unknown (no action), absent (Download). The row is the button; the subtitle carries the state and the percent; the hint says what a tap does. The ring never spins. Departed at `6cd2223b` and fixed by PR #712 (merged 9 Nov 2026): the action word was hidden from VoiceOver and not in the row's label, so Voice Control could not say "Tap Stop" (WCAG 2.5.3), and at AX5 the node stayed beside the title instead of stacking under it. Now the word is in the label (`ListRow` `actionWord`) and the node stacks; S1-97b (e) checks it on a phone |
| `Toast`, `ToastHost`, `useToast()` | same | `show({ message, action, durationMs, onDismiss })` | announced; with an action it never times out; swipe or Close; a new show() replaces the toast on screen in any host (2.14) |
| `PlusLine` | `@/components/tonight/plus-line` | none; shown when `plusLineShows` is true | The one standing Plus line (F14-REQ-040): `footnote` in `textMuted`, centred, no count, no price, nothing to press, no entrance. One plain element; wraps at every size. Hosts: Tonight and Write (`screens/WRITE.md`). Position: above Speak and Type on Tonight; on Write it is where #668 put it, above the two buttons (F14-REQ-040 says "above Speak and on Write"; journey row 2b). Below the buttons is PROPOSED by the CDesO, for the CPO and the founder to decide (`screens/WRITE.md` section 3) |
| `HelplineCard` | `@/components/settings/helpline-card` | `line` (a `Helpline`), `open(target)`, `callHint` | One crisis line on "If you are struggling" and "Lines in other countries": a `Card flat`, the name as a `headline` heading (level 3), the `how` line in `subhead` muted, and Call and Text in a `ButtonRow` (stacks from xxxLarge). Each button's name adds the line ("Call {name}"); a tap opens Phone or Messages and never dials, or shows the number to copy. Haptics none (`screens/STRUGGLING.md`). Departed at `6cd2223b` and fixed by PR #713 (merged 9 Nov 2026): the buttons were `secondary`, whose fill is 1.08 : 1 (light) and 1.33 : 1 (dark) against the card; they are now `outline`; S1-150 (g) checks it on a phone |
| `EmptyState` | same | `art` (any LineArt name), `title`, `body`, `action`, `align` | heading; drawing decorative; breath off under Reduce Motion |
| `StateScreen`, `StateScreenView`, `InlineState` | same | `kind` empty, error, notFound, loading; `title`, `body`, `art`, `glyph` (Phosphor), `drawing` (StateScreen: any picture), `primary` ({label, onPress, icon, loading}), `quiet` (list), `header` (StateScreen) | the one pattern for loading, empty, error and not-found (2.15a); 20 pt gutters, picture centred, heading and sentence start-aligned, action pinned below AX1 (PinnedActionLayout); heading first; live region polite; loading is `busy`; actions are buttons |
| `Lamp`, `LampView`, `useUnlitRoom()` | `@/components/ui/lamp` | `scene`, `daypart`, `anchor`, `intensity` (a multiplier), `still`, `persistKey` (`firstRun`, `tabs`), `arrive`; `LampView` adds `focused` | decorative, no touches, hidden from VoiceOver; none under Increase Contrast or Reduce Transparency; still under Reduce Motion (2.16a) |
| `BookCover` | `@/components/book/book-cover` | `name`, `signsAs`, `size` sm, thumb, md, lg; `state` closed, open; `openOnMount`, `behindName` (twins), `animate`, `accessibilityLabel` | decorative unless labelled; never an ellipsis glyph; type does not scale (artwork; the name is real text around it); a new name or signature cross-fades (2.24) |
| `CoverBand` | `@/components/book/cover-band` | `title`, `age` (the prop allows null; the Book passes `coverAge`, which never returns null: it says "Before You" without a birthday), `switcher`, `readTogether` ({label, hint, onPress} or null), `months` ({label, hint, onPress} or null), `settings` ({label, onPress}) | The Book's one lit object (`screens/BOOK_PAGE.md`). `display` title as heading level 1, `callout` age, Read together as a full-width 48 pt `secondary` button with its icon; the Months button and the gear are placed over the space kept for them, and so is the switcher. VoiceOver order in the tree: title, age, switcher, Read together, Months, Settings (on a device iOS may order by position). A 1 pt amber edge at 40 percent and a still gold radial at the scheme's peak times 0.35; Increase Contrast or Reduce Transparency: a plain 1 pt `line` edge, no light. From AX1 it stacks in the same order and Read together grows with its label. Haptics none, nothing moves. Departs: Read together's fill is a tint with no edge on the band |
| `MonthsSheet` | `@/components/book/months-sheet` | `open`, `rows` (`MonthRow[]` from `monthRows`), `onClose`, `onChoose` | A `Sheet` titled "Go to a month" (the title takes focus; modal; escape gesture; Close) over one `ListRow` per month that has letters, newest first: the month in words as the title, the spoken count line ("3 letters, from Mama and Papa") as the subtitle, a chevron. Scrolls inside the sheet, at most 60 percent of the window high. No haptic. Choosing a month is a fade, never an animated scroll. Departs: the same hint on every row |
| `ExcerptFade`, `FadeEdge` | `@/components/motion/excerpt-fade` | `text`, `lines`, `variant`, `surface`, `scale` | the whole text stays in the element (VoiceOver reads it all); no ellipsis glyph |
| `PageTurn` | `@/components/motion/page-turn` | `pageKey`, `direction`, `renderPage`, `onSwipe`, `canNext`, `canBack` | the leaving page is hidden (VoiceOver, TalkBack, and `aria-hidden` on web) and takes no touches; the screen keeps its buttons (MOTION 5m) |
| `CardSource`, `CardText`, `CardToPage`, `PageOpening`, `useCardToPageClose()`, `useCardToPagePhase()`, `useHiddenBehindCardPage()` | `@/components/motion/card-transition` | `CardSource`: `id`; `CardText` (the card's dateline and excerpt): `lineHeight` (its body's, from `lineHeightFor`), `rtl`; `CardToPage`: `id`, `opening` (a function of `focus`: the page's dateline and whole letter, in the card's column, with `focus` on the dateline or heading), `onClosed`; `PageOpening`: `lineHeight`, places `opening` in the page; `useCardToPagePhase()`: `phase`, `carried`, `home` (the carried words are within 4 pt of their place), for the page to bring in the rest of itself; `useHiddenBehindCardPage()`: props for the Book's root | the card's words are carried, never redrawn; only the rest cross-fades in. The card's press (a `Card` inside the `CardSource`) is held through the hold, and the move starts from the card as pressed. Under Reduce Motion, with no measured card, or when the page's column or type size differs from the card's, nothing moves: inside one 200 ms fade the Book goes under the veil and the whole page fades in after it (a hand-off, both ways). Modal for screen readers (the Book hidden behind it); focus lands on `focus` once the page has arrived. The Book goes under a full-screen veil of the page's paper over the lamp's leaving time while the card holds, then the paper grows, so no edge cuts a legible line and nothing blinks; back, the veil lifts over the lamp's return time once the paper is home (MOTION 5f) |
| `routeTransitions`, `useRouteTransitions()`, `useSheetMotion()` | `@/lib/motion` | the table of presentation and animation per root route (EXPERIENCE_PASS 5.8), read by `app/_layout.tsx`; the Sheet's spring | our moves a 200 ms cross-fade under Reduce Motion; the platform's follow the system (MOTION 5l) |
| `ModalHeader`, `BackButton` | same | `ModalHeader`: `onClose`, `leading`, `title`, `closeHint`, `closeLabel`, `closeDisabled`; `BackButton`: `onPress`, `label` | the only two navigation controls a screen draws itself (2.1a); both 44 pt minimum |
| `LineArt` | same | `name` (envelope, envelopeOpen, moon, page, together, lamp, window, readingLamp), `width`, `wash`, `animate`, `delayMs` | decorative; drawn stroke by stroke from a stroke table, complete under Reduce Motion |
| `UIProvider` | same | `toastBottomOffset` | wraps GestureHandlerRootView, BottomSheetModalProvider, Increase Contrast variables, ToastHost, font loading |
| `Toggle` | `@/components/platform/toggle` | `label`, `description`, `value`, `onValueChange` | SwiftUI Toggle on iOS, RN Switch with a 3:1 off track elsewhere |
| `BlurSurface` | `@/components/platform/blur-surface` | `material` chrome or thin, `edge` | solid under Reduce Transparency |
| `announce`, `useFocusOnMount`, `isAccessibilitySize`, `useIsAccessibilitySize`, `useIsLargeText`, `useContrastPreference`, `useTheme` | `@/lib/a11y` | | |
| `useMotion`, `useReducedMotion`, `layoutSpring` | `@/lib/motion` | | |
| `haptic` | `@/lib/haptics` | `tap`, `press`, `soft`, `success`, `warning` | |

**Rows added 9 Nov 2026** (`CoverBand`, `MonthsSheet`, `SpeechRow`, `PlusLine`, `HelplineCard`), written from the code at develop `6cd2223b`; the screens that use them are in `screens/` (`BOOK_PAGE.md`, `WRITE.md`, `STRUGGLING.md`, `DELETE_THIS_BOOK.md`). Since PR #674 no screen uses the `numeral` type or `trim="figures"`; both remain in `Text`.

**Changed from the specs below (Oct 3):** Button plays no haptic by default (MOTION 6 policy: outcomes only); the Sheet is @gorhom/bottom-sheet, not an Expo Router form sheet (COMPONENT_LIBRARY 0.1); SegmentedControl is served by `ChoiceGroup layout="segmented"` until a native segmented control is needed; AudioPlayer is owned by the player agent (`components/player/audio-player.tsx`).

---

## 0. Shared rules (apply to every component)

### 0.1 Accessibility baseline
- **Targets:** every tappable thing is at least 44×44pt. If the visual is smaller, use `hitSlop` to reach 44.
- **Roles:** use RN `role` (or `accessibilityRole`): `button`, `link`, `header`, `switch`, `adjustable`, `tab`, `image`, `text`, `alert`.
- **Labels** describe the thing ("Speak a note"); **hints** describe the result ("Starts recording"). Hints are optional and never repeat the label.
- **Dynamic Type:** never set `allowFontScaling={false}`. Caps come only from `tokens.type[*].maxScale` through `Text` (display 1.6, title1 1.8, title2 2.0, letterDateline 2.4); body, label and letter text are uncapped (TDD 09 C1, decided in favour of DESIGN_LANGUAGE 3). Layouts must reflow at AX5: rows stack, nothing truncates silently, and buttons grow taller instead of clipping. Android: the same props apply to the system font size; check at maximum size on device.
- **Reduce Motion:** never read the setting directly. Use `useMotion()` → `{ reduced, spring(token), fade() }` (MOTION section 4). Movement keeps `ReduceMotion.System`; the fallback is a paired 200ms opacity fade (`motion.fadeMs`), not a jump. Android: animator scale 0 reports reduced.
- **Reduce Transparency / Increase Contrast:** `BlurSurface` falls back to `surfaceRaised`; `line` gets thicker. Android never blurs.
- **Focus:** `focus` colour ring (2pt) for keyboard and Switch Control on iOS, keyboard / switch access on Android, and `focus-visible` on web.
- **Screen readers:** specs say VoiceOver; every one also applies to TalkBack.
- **Colour is never the only signal.** Recording uses a label and a shape as well as `recording` red.

### 0.2 Haptics: five intents only (`lib/haptics.ios.ts` / `lib/haptics.android.ts` / `lib/haptics.ts` no-op)
Mapping follows MOTION section 6.
| Intent | iOS (`expo-haptics`) | Android (`performAndroidHapticsAsync`) | Used for |
|---|---|---|---|
| `tap` | `selectionAsync()` | `Segment_Tick` | Chip toggle, Put it back, Reading Size, speed, pause/resume |
| `press` | `impactAsync(Light)` | `Context_Click` | Record start/stop, Speak/Type |
| `soft` | `impactAsync(Soft)` | `Long_Press` | Letter long-press menu, "Not much today" |
| `success` | `notificationAsync(Success)` | `Confirm` | Letter saved |
| `warning` | `notificationAsync(Warning)` | `Reject` | Destructive confirm shown, discard confirmed |
None on playback, highlight, milestones, tabs, sheets opening, scroll, or keystrokes; never more than once in 100ms. A haptic always accompanies a visible change (iOS mutes it in Low Power Mode and while recording, MOTION section 6).

### 0.3 Motion (from MOTION.md)
- Springs `motion.snappy` / `standard` / `gentle` (DESIGN_LANGUAGE section 8), plus proposed `fadeMs` 200, `enter` (opacity 0→1, y 8→0, 280ms), `staggerMs` 30 (max 6), `sequenceMaxMs` 900, `newMarkMs` 1600 (MOTION section 3). Same values on Android.
- Press feedback for all pressables: scale 0.97, opacity 0.9 on `snappy`; release springs back. Interruptible: springs start from the current value.
- **Controls never animate in** (MOTION principle 2): buttons are opaque and hittable from the first frame.
- **Saves are instant; animation is the receipt** (principle 3): commit, haptic, then animate.
- Animate only `transform` and `opacity` (exceptions: highlight wash width, transitioning card radius). Never font size, shadows, Android `elevation`, blur.
- **No Lottie or Rive in v1.** Line drawings use `react-native-svg` `strokeDashoffset`.
- Native chrome (tabs, sheets, alerts, push/back, Android predictive back) keeps platform motion; we never re-create it.

### 0.4 Shared types (`packages/ui-contract` later; inline for now)
```ts
type Tone = 'neutral' | 'accent' | 'success' | 'caution' | 'recording';
type TypeStyle = 'display'|'title1'|'title2'|'headline'|'body'|'callout'|'subhead'|'footnote'|'caption'|'letterBody'|'letterDateline';
type Elevation = 0 | 1 | 2 | 3;
type HapticIntent = 'tap' | 'press' | 'soft' | 'success' | 'warning';
type IconName = keyof typeof import('phosphor-react-native');   // Phosphor glyph, rendered through our Icon (weights per DESIGN_LANGUAGE 7)
type Author = { id: string; displayName: string; relation: string; signature: string; avatarUrl?: string }; // signature e.g. "From Papa"
```

### 0.5 Web parity rule
Each component file starts with a header comment: `// web: apps/web/components/ui/<name>.tsx, props parity: yes|partial (<diff>)` and `// android: same | platform/<name>.android.tsx`. Variant names never differ between platforms.

---

## 1. Benchmark: Airbnb polish → our inventory

Airbnb's public material on its Design Language System (DLS) describes one shared component set across platforms. The specifics below come from observing the shipping app; they are **design observations, not sourced claims**.

| Airbnb pattern | What makes it feel polished | Our component |
|---|---|---|
| Listing **cards** | Image first, generous radius, no borders, metadata in two muted lines, whole card is one tap target, light press scale | **Card**, **LetterCard** (photo or excerpt first, signature second, date third) |
| **Image carousel** in cards | Paging with small dots, swipe does not trigger the card tap, aspect ratio locked so the feed never jumps | **PhotoFrame** (`aspect` locked, multi-photo paging with dots) |
| **Sheets** (filters, details) | Native detents, grabber, content scrolls inside the sheet, background dims progressively | **Sheet** (Expo Router form sheet with detents; Android bottom sheet) |
| **Chips** (categories, filters) | Horizontally scrolling pills, selected = filled ink, haptic tick, icon + label | **Chip** (month filters, author filters, tags) |
| **Sticky CTA** (Reserve bar) | Bottom bar that stays above safe area, price on left, one strong button on right, hairline top border | **CaptureBar** (Speak / Type equal weight, "Not much today" quiet) and `StickyFooter` slot in **Sheet** |
| **Section headers** with large type | Calm hierarchy, lots of whitespace | **MonthChapterHeader** |
| **Wishlist heart** micro-interaction | Instant optimistic toggle, small spring, undo via toast | **IconButton** + **Toast (undo)** |
| Listing open | Card grows into the detail screen | **LetterCard** measured-rect open (MOTION 5f) |
| **Skeletons** while loading | Shapes match final layout, no spinners in feeds | `loading` state on Card / LetterCard / PhotoFrame |

---

## 2. Component specs

Format per component: purpose · variants · props · states · accessibility · haptics · motion · builds on.

### 2.1 Button
- **Purpose:** the main way to act. One `primary` per screen at most.
- **Variants:** `primary` (accent fill, `onAccent` text), `secondary` (`accentSoft` fill, `text` label, `accent` icon; a tint with no edge, so on a card or a lit host use `outline`: PROPOSED, `screens/STRUGGLING.md` section 6), `outline` (1 pt `controlBorder` edge, `text` label), `quiet` (no fill, `accent` text, for "Not much today" or "Skip"), `destructive` (no fill, `destructive`-tone label; the word carries the meaning). PROPOSED, not yet a rule (`screens/DELETE_THIS_BOOK.md` section 11, item 10; design-systems to decide): a destructive fill on a confirm page only, by a class from the caller. Today Delete this book draws an edge until the typed word matches, then a `destructive` fill with an `onDestructive` label from a class in the screen. Sizes: `sm` (44pt), `md` (48pt), `lg` (56pt, CTAs), `capture` (64pt, Speak and Type), `icon` (44 x 44). The built table above is the prop list; the block below is the original sketch.
```ts
type ButtonProps = {
  variant?: 'primary' | 'secondary' | 'quiet' | 'destructive';
  size?: 'md' | 'lg';
  label: string;
  leadingIcon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  haptic?: HapticIntent | false;          // default 'press' for primary, 'tap' otherwise
  onPress: () => void;
  accessibilityHint?: string;
  testID?: string;
};
```
- **States:** default, pressed, disabled (still announced; built Oct 16: a filled button that is not ready drops its fill for a 1 pt `controlBorder` outline with the label in `textMuted`, never a pale fill or 40% opacity, EXPERIENCE_PASS S01), loading (spinner replaces icon, label stays for VoiceOver, `aria-busy`), focus-visible.
- **A11y:** `role="button"`, label = `label`, `accessibilityState={{ disabled, busy: loading }}`. Min height is the size's floor (`sm` 44, `md` 48, `lg` 56). The label wraps at large Dynamic Type sizes and never truncates. Up to two lines the button keeps the pill; from the third line its corner is `radius.xl` (34 pt), so a full-width button that has grown tall is not an oval (council ruling CDesO-14, BL-490; `button.logic.ts` `wrappedLabelRadius`, from the line count the label's own text layout reports; the web keeps the pill).
- **Haptics:** as above; fires on press-in, not release.
- **Motion:** press scale on `snappy`; loading cross-fade on `standard`.
- **Builds on:** RNR `button.tsx` (rewrite `group-active` to the Pressable `pressed` render prop). Web: shadcn `Button`, variants renamed `default→primary`, `ghost→quiet`.
- **Android later:** same code. Our pill and press scale, not Material ripple (one brand feel, MOTION section 3). `haptic` maps through 0.2.

### 2.2 IconButton
- **Purpose:** icon-only action (close, more, play, heart).
- **Variants:** `plain`, `tinted` (`accentSoft` circle), `filled` (accent circle). Sizes `sm` (visual 32, hit 44), `md` (44), `lg` (64, for transport controls).
```ts
type IconButtonProps = {
  icon: IconName; label: string;            // label required: VoiceOver text
  variant?: 'plain' | 'tinted' | 'filled';
  size?: 'sm' | 'md' | 'lg';
  selected?: boolean;                         // toggle buttons (heart, favourite)
  disabled?: boolean; haptic?: HapticIntent | false;
  onPress: () => void;
};
```
- **States:** default, pressed, selected (icon filled, `accessibilityState.selected`), disabled.
- **A11y:** `role="button"`; `label` is mandatory at the type level; `hitSlop` brings `sm` to 44.
- **Haptics:** `tap`; toggles fire `tap` on both directions.
- **Motion:** selected toggle springs the icon 1→1.15→1 on `snappy`.
- **Builds on:** RNR `button` (size `icon`), Phosphor via our `Icon`. Web: shadcn `Button size="icon"`.
- **Android later:** same code. Phosphor renders through `react-native-svg` on Android; confirm in the Android smoke test.

### 2.3 Text
- **Purpose:** the only way text is rendered. It maps one to one to the type styles.
```ts
type TextProps = RNTextProps & {
  variant?: TypeStyle;                         // default 'body'
  tone?: 'default' | 'muted' | 'accent' | 'onAccent' | 'caution' | 'success';
  weight?: 'regular' | 'medium' | 'semibold';  // only where the style allows
  asHeading?: 1 | 2 | 3;                       // sets role="header"
  selectable?: boolean;                        // true for letterBody
  scale?: number;                              // Reading Size, letter styles only
  trim?: 'figures';                            // line box trimmed to lining figures (numeral)
};
```
- **Mapping:** `display/title1/title2` → heading roles when `asHeading` is set. `letterBody` uses `font-letter` with a generous line height. `letterDateline` uses small caps-like tracking and the `textMuted` tone. `maxFontSizeMultiplier`: 2.0 for `letterBody`/`body`/`callout`, 1.5 for others, 1.3 for `display`.
- **States:** none. **Haptics:** none. **Motion:** none.
- **Figures:** a style that sets numbers carries its figure features in the token (`numeral`: lining, proportional) and never negative tracking (`packages/design-tokens/test/fonts.test.ts` measures the 1 and 8 of "18" in the bundled face). `trim="figures"` is text-box-trim for numerals: with the line at least as tall as the face, iOS and the web both centre the face, so the margins from `tokens.fontMetrics` (ascent, descent, figure height, figure side bearing) leave exactly the figures' ink, scaled with Dynamic Type up to the style's cap. The left margin removes the figure's side bearing so a large numeral starts on the same optical edge as the small text beside it.
- **A11y:** never truncate `letterBody`; `numberOfLines` is allowed only for previews and must have a full-text `accessibilityLabel`.
- **Builds on:** RNR `text.tsx` (`TextClassContext` kept; variants replaced with our 11 styles). Web: a `Text` component that renders `p`/`h1..h3`/`span` with the same variant classes.
- **Android later:** same code. Bundle Mukta, Literata and Tiro as app fonts (no system fallback differences); check Devanagari matras and line height on Android, and the 1.08x Tiro factor.

### 2.4 Card
- **Purpose:** a generic container for grouped content and settings blocks.
- **Variants:** `flat` (elevation 0, `surface`), `raised` (elevation 1, `surfaceRaised`), `outlined` (`line` hairline).
```ts
type CardProps = ViewProps & {
  variant?: 'flat' | 'raised' | 'outlined';
  padding?: 0 | 3 | 4 | 5 | 6;                 // space scale
  onPress?: () => void;                        // makes the whole card one button
  accessibilityLabel?: string;                 // required when onPress is set
  loading?: boolean;                           // skeleton shimmer
};
```
- **States:** default, pressed (if pressable), loading.
- **A11y:** if pressable: `role="button"`, children are grouped (`accessible`) with one label. Otherwise children are read separately.
- **Haptics:** none by default. **Motion:** press scale 0.98 on `snappy`; skeleton pulse on `gentle` (off with Reduce Motion; counts as the one loop on screen, MOTION section 7).
- **Builds on:** RNR `card.tsx`. Web: shadcn `Card`.
- **Android later:** same code. Shadows: elevation from `tokens.ts` as `boxShadow`; verify Android rendering; never animate shadow or `elevation`. Dark mode already uses border, not shadow.

### 2.5 LetterCard
- **Purpose:** the main object in the memory book: one note or letter in the feed.
- **Variants:** `note` (short, excerpt only), `letter` (title line + 3-line excerpt), `withPhoto` (PhotoFrame on top), `withAudio` (small waveform glyph + duration), `draft` (dashed `line` border, "Draft" caption), `pendingApproval` (family letter awaiting parent approval: `caution` dot + "Waiting for you").
```ts
type LetterCardProps = {
  id: string;
  kind: 'note' | 'letter';
  excerpt: string;
  title?: string;
  author: Author;                              // renders Signature
  createdAt: Date; childAgeLabel: string;      // "4 months, 2 weeks"
  photo?: { uri: string; blurhash?: string; aspect?: number };
  audio?: { durationSec: number };
  status?: 'saved' | 'draft' | 'pendingApproval' | 'syncing';
  onPress: (id: string) => void;
  onLongPress?: (id: string) => void;          // opens ContextMenu (share, edit, delete)
};
```
- **States:** default, pressed, syncing (small progress glyph, no layout shift), draft, pendingApproval, loading skeleton.
- **A11y:** one element, `role="button"`, label composed as "Letter from Papa, 4 months 2 weeks. 'Today you laughed at...'. Has voice recording, 1 minute 12." Hint: "Opens the letter." Long-press exposed as `accessibilityActions` [`share`, `edit`, `delete`] so VoiceOver users can reach them without a long-press.
- **Haptics:** `soft` on long-press menu open.
- **Motion:** press scale 0.98 (`snappy`). Open: **measured-rect transition** (MOTION 5f): measure the card on the UI thread, push a `transparentModal` with `animation: 'none'`, animate translate + scale and radius `md`→0 on `standard`, content fades in from 60%; dismiss reverses or fades 200ms. No shared-element API in v1. New letter after save: already in place with an `accentSoft` wash fading over `newMarkMs` (MOTION 5e). Chapter interior: first 6 cards `enter` with 30ms stagger. RM: 200ms cross-fade.
- **Builds on:** our Card + PhotoFrame + Signature + Text; long-press through `platform/action-menu` (never Expo UI directly). Web: same composition with shadcn `Card` + `ContextMenu`.
- **Android later:** same card and transition code (MOTION 5f is the v1 default on both). `action-menu.android.tsx` opens a `fitToContents` Sheet listing Share / Edit / Delete instead of a context menu; `accessibilityActions` unchanged. Android back and predictive back run the dismiss path.

### 2.5b AppNote and QuietDayRow (the app's own words, D-084)
The Book is a record of what people said. When the app must say something, it says it small and unsigned, and never in the letter's type.
- **AppNote:** `components/book/app-note.tsx`. A small Microphone glyph (16 pt, EXPERIENCE_PASS S26; the Info glyph read as a warning) and one line in the `footnote` style (sans, muted). Never serif, never italic, no "From ..." line under it. Used for a recording that is waiting for its words and for one with no words in it ("No words in this one. The recording is kept just as it is."), on the LetterCard, the letter page and Read together. Plain text for VoiceOver (the glyph is hidden). The Reading Size scale applies on the letter page and Read together.
- **QuietDayRow:** `components/book/quiet-day-row.tsx`. "Not much today" stores a mark with no words, so the Book shows a small row, not a card: a Moon glyph, the date and "A quiet day", muted sans, unsigned, no Private chip. Minimum height 44 pt, Dynamic Type uncapped. It is not a button into a letter page. VoiceOver reads "{date}. A quiet day, kept." Long-press, or the VoiceOver action "Remove this mark", removes it with an Undo toast ("Removed.", 2.14).
- **Rules:** a mark is hidden on a day that also has a letter. It never enters a count, a chapter line, a streak or an insight; a chapter of only marks shows no count line. It is never printed, read aloud in Read together, or moved into the book. In the export it is a row with `final_text: ''` and a small file holding the date and the label.
- **Android later:** same components.

### 2.6 Chip
- **Purpose:** filters (month, author), tags, and selection of one or many options.
- **Variants:** `filter` (toggle, selected = `text` fill + `bg` label), `choice` (single-select group), `tag` (read-only, `accentSoft`), `input` (removable, trailing ×).
```ts
type ChipProps = {
  label: string; icon?: IconName;
  variant?: 'filter' | 'choice' | 'tag' | 'input';
  selected?: boolean; disabled?: boolean;
  onPress?: () => void; onRemove?: () => void;
};
type ChipGroupProps = { scroll?: boolean; multiple?: boolean; label: string; children: React.ReactNode };
```
- **States:** default, pressed, selected, disabled.
- **A11y:** `filter`/`choice`: `role="button"` with `accessibilityState.selected` (choice inside a `radiogroup` on web). `ChipGroup` has an `accessibilityLabel` ("Filter by author"). Height is 36 visual with `hitSlop` to 44. `input` remove has its own label "Remove {label}".
- **Haptics:** `tap` on toggle. **Motion:** fill cross-fade on `snappy`.
- **Builds on:** RNR `toggle.tsx` / `toggle-group` (`@rn-primitives/toggle`), horizontal ScrollView. Web: shadcn `ToggleGroup` / `Badge`.
- **Android later:** same code (our chips, not Compose `Chip`). Also the fallback for SegmentedControl at large text sizes on both platforms.

### 2.7 TextField
- **Purpose:** single-line input (child name, family member name, email for waitlist).
```ts
type TextFieldProps = Omit<TextInputProps, 'style'> & {
  label: string;                               // always visible, never placeholder-only
  helper?: string; error?: string;
  face?: 'sans' | 'serif';                     // 'serif': what is typed in the letter face, 22 pt (nameField)
  leadingIcon?: IconName; clearable?: boolean;
};
```
- **States:** default, focused (`focus` 2pt ring), filled, error (`caution` text + icon + message), disabled.
- **Face:** Mukta (`body`) by default. `face="serif"` sets what is typed in the letter face, Literata 22 pt (`nameField`, uncapped): the child's name on first run is the book's title (EXPERIENCE_PASS S05). The label, helper and error stay Mukta.
- **A11y:** the label is linked (`accessibilityLabel={label}`, `aria-labelledby` on web); the error is announced to VoiceOver via `announce` (`lib/a11y.ts`), and on Android it sits in a polite live region (`accessibilityLiveRegion="polite"`, `text-field.tsx`), which TalkBack reads, since `announce` does nothing on Android; height 48. Uses the correct `textContentType`/`autoComplete` (name, email).
- **Haptics:** `warning` once on submit error only. **Motion:** ring fade on `snappy`.
- **Builds on:** RNR `input.tsx` + `label.tsx`. Web: shadcn `Input` + `Label`.
- **Android later:** same code. Map `textContentType` to `autoComplete` (Android uses `autoComplete`); check the focus ring is not doubled by the Android underline. On Android the error is read from its live region, not announced (`announce` is a no-op there; `docs/tdd/09-accessibility-design-system.md` section 8.1).

### 2.8 TextArea (letter typing)
- **Purpose:** the Type half of capture. It should feel like writing on paper, not filling a form.
- **Variants:** `letter` (full screen, `letterBody` style, no border, ruled baseline optional), `compact` (inline edit of a transcript).
```ts
type TextAreaProps = Omit<TextInputProps, 'style' | 'multiline'> & {
  variant?: 'letter' | 'compact';
  label: string;                               // visually hidden in 'letter', still read
  dateline?: string;                           // "Tuesday, 4 months old" above the text
  autosaveState?: 'idle' | 'saving' | 'saved' | 'offline';
  maxLength?: number;                          // soft; shows count only past 90%
};
```
- **States:** empty (warm placeholder prompt, e.g. "What happened today?"), typing, autosaving (quiet caption "Saved"), offline ("Saved on this phone"), error.
- **A11y:** `role` is text input; the label is read; autosave changes are announced politely at most every 10s. Keyboard avoidance through `KeyboardAvoidingView`/`keyboardLayoutGuide`. Scales to AX5 with no fixed height.
- **Haptics:** none while typing. `success` when the user taps Done and the letter is saved.
- **Motion:** none on the input (controls never animate in). Dateline is static text.
- **Builds on:** RNR `textarea.tsx` restyled. Web: shadcn `Textarea`.
- **Android later:** same code. Keyboard: `KeyboardAvoidingView` behaviour differs (Android usually `height` or none with edge-to-edge); test in a `formSheet`. Set `textAlignVertical="top"` for multiline on Android.

### 2.9 SegmentedControl
- **Purpose:** switching views on one screen (Read / Listen; All / Notes / Letters).
```ts
type SegmentedControlProps<T extends string> = {
  segments: { value: T; label: string }[];     // 2 to 4 segments
  value: T; onChange: (v: T) => void;
  label: string;                               // group label for VoiceOver
};
```
- **States:** selected, pressed, disabled segment.
- **A11y:** native UISegmentedControl semantics (VoiceOver "1 of 3, selected"). Labels stay short; at AX sizes, more than 2 segments falls back to a Chip group.
- **Haptics:** native. Our `tap` is not called (no double haptic).
- **Motion:** native.
- **Builds on:** `platform/segmented-control.ios.tsx`: Expo UI SwiftUI `Picker` with `pickerStyle('segmented')` inside a sized `Host`. Screens import `platform/segmented-control` only. Web: shadcn `Tabs` (list only) or `ToggleGroup`.
- **Android later:** `segmented-control.android.tsx` uses Expo UI Compose `SingleChoiceSegmentedButtonRow` + `SegmentedButton` (Material 3 look, native haptics), coloured from tokens. Same props. The universal `@expo/ui` Picker has no segmented style, so two files are required.

### 2.10 Toggle
- **Purpose:** on/off settings (backup on, reminders on, share with family).
```ts
type ToggleProps = { label: string; description?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean };
```
- **States:** on, off, disabled.
- **A11y:** `role="switch"`, label and description are read together; the whole row is the target.
- **Haptics:** native. **Motion:** native.
- **Builds on:** `platform/toggle.ios.tsx`: Expo UI SwiftUI `Toggle` with `tint(accent)`, inside ListRow. Web: shadcn `Switch`.
- **Android later:** `toggle.android.tsx` uses Expo UI Compose `Switch` with `colors` from tokens (`checkedTrackColor` = `accent`). Same props. (Universal `Switch` exists but has no colour prop, so we keep two small files.)

### 2.11 ListRow
- **Purpose:** settings, family members, and export options.
- **Variants:** `navigation` (chevron), `toggle` (trailing Toggle), `value` (trailing muted value), `destructive` (title in the `destructive` tone, no chevron, the words say the action; DESIGN_LANGUAGE 2 also asks for an icon, which no caller passes yet: `ListRow` has a `leading` slot), `author` (leading Avatar).
```ts
type ListRowProps = {
  title: string; subtitle?: string;
  leading?: React.ReactNode;                   // icon or Avatar
  trailing?: 'chevron' | 'none' | React.ReactNode;
  variant?: 'default' | 'destructive';
  onPress?: () => void;
  accessibilityHint?: string;
};
```
- **States:** default, pressed (`surfaceRaised` highlight), disabled.
- **A11y:** one element; `role="button"` if pressable (or `link` for navigation on web); min height 44, grows with type; the subtitle wraps.
- **Haptics:** none (navigation is not a haptic moment). **Motion:** highlight fade on `snappy`.
- **Builds on:** Pressable + Text + Separator (RNR). Long lists use FlashList. Web: a plain `<li>` with shadcn `Separator`.
- **Android later:** same code. Chevron is iOS idiom; on Android hide it via `android:hidden` (Uniwind platform selector) for `navigation` rows **(opinion)**. Pressed highlight stays ours (no ripple).

### 2.12 Sheet
- **Purpose:** focused tasks without leaving context: capture options, letter details, author picker, export.
- **Variants:** `auto` (`fitToContents`), `half` (detents `[0.5, 1]`), `full` (`[1]`).
```ts
// Route-level: app/(sheets)/<name>.tsx with Stack.Screen options
type SheetOptions = {
  detents: 'fitToContents' | number[];          // e.g. [0.5, 1]
  initialDetentIndex?: number;
  grabber?: boolean;                            // default true
  cornerRadius?: number;                        // from radius.xl
  undimmedUpTo?: number | 'none';
};
// In-sheet layout helper
type SheetBodyProps = { title?: string; children: React.ReactNode; footer?: React.ReactNode /* sticky CTA */ };
```
- **States:** detent positions, keyboard-raised, dismissing (if there is unsaved text, `preventRemove` plus a confirm Dialog).
- **A11y:** native modal trap; the title is `role="header"`; Escape/two-finger-Z dismisses; the footer stays above the keyboard and the home indicator.
- **Haptics:** none (MOTION section 6; native detent behaviour stays as-is).
- **Motion:** native sheet; sheet content adds no entrance (MOTION 5i).
- **Builds on:** **Expo Router** `presentation: 'formSheet'` via `platform/sheet-options.{ios,android}.ts` → `sheetScreenOptions(variant)`, plus `SheetBody`. iOS: `sheetAllowedDetents`, `sheetGrabberVisible`, `sheetCornerRadius`. The footer is our own `StickyFooter` on both platforms. Web: shadcn `Drawer` (mobile widths) / `Dialog` (desktop).
- **Android later:** `sheet-options.android.ts` caps detents at 3, drops the grabber (iOS only), and sets no header: `SheetBody` always renders the title, because native headers do not render inside Android form sheets. Do not use `unstable_sheetFooter` (experimental). Back button dismisses (with the same unsaved-text guard).

### 2.13 Dialog / Alert
- **Purpose:** confirm destructive or irreversible actions (delete letter, remove family member, leave with unsaved text). Never for information alone.
```ts
type ConfirmOptions = {
  title: string; message?: string;
  confirmLabel: string; cancelLabel?: string;   // default "Cancel"
  destructive?: boolean;
};
function confirm(opts: ConfirmOptions): Promise<boolean>;          // imperative helper
type DialogProps = { open: boolean; onOpenChange(o: boolean): void; title: string; children: React.ReactNode; actions: React.ReactNode }; // custom content (rare)
```
- **States:** open, closed.
- **A11y:** native alert semantics; focus goes to the title; destructive is the second button, never the default.
- **Haptics:** `warning` when a destructive confirm appears.
- **Motion:** native.
- **Builds on:** React Native `Alert.alert` for `confirm()` (native UIAlertController on iOS, with `style: 'destructive'`). RNR `dialog.tsx` / `alert-dialog.tsx` (`@rn-primitives/dialog`) for custom content. Web: shadcn `AlertDialog`.
- **Android later:** same `confirm()` code. Android shows a Material alert, max 3 buttons, ignores `destructive` styling, and is not dismissible by tapping outside unless `cancelable: true` (we pass it so it resolves `false`). The confirm label is always an explicit verb ("Delete letter"). RNR dialog: same code.

### 2.14 Toast (undo)
- **Purpose:** quiet confirmation with undo after a reversible action (deleted, archived, marked "Not much today"). It replaces most confirm dialogs.
```ts
type ToastOptions = {
  message: string;                              // "Letter deleted"
  action?: { label: 'Undo' | string; onPress: () => void };
  durationMs?: number;                          // default 5000; 8000 if action; paused while VoiceOver focused
  tone?: 'neutral' | 'success' | 'caution';
};
function toast(opts: ToastOptions): void;      // from useToast()
```
- **States:** entering, visible, action-pressed, leaving. One toast at a time, for the whole app: a new show() replaces the toast on screen whichever `ToastHost` draws it (the root host and the tabs host share one store, `components/ui/toast.logic.ts`), so a stale toast never sits under a newer one or contradicts it (EXPERIENCE_PASS principle 8, S38). In the same host the box stays and the new words cross-fade over the old (`motion.swapMs`, 150 ms, EXPERIENCE_PASS 5.8 row 11); the replaced toast's `onDismiss` runs, because its Undo can no longer be pressed; a late timer or swipe on a replaced toast never closes the new one. Tested in `apps/mobile/test/toast.test.ts`.
- **A11y:** announced to VoiceOver via `announce` ("Letter deleted. Undo available."); on Android the toast is a polite live region (`toast.tsx`), which TalkBack reads, since `announce` does nothing there. With VoiceOver on, duration extends to 10s and the toast is focusable. It sits above CaptureBar and the safe area. The undo target is 44pt.
- **Haptics:** none on show; `tap` on Undo.
- **Motion:** `enter` (y 8→0 + fade) on `standard`; swipe-down to dismiss (Gesture Handler). Reduce Motion: 200ms fade only. Per DESIGN_LANGUAGE rule 11.5 (no time-boxed UI), an undo toast persists until dismissed or the screen changes; `durationMs` applies only to toasts without an action.
- **Builds on:** our own component (Reanimated + Portal from `@rn-primitives/portal`). Web: shadcn `Sonner`.
- **Android later:** same code (not Compose `Snackbar`). Sit above the Android gesture/navigation bar via safe-area insets.

### 2.15 EmptyState
- **Purpose:** the first-run book, an empty month, no family yet. It should be warm, not an error.
```ts
type EmptyStateProps = {
  illustration?: React.ReactNode;              // designer asset, optional
  title: string; body?: string;
  action?: { label: string; onPress: () => void; variant?: 'primary' | 'quiet' };
};
```
- **States:** static.
- **A11y:** the title is a header; the illustration is decorative (`accessible={false}`).
- **Haptics:** none. **Motion:** the one illustration breathes opacity 0.85↔1 over 8s, only while the screen is focused and the app active (MOTION 5j). Text and action are static. Off under Reduce Motion, Low Power Mode, and Android animator scale 0.
- **Builds on:** Text + Button + `react-native-svg` line drawing. Web: same.
- **Android later:** same code. Low Power check uses `expo-battery` on iOS; on Android rely on animator scale and battery saver if exposed (**Unverified**).

### 2.15a StateScreen and InlineState (loading, empty, error, not found)
Added after the QA journey critique (J05-03, J05-04, J06-13, J10-11, J11-07 and the "_journey" entry found six treatments for one job). Built on `EmptyState`; the rules are data in `state-screen.logic.ts`.
- **Shape:** a picture, a heading, one plain sentence, then the way forward as a full-width 56 pt button at the bottom of the content (thumb zone), with at most quiet 44 pt options beneath it. RULE (PATH-05, `SCREEN-PATHS-20nov.md`; ruling 20 Nov 2026): below AX1 the button is pinned at the bottom; from AX1 up it scrolls with the content, last, and is not pinned. Built: `StateScreenView` lays out with `PinnedActionLayout` (#1478), so the action is pinned below AX1 and scrolls from AX1, with the picture centred and the text start-aligned. Never red, never a spinner, never a count of what is missing.
- **Exception to the pinned rule (CDESO-6, `PinnedActionLayout`):** an action may stay pinned from AX1 up when its label is one word on one line, its bar passes `DONE_BAR_MAX_SHARE` (a quarter of the window), and the content above is long enough that a last-in-scroll action would sit below the fold at AX5. Named uses: the purchase-confirmed screen's Done. Each use is named in `pinned-action.logic.ts`, not decided per screen.
- **Layout (Oct 16, EXPERIENCE_PASS S13, S23, S37, S49):** the block has 20 pt gutters and sits in the middle of the space above the action (`STATE_LAYOUT`); the picture is centred, the title and the sentence start on the reading edge (E4), the title in `title2`, the sentence in `body` `textMuted`. The picture is one of three slots: `art` (a line drawing, shown complete), `glyph` (a Phosphor icon, Light 40 pt in `textMuted`, in a 72 pt `accentSoft` circle: MicrophoneSlash, WarningCircle), or `drawing` (any picture the screen brings: the book cover, the held letter). The block arrives with one 200 ms fade; nothing else moves except a loading drawing's breath (`stateVisual`).
- **`StateScreen`:** the whole screen is the state (a stale link, a missing draft, microphone off). A crash is `PlainScreen`'s, not this one's (see Root below). Content scrolls, so nothing clips at AX5; the actions stay put below AX1 and join the end of the scroll from AX1 (see Shape). A modal passes `header={<ModalHeader />}`: Close lives there, top right, not as a second button. A pushed screen has the native header and its action goes forward ("Back to the book").
- **`InlineState`:** the same words as a calm card for one region of a screen that has other content (Review while words are on their way, a failed transcription). `children` hold a progress line.
- **`loading`:** the drawing breathes (the slowest loop we own, off under Reduce Motion) and the region is announced as busy. It never carries a primary action; a way out (Type instead) is quiet.
- **A primary on its way (BL-494 point 3):** a press that keeps its screen (Cancel deletion) passes `loading` on the primary. The button shows its busy state (`Button` `loading`: busy for VoiceOver, not dimmed, a second press ignored) and the state keeps its heading and sentence. The kind stays what it was; only the region's own work is `kind="loading"`. Quiet options ignore `loading`.
- **Root:** `app/+not-found.tsx` uses `StateScreen` with the window drawing (S49). The root `ErrorBoundary` and launch recovery use `PlainScreen` (`components/resilience/plain-screen.tsx`, S50, S51). It draws the same block without providers, motion or navigation, because those may be what failed. The error text is never shown or logged.
- **Copy:** no new wording. Titles and bodies come from `errors.*`, `reader.*`, `wordsCopy`, `pendingCopy` as before.

### 2.1a ModalHeader and BackButton (one back/close idiom per context)
The rule is data in `lib/navigation.logic.ts`: tab root, no control; **push** (Settings, Letter), the native header's chevron back; **flow step** (onboarding), `BackButton`, drawn like the native one; **modal** (Write, Review, Listening, Read together, invite, sign-in) and **sheet**, the word "Close" in the top right, drawn by `ModalHeader` and the Sheet header. Anything that used to sit top right (Hear it, "saved on this phone", the page counter) moves to the left. Never a Close at the top left, a circled X, or a Close at the bottom of the page. Both are Button `quiet` `sm`: 44 pt minimum, silent (no haptic).

### 2.16 Avatar / Signature
- **Purpose:** who wrote it. A signature line ("From Papa") is a brand element (BRAND.md: "each one signed").
- **Variants:** Avatar `sm` 28 / `md` 40 / `lg` 64; initials fallback on `accentSoft`. Signature `inline` ("From Papa" in `letterDateline`) and `signoff` (at the end of a letter, `letterBody` italic-like style, right-aligned).
```ts
type AvatarProps = { author: Pick<Author, 'displayName' | 'avatarUrl'>; size?: 'sm' | 'md' | 'lg'; decorative?: boolean };
type SignatureProps = { author: Author; variant?: 'inline' | 'signoff'; showAvatar?: boolean };
```
- **States:** image loading (initials shown), image error (initials).
- **A11y:** Avatar is decorative when next to the name; otherwise label = name. Signature reads "From Papa".
- **Haptics / Motion:** none.
- **Builds on:** RNR `avatar.tsx` (`@rn-primitives/avatar`) + expo-image. Web: shadcn `Avatar`.
- **Android later:** same code.

### 2.16a Lamp and QuotePair (calm brand)
- **Lamp:** warm radial light behind a screen (`components/ui/lamp.tsx`). First child of the screen root, outside any ScrollView. `<Lamp scene="tonight" daypart={greetingKey()} />`, `<Lamp scene="welcome" persistKey="firstRun" />`; `<LampView ... />` outside a navigator (the age gate). Scenes: `gate`, `welcome`, `form`, `finish`, `tonight` (tinted by the time of day), `write`, `book`, `family`, `readTogether` (night only, from below); anything else has no lamp (`apps/mobile/test/lamp.test.ts` keeps it off Listen, Review, the letter page, Settings, Plus, sheets and every state screen). `intensity` multiplies the scene (`tokens.motion.lamp.dimTo` for "Not much today"); `still` holds a breathing scene still; `persistKey` keeps one light across screens: `firstRun` (the gate and onboarding, slow rises) and `tabs` (Tonight, the Book, the Family tab: the arriving tab settles from the last one's light over `returnMs`). Only the session's first lit room arrives slowly; `arrive` asks for the slow arrival later (Read together's dusk pool, the second parent's first Book). Without a scene it is #99's warm pool. On paper the pool is large, round and soft, its core above or beside the text block, its dusk a warm mauve; in both schemes a faint film grain dithers it against rings (fainter on night paper); reading colours (`text`, `textMuted`, `accent`, `focus`) keep 4.5:1 anywhere on it, status colours (`success`, `caution`, `recording`, `destructive`) only outside the core (from 70 percent of the height down in a room lit from the top; never on the gate's or Read together's lit paper; in a card they are on its surface). In dark mode every text colour keeps 4.5:1 anywhere (`tokens.atmosphere.onLitPaper`, MOTION 5k).
- **useUnlitRoom():** called while focused by a screen with no lamp that covers a lit one (Listen, Review, Read together, the letter page): every lamp underneath fades over `lamp.leaveMs` and comes back over `returnMs` when it leaves (EXPERIENCE_PASS 5.8 rule 1). Sheets do not call it; under a `Sheet` the room keeps its light and pauses its breath. Colours, peaks, scenes and dayparts from `tokens.atmosphere`, timing from `tokens.motion.lamp`. Decorative: no touches, hidden from VoiceOver and TalkBack. Reduce Motion: still, in its final state; Increase Contrast and Reduce Transparency: not drawn. Motion rules: MOTION 5k.
- **QuotePair:** the opening quotation pair as the brand device (`components/ui/quote-pair.tsx`, `<QuotePair height? />`, registry context `app.brand-device`). Above the heading on welcome and, through `EmptyState device`, on the empty Book. 40 to 64 pt, accent on paper, reversed on dark, one per screen, a single `fadeMs` fade-in and then still. Decorative. The path is the registry file's path, checked by `apps/mobile/test/quote-pair.test.ts`.
- **Android later:** same code (react-native-svg and Reanimated).

### 2.17 ListeningAura
- **Purpose:** shows the app is listening, as a soft breathing glow driven by voice amplitude. Calm, not a VU meter.
```ts
type ListeningAuraProps = {
  state: 'idle' | 'listening' | 'paused' | 'processing';
  level: SharedValue<number>;                  // 0..1, smoothed, fed from expo-audio metering
  size?: number;                               // glow diameter, default 240 (mic disc 120)
  children?: React.ReactNode;                  // centre content: mic glyph or timer
};
```
- **States:** idle (static soft disc), listening (scale 1.0 to 1.18 and opacity 0.18 to 0.40 with level; after 600ms of silence an idle breath ramps in, speech always wins), paused (frozen at 1.0, dimmed), processing (static disc; caption "Preparing..."; no decorative loop, MOTION principle 1).
- **A11y:** decorative (`accessible={false}`). The state is conveyed by the CaptureBar button label and a live caption ("Listening... 0:42"). Reduce Motion: static 2pt ring; opacity steps 0.2/0.3/0.4 with 200ms fades, at most one change per 400ms (MOTION 5b).
- **Haptics:** none from the aura. `press` on record start fires before the audio session activates and on stop after it ends (owned by CaptureBar).
- **Motion:** MOTION 5b exactly: dB → `a` (floor −55, ceiling −10, gamma 0.6), asymmetric smoothing (attack 80ms, release 400ms) in `useFrameCallback` using `dt`. Colour is the `recording` terracotta (which means "listening", DESIGN_LANGUAGE section 2), never an error colour.
- **Builds on:** Reanimated 4 + one pre-rendered 240pt radial PNG behind the 120pt mic disc (no per-frame gradient, no Skia, no `expo-linear-gradient`). Metering from the `expo-audio` recorder (`isMeteringEnabled` → `metering` dBFS, normalised in `lib/audio-level.ts`). Web: CSS radial gradient + Web Audio `AnalyserNode` (later).
- **Android later:** same code. Confirm expo-audio metering rate and dBFS range on Android (MOTION open question 2); if coarse, the idle breath carries it. Target 60fps on a mid-tier Android.

### 2.18 CaptureBar
- **Purpose:** the sticky bottom bar on Home. Speak and Type have **equal weight**; "Not much today" is a quiet escape (BRAND.md: "Not much today in one tap. No streaks").
- **Variants:** `rest` (two equal buttons + quiet link), `recording` (Stop + Pause, timer, `recording` dot), `compact` (when scrolled: two icon buttons).
```ts
type CaptureBarProps = {
  mode: 'rest' | 'recording' | 'compact';
  elapsedSec?: number;
  onSpeak: () => void; onType: () => void; onNotMuchToday: () => void;
  onStop?: () => void; onPause?: () => void;
  notMuchTodayDone?: boolean;                  // shows "Noted for today" instead
};
```
- **Layout:** two `lg` Buttons side by side at `flex-1`, the same variant (`secondary` with leading icons Mic / PenLine), not primary vs secondary. "Not much today" is a `quiet` button below. Hairline `line` top border, `surface` with blur (fallback `surfaceRaised`), safe-area bottom padding. At AX sizes, the two buttons stack vertically.
- **States:** rest, recording, compact, disabled (mic permission denied: Speak shows "Allow microphone" and opens Settings), notMuchTodayDone.
- **A11y:** labels "Speak a note" / "Type a note" / "Not much today"; hint on the last: "Marks today without writing anything." While recording: "Stop recording, 42 seconds", announced every minute, not every second.
- **Haptics:** `press` on Speak/Type start; `soft` on Not much today; `success` on stop + save.
- **Motion:** rest↔recording morphs (layout transition) on `standard`; rest↔compact on scroll on `snappy`. Speak/Type never fade or stagger in (MOTION principle 2, 5a).
- **Builds on:** Button, IconButton, Reanimated layout animations, `platform/blur-surface` (never `expo-blur` directly). Web: not applicable for v1 (the web reader is read-only).
- **Android later:** same code; `blur-surface.android.tsx` is solid `surfaceRaised` + `line` hairline. Bottom padding uses safe-area insets for gesture and 3-button navigation bars.

### 2.19 EditUnderline
- **Purpose:** marks words that on-device cleanup changed (mic or grammar slips), so trust is visible (BRAND.md: "We never rewrite your words"). Tap to see the original or undo.
```ts
type EditUnderlineProps = {
  text: string;                                 // the edited span as shown
  original: string;                             // what was transcribed
  reason: 'mishear' | 'grammar' | 'filler';
  onRevert: () => void;
  onAccept?: () => void;                        // hides the mark
  children?: never;
};
// Used inside Text as nested <Text> spans; tapping expands an inline card under the line (MOTION 5d).
```
- **Visual:** 1pt dotted underline in `textMuted` at 60% opacity, 3pt offset. No colour fill, no icon; it must be readable as plain text.
- **States:** default, pressed (`accentSoft` background on the span), reverted (the mark is gone; the original text is shown), accepted (mark gone).
- **A11y:** the span gets `accessibilityHint="Edited. Double tap to see what you said."` and `accessibilityActions` [`showOriginal`, `revert`]. A screen-level rotor alternative: "Review 3 edits" ListRow at the end of the letter. Inline card content: "You said: '...' / We wrote: '...'" with `Keep` / `Use what I said`.
- **Haptics:** `tap` on open and on Put it back (MOTION 5d; `success` is reserved for save).
- **Motion:** underlines render at final opacity on the first frame. Tap: an inline card expands under the line (height via `LinearTransition` on `standard`, content fades in after 80ms) showing original vs current and **Put it back**. Put it back: original cross-fades in (out 120, in 160ms), paragraph reflows on `standard`, restored span gets an `accentSoft` wash fading over 1.6s; "Put back. Undo" persists. RM: instant height, 200ms fades.
- **Builds on:** nested RN `Text` with `onPress` + an inline expansion card (no Sheet, no Expo UI `Popover`). Web: `<span>` with `text-decoration: underline dotted` + an inline disclosure.
- **Android later:** same code. Check nested-`Text` press targets and the dotted underline (`textDecorationStyle` support on Android is **Unverified**; fall back to an SVG or border underline under the span).

### 2.20 MonthOpener (was MonthChapterHeader; rewritten 9 Nov 2026 to match the code after PR #674)
- **Purpose:** the book is organised by month of age. Each month opens like a chapter of a printed book, as a typographic heading and not a box (EXPERIENCE_PASS S26). Built: `components/book/month-opener.tsx`; the words come from `openerOf` in `components/book/chapters.ts`. Screen: `screens/BOOK_PAGE.md`.
```ts
type Opener = {
  kicker: string | null;     // "This month" on the current month only; caps by style
  heading: string;           // "17 months", "1 month", "The first weeks", "Before You" (title1)
  range: string | null;      // "October 12 to November 11"; null for Before You
  a11yLabel: string;         // "This month, 17 months, October 12 to November 11"
  current: boolean;          // the month the child is in today
  lineSpoken: string;        // "3 letters, from Mama and Papa"; not drawn here, the Months sheet uses it
};
```
- **Type and rhythm:** kicker `letterDateline` caps (current month only), heading `title1`, dates `letterDateline` `textMuted`; `space.1` between lines; `px-5 pb-3 pt-6`. A hairline in `line` (`StyleSheet.hairlineWidth`) sits above every opener but the first, then `space.6`.
- **Variants:** none. The current month differs only by its kicker. Build 1's numeral, its `trim="figures"` and its lit card (a `radius.lg` box with an amber edge and gold radial) were removed in PR #674: with one letter the frame outweighed the letter, and a bare "18" stood alone. The light now belongs to the cover band (`CoverBand`), and the count line lives in the Months sheet (`MonthsSheet`). A month is never boxed, counted or marked as empty.
- **A11y:** one element per opener, `role="header"`, the composed label above (the separator is never spoken); the parts are not reachable on their own. `aria-level={2}` is set for the web; React Native 0.86.3 passes no heading level to iOS, so VoiceOver there sees a header without a level. Dynamic Type: kicker and dates cap at 2.4x, the heading at 1.8x, and every line wraps.
- **Haptics:** none. **Motion:** none; the opener is still (the first Book view settles the cover band only, MOTION 5a).
- **Not built, and not planned for v1.0:** a cover photo (no photos in v1.0, `docs/ops/RELEASE.md` section 6.1), sticky headers (`stickySectionHeadersEnabled={false}` in `(tabs)/book.tsx`), a `full` and `sticky` pair with a scroll cross-fade. The inline bar after scroll shows the month at the top of the list as its own line (`compactMonth`), outside this component.
- **Status:** as built after PR #674. S1-151 has not been run on a phone. **OPEN (CPO):** `docs/prd/v2/features/F09-book.md` line 55 says "The current month's open card stays", and the build removed the lit month card; calling sticky headers and a cover photo "not planned for v1.0" is a scope statement that is the CPO's to make.
- **Android later:** same code.

### 2.21 AudioPlayer
- **Purpose:** play the original recording of a note or letter.
- **Variants:** `inline` (inside a letter: play button, scrub bar, time), `mini` (persistent bar while navigating; deferred unless needed).
```ts
type AudioPlayerProps = {
  source: { uri: string };
  durationSec: number;
  speeds?: (0.75 | 1 | 1.25 | 1.5)[];          // default [1, 1.25, 1.5, 0.75]
  author?: Author;                              // "Papa's voice"
  onProgress?: (sec: number) => void;
};
```
- **States:** idle, loading, playing, paused, scrubbing, ended, error ("Recording is on another phone": offline or local-only).
- **A11y:** Play/Pause IconButton `lg` labelled "Play Papa's voice, 1 minute 12". The scrub bar uses `role="adjustable"` with `accessibilityValue={{ min, max, now, text: '0:32 of 1:12' }}` and increment/decrement actions of 5s. The speed button reads "Playback speed 1 times", and a tap cycles the speed. Supports system audio interruption and Now Playing (deferred).
- **Haptics:** `tap` on speed change only; none during playback or scrubbing (MOTION section 6).
- **Motion:** progress fill linear; play/pause icon swap on `snappy`.
- **Builds on:** `expo-audio` `useAudioPlayer`, Gesture Handler pan for scrubbing, IconButton. Web: `<audio>` + shadcn `Slider`.
- **Android later:** same code. Test audio focus and interruptions (calls, other apps) and that `adjustable` increments work with TalkBack volume-key/swipe gestures.

### 2.22 ReadTogetherPlayer
- **Purpose:** "Read together": plays the author's voice while the words highlight, for reading with the child (BRAND.md).
```ts
type WordTiming = { start: number; end: number; charStart: number; charEnd: number };
type ReadTogetherPlayerProps = {
  text: string;
  timings: WordTiming[];                        // from transcription
  audio: { uri: string; durationSec: number };
  author: Author;
  fontScale?: 'normal' | 'large' | 'xlarge';    // child-reading sizes, on top of Dynamic Type
  onWordPress?: (index: number) => void;        // tap a word → seek
};
```
- **Visual:** `letterBody` at a larger size. The current word gets an `accentSoft` rounded background (radius 4; not a colour change of the text). Read words stay at full contrast; nothing is dimmed out of legibility. Auto-scroll holds the current line at 40% height (MOTION 5g).
- **States:** ready, playing, paused, seeking, finished (Signature signoff fades in), no-timings fallback (plain AudioPlayer + text).
- **A11y:** with VoiceOver on, highlighting continues but auto-scroll pauses while the user explores. Play control as AudioPlayer. Each word is not a separate element (too noisy); instead, "seek to sentence" is offered through `accessibilityActions`.
- **Haptics:** none (MOTION section 6: playback and highlight have none).
- **Motion:** MOTION 5g: UI-thread clock `pos = posMs + (now − at) × rate`; binary-search word index; highlight leads by 50ms; words under 120ms merge. One wash moves x/width on `snappy` along a line; on line change it fades out 80ms and in on the new line (no diagonal slide). Follow: `scrollTo` over 450ms beyond ±1 line; a drag suspends follow, "Follow along" pill resumes, auto-resume after 4s. RM: wash jumps; scroll pages.
- **Builds on:** `expo-audio` player status → shared clock; words as inline `Text` items measured by `onLayout` into a shared rect array; Reanimated. Web: same algorithm, `<audio>` `timeupdate` + `requestAnimationFrame`.
- **Android later:** same code. Verify `onLayout` word rects for wrapped Latin + Devanagari runs on Android (text layout differs from iOS), and status-update rate for the clock.

### 2.23 PhotoFrame
- **Purpose:** photos within letters and cards. It should feel like a printed photo in a book, not a gallery tile.
- **Variants:** `card` (top of LetterCard, 4:3), `inline` (inside a letter, natural aspect clamped 3:4 to 16:9), `cover` (MonthChapterHeader), `polaroid` (white mat + caption, for the book/PDF look). Multi-photo uses paging with dots.
```ts
type PhotoFrameProps = {
  photos: { uri: string; blurhash?: string; alt?: string; width?: number; height?: number }[];
  variant?: 'card' | 'inline' | 'cover' | 'polaroid';
  aspect?: number;                              // locked for 'card'
  caption?: string;
  onPress?: (index: number) => void;            // opens full-screen viewer (deferred)
};
```
- **States:** loading (blurhash placeholder, no layout shift), loaded (fade on `standard`), error (`surfaceRaised` with an image-off icon + "Photo unavailable"), multi-page.
- **A11y:** `role="image"`, label = `alt` or "Photo from {date}". The pager announces "Photo 2 of 3". Swipe is also available through `adjustable`. Paging does not trigger the card's `onPress`.
- **Haptics:** `tap` on page change.
- **Motion:** image fade-in; pager dots on `snappy`.
- **Builds on:** `expo-image` (already installed; `placeholder` blurhash, `contentFit`), horizontal paging ScrollView or FlashList horizontal. Web: `next/image` + CSS scroll-snap.
- **Android later:** same code. Check that horizontal paging inside a vertical FlashList does not steal the card tap or vertical scroll on Android.
- **Frame and sizes (21 Nov 2026, conformance F-12, F-19):** the frame is `stroke.control` (1 pt) in the colour token `mediaFrame` (ruling 27: dark `#716A62`, 3.15:1 or better on bg, surface and surfaceRaised; light keeps `line`; Increase Contrast uses the `line` override), never a raw width or `line`. Maximum boxes are `tokens.picture`: Ready thumbnail `thumbMaxPt` 160, `thumbAxMaxPt` 88 from AX3, lens list copy `lensThumbPt` 72 (long side), letter page `letterColumnRatio` 0.75 and `letterWindowRatio` 0.4, `letterAxMaxPt` 88 from AX3. The last three are PROPOSED [U] for design to confirm: no design file sets them; mobile drew 120 for the large-text cap, and 88 is the existing step. The picture is fitted, never cropped (R42).
- **Radius (F-26, recommendation, no token change):** `radius.sm` for the 72 pt lens thumbnail (B-S04 draws it; `DESIGN_LANGUAGE` 4 says `sm` is for thumbnails and a 14 pt corner on a 72 pt box reads as a pill), `radius.md` for the letter page picture and Ready. Spec 01 says `md` for all, so it needs one line changed (design to confirm); mobile then adds a `radius` prop to `PhotoFrame`. Until then the code draws `md` everywhere.

### 2.23a ErrorLine (built 21 Nov 2026, `components/ui/error-line.tsx`)
- **Purpose:** one calm line for a failure the person can act on while the page keeps working: the error kind of `Notice` (DESIGN-SYSTEM-DELTA 2.3). Extracted from the sign-in `ErrorLine` with the same look and behaviour and none of its imports, so photo screens can use it.
- **Look:** a 20 pt `WarningCircle` in `caution` and the words in `subhead` on the `secondary` chip, `rounded-2xl`, 16 x 12 padding. Words never truncate. Red is never used.
- **A11y:** one element, the words are the label, glyph not read; a polite live region (Android) and `announce()` (iOS), so it is read once on each platform; never assertive. Rules and tests in `error-line.logic.ts`.
- **Motion:** opacity fade over `motion.swapMs`, the same fade under Reduce Motion.

---

### 2.24 BookCover (built Oct 16, EXPERIENCE_PASS 5.4)
- **Purpose:** the journey's one object: the book the person names in first run (S05), signs (S06) and opens (S08), and finds waiting on the empty Book (S24), Add a child (S47) and the Export thumbnail (S43). It shows only the person's own words.
- **Look:** a 3:4 paper card, `surfaceRaised`, `radius.md`, elevation 1 in light; dark mode and Increase Contrast draw a 1 pt `line` edge instead (solid under Reduce Transparency). At its head the registry's small-cut symbol (`logo.symbol.small.ink`, `.reversed`; 12 to 23 pt) as a book mark, as on the printed cover and spine. The name in Literata Medium, centred, at most three lines; "From Mama" in Literata Italic on the foot line. Open: the flyleaf, with the name small at the top, one hairline across the middle where the first letter will go, and "From Mama" at the foot.
- **Sizes:** `sm` 88 x 116 (first run, Add a child, and beside a name on the Family card, the sign-in sheet and Account), `thumb` 96 x 128 (the Export screen), `md` 132 x 176 (the book opens, the invite and join sheets), `lg` 160 x 214 (the empty Book).
- **Setting a name** (`book-cover.logic.ts`, tested in `apps/mobile/test/book-cover.test.ts` against the bundled font files): measured with Literata's own advance widths. The name sets like a book title: at its size (17 pt on `sm`) unless a word would break, then smaller, down to the 13 pt floor; it wraps at spaces; if it still does not fit, the last line runs to the edge and its last 40 percent fades into the paper. Never an ellipsis glyph, never a changed or reordered letter, and never a word broken in two: a word still wider than the cover at the floor ends the name in a fade on one line (#374; "Christophe" faded, never "Christophe" over a stranded "r"). A cut, where there is one, never splits a letter from its accent or a Devanagari matra. Where the cover sits (`cover-place.logic.ts`, one rule for first run's name and signature steps and Add a child): beside the heading, under it at accessibility text sizes, and hidden while the keyboard leaves under 480 pt of free height. The foot line fits itself between 14 pt (on `sm`) and the floor, then fades. Empty name: a blank cover.
- **Twins:** `behindName` fans a second cover 10 pt behind, turned 3 degrees.
- **Motion:** a new name cross-fades (`fadeMs`; first run debounces typing itself). A new signature cross-fades on the front's foot line on `snappy` (S06: a chip fills the field and the foot line together; a typed one arrives after first run's pause), and a removed one fades out. Opening: the front holds `motion.cover.holdMs` (300 ms), then cross-fades to the flyleaf with a `cover.dx` (8 pt) shift on `standard`, no 3D flip; `openOnMount` plays it on arrival. `animate={false}` jumps to the end (a tap that skips). Reduce Motion: no cross-fade, the open state at once.
- **A11y:** decorative (hidden) unless given `accessibilityLabel`, then one image. Its type does not grow with Dynamic Type: it is artwork with a measured layout, like the app icon, and the same name is always real, scalable text on the screen around it.
- **Android later:** same code.

### 2.25 Notice (PROPOSED, 20 Nov 2026)
An inline message for a condition the person can act on while the page stays usable (a sign-in code that ran out, notifications off, one choice that did not save). Kinds: info, caution, error, offline. Never red; the glyph carries the kind and the words stay in `text`; one polite live region; no auto-dismiss for error or offline; no count prop. Full spec and states table: `docs/design/DESIGN-SYSTEM-DELTA-20nov.md` section 2.3. Not built.

### 2.26 PermissionPrimer (PROPOSED, 20 Nov 2026)
One short note of ours before Apple's own permission alert, extracted from the microphone primer in `app/listen.tsx` when the Face ID line is built. No Allow or Don't allow buttons of ours; Continue is the only path to the iOS alert; shown once while the system has not asked. Spec and states: `docs/design/DESIGN-SYSTEM-DELTA-20nov.md` section 2.2. Not built.

### 2.27 to 2.34 Moments components (PROPOSED, 21 Nov 2026; none built)
Full specs, shared rules, token gaps and the conflicts between source texts: `docs/design/moments-tab/components/README.md`. Sources: `docs/design/moments-design-closure.md` (DC-1 to DC-8, G-01 to G-10) and `docs/product/prd/28-moments-tab.md`. Words are `packages/content` keys only; key names in the specs are placeholders for `content`. Each spec lists states, tokens, Dynamic Type through AX5, VoiceOver order and labels, Reduce Motion, targets and a test list. Nothing has been seen on a phone.

| # | Component | One line | Spec |
|---|---|---|---|
| 2.27 | `UndoRow` | One row pinned above the tab bar after a set-aside; never times out; a second set-aside replaces it; stacks from AX1; reuses `Toast` rules, and if `Toast` can take a tab-scoped host the component is dropped | `01-undo-row.md` |
| 2.28 | `MonthList` | The "Earlier" row after Recent's newest 14 days, then a plain screen of month and year rows, newest first, no counts; 56 pt rows at AX | `02-month-list.md` |
| 2.29 | `EnlargeViewer` | One picture at full width with a 44 pt Close (own row from AX1); no swipe, pinch, pan or play; enlarging never selects; focus returns to the tile | `03-enlarge-close.md` |
| 2.30 | `PrivacyCover` reuse | The existing cover (move to `components/ui/`) plus `MomentsCoverGate` and a Moments-owned focused-route signal; mounts on the tab and every Moments sheet when App lock is off; one cover only when the lock is on; also the paper cover over Apple's picker | `04-privacy-cover-moments.md` |
| 2.31 | `PermissionAsk` | Ask card (equal yes and Not now, outline, stack from AX1, inline, no menu) and primer sheet (one sentence, link, one disclosure, equal buttons at the end of the scroll) | `05-ask-card.md` |
| 2.32 | `MomentCard`, `DayCollage` | Lead tile, reason line, date heading, place or occasion, parent's label, letter row, Continue and Not now (equal), a visible menu with "Not this one", "Hide this place", "Name this day", each with Undo; four VoiceOver stops; no-picture variant | `06-day-card.md` |
| 2.33 | `PICKER_BARS` and `PickHostSheet` frame | Constant with `none` (Layout C, buildable today, ships first), `bottom-hidden` (B, after DM-02 and DM-11), `both-hidden` (A, only on an explicit DM-02 pass); one route, two bodies, one tray and Start | `07-picker-bars.md` |
| 2.34 | `DoorRow` | The quiet "Choose pictures" text row, one component for the tab, day sheet and capture Add; placement by access state (DC-1); distinct from the Limited-library manager row | `08-door-row.md` |

Token gaps these specs surface (not changed here): `motion.carry` { ms: 320 } approved and not landed; no 48 pt action target; `layout.listRowMin` 52 against the specs' 56; the `sheetTitle` type role.

## 3. Build order (smallest set that ships the capture loop)

1. Text, Button, IconButton, Card (foundation; edit RNR copies to spec).
2. CaptureBar, ListeningAura, TextArea, Toast (the capture loop).
3. LetterCard, Signature/Avatar, PhotoFrame, MonthChapterHeader, EmptyState (the book).
4. AudioPlayer, EditUnderline, ReadTogetherPlayer (trust + Read together).
5. ListRow, Toggle, SegmentedControl, Chip, TextField, Sheet, Dialog (settings, family, filters).

Every component ships with a story screen in `src/app/(dev)/components.tsx` (dev builds only) showing all variants in light, dark and AX5 text size. When Android starts, the same screen is the Android QA checklist: every `platform/` wrapper, TalkBack, maximum font size, animator scale 0.

## 4. Platform wrapper index

| Our name | iOS (now) | Android (later) |
|---|---|---|
| `platform/toggle` | Expo UI SwiftUI `Toggle` | Expo UI Compose `Switch` |
| `platform/segmented-control` | Expo UI SwiftUI `Picker` (segmented) | Expo UI Compose `SingleChoiceSegmentedButtonRow` |
| `platform/action-menu` | Expo UI SwiftUI `ContextMenu` | Sheet with ListRows |
| `platform/sheet-options` + `SheetBody` | `formSheet` with grabber, any detents | `formSheet`, max 3 detents, title in body |
| `platform/blur-surface` | `expo-blur` | solid `surfaceRaised` |
| `lib/haptics` | `expo-haptics` iOS calls | `performAndroidHapticsAsync` |

Not wrapped (one API, both platforms): `confirm()` (RN `Alert.alert`), Phosphor `Icon`, native tabs (`src` PNG icons), all Reanimated motion. No SF Symbols in v1.
