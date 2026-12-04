# Proposed: AX5 screens and accessibility-tree evidence job (BL-409)

Apply it from the repo root. It writes `.github/workflows/`, which agent sessions cannot push (see Status below), so whoever applies it uses an account that can; the commit that applies it cites BL-2133:

```
git apply --check docs/ops/proposed/workflows/a11y-evidence.patch && git apply docs/ops/proposed/workflows/a11y-evidence.patch
```

`scripts/ci/proposed-patch-applies.test.mjs` (in `npm test`, BL-2133) fails the day this patch stops applying to develop, so the command above works on any green develop.

Status: proposal. `.github/workflows/` cannot be edited by agents; the founder applies the patch. Nothing here has been run in GitHub Actions.
Security lens: this proposal targets `.github/workflows/` (it adds one workflow file), although the PR itself touches only `docs/ops` and `apps/mobile`.

## What it adds

`docs/ops/proposed/workflows/a11y-evidence.patch` creates `.github/workflows/a11y-evidence.yml`: one job, `ax5` (its name reads "Unnamed-control check and emulation screenshots; not AX5 conformance"), path filtered, not a required check (a required check that never reports blocks merges that do not touch the app), the same pinned actions as the e2e-web proposal (`docs/ops/proposed/workflows/e2e-web.patch`). It is a separate file from `.github/workflows/web-e2e.yml`, which on develop runs the site checks for `apps/web` and is not related. It runs only `apps/mobile/e2e-web/j25-ax5-evidence.flow.ts` with `JOURNEY_SHOTS=1` and `A11Y_STRICT=1`, then uploads the three AX5 screenshots (Review, a letter, Settings; the Plus gate is device evidence only since CR-240, DEVICE_TEST_PLAN V-06), their step JSON and the traces.

## What a green run means

A green job means: no control in the three recorded steps lacks an accessible name, and three emulated screenshots exist. It does not mean AX5 conformance: a browser accessibility tree is not VoiceOver (no rotor, focus order, traits or grouping) and web scaling is not iOS Dynamic Type. The workflow name and the job name carry the sentence "unnamed-control check and emulation screenshots; not AX5 conformance". The patch adds no summary step (that would change its hunk size); when one is added, it starts with the same sentence.

## What the job does not prove

A green `ax5` job is a floor, not accessibility evidence for the store or for counsel (LEGAL-REQ-051):

- A browser accessibility tree is not VoiceOver. It has no rotor, no focus order as iOS reads it, no traits and no grouping, so the device run stays BL-279 (BL-1619, BL-1626).
- Web text scaling at 3.571 is not iOS Dynamic Type. Clipping and truncation on a phone at AX5 are not seen here.
- It checks that a name exists, not that it is right: state and value, label-in-name, duplicate labels, decorative icons, clipped letter text and 44 pt targets are not checked. The same gaps hold for rules C1 and C2 in `apps/mobile/test/a11y-controls.test.ts`; the next section lists them (BL-1624).
- It covers three screens (Review, a letter, Settings), not the app. The Plus gate at AX5 is not here: the seam build is an alpha build with no gate, so it is device evidence only (CR-240, DEVICE_TEST_PLAN V-06).
- It is not required, so a red run does not block a merge; someone has to read it.

## Rules C1 and C2 are a floor (BL-1624)

C1 and C2 in `apps/mobile/test/a11y-controls.test.ts` check that a control has a name. They read source text with a regex and say nothing about whether the name is right or what VoiceOver reads. Gaps named by Review A and Review B on PR #1539, one per line, with the backlog row that owns each where one does:

