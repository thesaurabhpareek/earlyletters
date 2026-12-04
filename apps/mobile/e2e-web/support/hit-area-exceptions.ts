/**
 * BL-400: the controls on J01 to J20 that are under 44 by 44 pt today, by step id, role and accessible name. Each one
 * names BL-400 and the app line that renders it. This list may only shrink: an entry fails the run once its control
 * reaches 44 pt (remove the entry then), and an entry whose control is gone from its step fails too. Never add an entry
 * to make a run green; grow the control in the app instead. test/hit-area.test.ts checks every entry. An entry is
 * checked only on its own step: if a flow renumbers its steps, move the entry to the new id.
 */
import type { HitAreaException } from './hit-area';

/** The steps the rule covers: J01 to J20 (BL-400, Done when). */
export const inHitAreaScope = (stepId: string): boolean => /^J(0[1-9]|1\d|20)-/.test(stepId);

const at = (source: string, role: HitAreaException['role'], name: string, steps: string[]): HitAreaException[] =>
  steps.map((step) => ({ step, role, name, row: 'BL-400', source }));

/** Measured on the J01 to J20 run of 4 Dec 2026 (sizes in pt). The PR for BL-400 carries the same table. */
export const HIT_AREA_EXCEPTIONS: readonly HitAreaException[] = [
  // Chip (src/components/ui/choice-group.tsx:191, min-h-9 = 36 pt) reaches 44 only through hitSlop={4}, which the web build does not apply.
  ...at('src/app/onboarding.tsx:542', 'button', 'Born today', ['J01-06', 'J01-07', 'J01-08', 'J01-09', 'J01-12']), // 112 by 36
  ...at('src/components/child/add-child-form.tsx:135', 'button', 'Born today', ['J03-09']), // 112 by 36
  // The signs-as chips: the same Chip, 36 pt tall.
  ...at('src/app/onboarding.tsx:593', 'button', 'Amma', ['J01-13', 'J01-14', 'J03-02']), // 81 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Appa', ['J01-13', 'J01-14', 'J03-02']), // 71 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Baba', ['J01-13', 'J01-14', 'J03-02']), // 69 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Daddy', ['J01-13', 'J01-14', 'J03-02']), // 79 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Ma', ['J01-13', 'J01-14', 'J03-02']), // 56 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Mama', ['J01-13', 'J01-14', 'J03-02']), // 79 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Mommy', ['J01-13', 'J01-14', 'J03-02']), // 92 by 36
  ...at('src/app/onboarding.tsx:593', 'button', 'Papa', ['J01-13', 'J01-14', 'J03-02']), // 70 by 36
  // IconButton size sm draws 32 pt (src/components/ui/button.tsx:205) and reaches 44 only through hitSlop={6}.
  ...at('src/app/onboarding.tsx:518', 'button', 'Remove Name 2', ['J01-12']), // 32 by 32
  ...at('src/app/onboarding.tsx:518', 'button', 'Remove Nila', ['J03-01']), // 32 by 32
  // The outer back on a Settings stack's first screen: the navigation library's HeaderBackButton, 30 by 30 on the web.
  ...at('src/app/settings/_layout.tsx:71', 'button', 'Home, back', ['J03-31', 'J03-32', 'J03-33', 'J03-34', 'J16-01', 'J16-20', 'J16-30', 'J16-35', 'J18-01']), // 30 by 30
  ...at('src/app/settings/_layout.tsx:71', 'button', 'Me, back', ['J03-07', 'J03-08', 'J03-09', 'J03-20', 'J03-21', 'J03-22', 'J03-23', 'J03-24', 'J03-25', 'J03-26', 'J03-27', 'J03-30', 'J10-12', 'J10-13', 'J10-15', 'J15-03', 'J17-02', 'J18-08']), // 30 by 30
  // The Settings stack's own native back (screenOptions, no headerLeft): the library's back link, 30 by 30 on the web.
  ...at('src/app/settings/_layout.tsx:28', 'link', 'If you are struggling, back', ['J16-06']), // 30 by 30
  ...at('src/app/settings/_layout.tsx:28', 'link', 'Legal, back', ['J16-07']), // 30 by 30
  ...at('src/app/settings/_layout.tsx:28', 'link', 'Settings, back', ['J03-40', 'J03-41', 'J12-01', 'J12-02', 'J13-01', 'J13-02', 'J13-03', 'J14-01', 'J14-02', 'J15-01', 'J15-02', 'J16-02', 'J16-03', 'J16-04', 'J16-05', 'J16-31', 'J16-32', 'J16-33', 'J16-34', 'J18-09']), // 30 by 30
];