- Any `<Text>` or `<AppText>` in the body counts as the name, even an icon glyph, an empty Text or a word that does not say what the control does. No row.
- `{...` anywhere in the opening tag counts as a prop spread, so `style={[{...a}]}` passes. No row.
- The body ends at the first closing tag of the same name. A control that holds another control is named by the inner control's text, and its own text after the inner close is missed (a false pass when the outer control is icon-only, a false fail when its text comes after the inner control). The inner control is judged on its own body. No row.
- Call sites of wrapper components (`IconButton`, `Chip`, `BackButton`, `PhotoStartButton`) are not scanned; their names rely on each wrapper's own `label` prop. No row.
- `NAMED` matches `accessibilityLabel` and `aria-label` as substrings, so a control named only by `accessibilityLabelledBy` or `aria-labelledby` passes (a false pass: React Native supports `accessibilityLabelledBy` on Android only, so VoiceOver gets no name). An empty or undefined label also passes (`accessibilityLabel=""`, `accessibilityLabel={undefined}`, and `label={undefined}` on an icon Button for C2). No row.
- Value and state (a switch on or off, checked, expanded, busy, disabled) are not checked. No row.
- Label in name (WCAG 2.5.3): a label that does not contain the visible words is not caught. BL-984 (Voice Control names match visible labels).
- Duplicate labels: a label that repeats the visible text beside it, so it is read twice, is not caught. No row.
- Decorative icons left visible to VoiceOver are not caught. No row.
- Clipped letter text: C1 and C2 do not look at text size. The source scan in `apps/mobile/test/a11y-ax5.test.ts` covers four routes (D-027); BL-268 still owes a syntax-aware `numberOfLines` rule on letter text. A rendered no-clip check on the J25 letter step has no row.
- 44 pt targets: not checked here. BL-400.
- What VoiceOver says on a phone (rotor, focus order, traits, grouping): BL-279, with BL-1619 and BL-1626.

## Where 3.571 comes from

The emulated font scale 3.571 is React Native's iOS AX5 multiplier, `FONT_SCALE.ax5` in `apps/mobile/src/lib/a11y.logic.ts`. The "about 3.1" in `docs/tdd/09-accessibility-design-system.md` is a type-size ratio (53/17 pt for H1), a different quantity. The two are not meant to match.

## What already runs in `npm test` (no workflow change)

- `apps/mobile/test/a11y-controls.test.ts`: fails on an unnamed icon-only control in `apps/mobile/src` (a Pressable or Touchable with no label, text or spread; a Button with an icon and no label or accessibilityLabel). This is the "CI fails on an unlabeled icon-only control" part of BL-409, in the existing unit job.
- `apps/mobile/test/a11y-tree.test.ts`: the pure parser (`e2e-web/support/a11y-tree.ts`) that turns the browser's accessibility tree into role, name and order.

Every step JSON written by `e2e-web/support/journey.ts` now carries `a11y.tree` (role, name, order) and `a11y.unnamed`. With `A11Y_STRICT=1` (only this job sets it) an unnamed control fails the step; without it, the journey runs are unchanged.

## Cost

One `npm ci`, a Chromium install and three short flows. `apps/mobile/e2e-web/support/global-setup.ts` loops over all five builds (plain, seed, server-on, seam, store) and exports each one that is missing, whatever flow is filtered, so a cold run does five Expo web exports, not one. Time: unmeasured; no run has happened. Timeout 15 minutes. That is above the 10 minute CI budget, so the job stays parallel and non-required and adds no time to the required path; if the first run is slower than the budget allows, split it rather than raise the timeout.

## How to verify

1. Apply it with the command at the top of this file.
2. Run it by hand (workflow_dispatch). Expect three J25 steps and `ax5-evidence` with `J25-01.png` to `J25-03.png` and three JSON files.
3. Open one JSON: `a11y.tree` lists roles and names in page order; `a11y.unnamed` is `[]`.
4. Mutant: remove an `aria-label`/`accessibilityLabel` from a control on one of the three screens; the job fails naming the step.

## Rollback

Delete `.github/workflows/a11y-evidence.yml`. Nothing else depends on it; the flow file and the tests keep working without it.

## Not covered

The VoiceOver script run and its evidence file in `docs/qa/evidence` stay a device task (BL-279). The web run is emulation, not device evidence. The J25 flow and the strict mode have not been run (no dependencies in the authoring sandbox); the first manual run may need selector fixes.
