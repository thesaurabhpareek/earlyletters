# Accessibility statement and its Settings row (BL-404 remainder, LEGAL-REQ-052): PROPOSED words

Status: PROPOSED, 4 Dec 2026 (UTC). Every customer word below needs the CLO's read before 1.0.0, and the statement itself is counsel's (CR-070, `early-letters-design` skill: "Counsel for any accessibility statement or public accessibility claim"). Nothing here is in `packages/content` yet, no screen shows it, and this file edits nothing under `docs/legal/`.

## 1. What exists today (checked on `develop`, 4 Dec 2026)

| Looked for | Where | Found |
|---|---|---|
| An accessibility statement | `docs/legal/` (all files, `drafts/`, `proposed/`, `beta/`) | None. `ENGINEERING_REQUIREMENTS.md` LEGAL-REQ-052 defines it; `compliance-register.md` K8 lists the row; no text exists. |
| Statement words in content | `packages/content/src`, `docs/content/` | None. The only accessibility strings are labels and hints for controls. |
| A page to link to | `apps/web/src/app/(legal)/` | `/privacy`, `/terms`, `/support` and `/legal/[doc]/0.9.0`. No `/legal/accessibility`. F20 recorded `/accessibility` as a 404 on 13 Oct. |
| The row | `apps/mobile/src/app/settings/legal.tsx` | Terms, Privacy Policy, Licenses. No Accessibility row. |

So new words are needed, and so is a page for the row to open.

## 2. Why the row is not in the app yet

`settings/privacy.tsx` keeps a rule: Settings shows only documents the website serves (P6b critics' M1, the comment above its Documents section). A row that opens a 404 breaks that rule and LEGAL-REQ-052's own test ("When a user opens `/legal/accessibility`, Then the statement and a working contact route appear"). The row lands in the same PR that adds the page, or after it, never before.

F20 (`docs/prd/v2/features/F20-help-safety.md:65`) plans the statement page for v1.0.1 unless counsel asks for it at launch. That timing is the CLO's to confirm.

## 3. The row (PROPOSED)

Place: Settings > Legal, after Privacy Policy and before Licenses (`compliance-register.md` K8 puts it under Legal; LEGAL-REQ-052 asks that Help reaches it, and Help and Legal share one section on Settings home).

| Key (PROPOSED) | Words (PROPOSED) | Note |
|---|---|---|
| `settingsHome.accessibilityLabel` | Accessibility | Opens the website page in the in-app browser, as Terms and Privacy do. Role link. |
| `brand.web.accessibility` | `/legal/accessibility` on the site's own domain | The path LEGAL-REQ-052 names. |

## 4. The statement (PROPOSED, for the CLO and counsel)

Square brackets mark a fact nobody has checked yet, or a promise nobody has decided. Each one has to be filled from evidence or a decision, or the sentence comes out, before the page is published. The only unbracketed claims are the WCAG 2.2 AA goal (LEGAL-REQ-051 sets it as a requirement, so the page says goal, not result) and the contact route (built).

> **Accessibility**
>
> We want everyone in a family to be able to keep letters with {brand.name}, including people who use a screen reader or large text [or a switch: only once a device pass with Switch Control shows it works].
>
> **What we aim for.** Our goal for the app, this website and our emails is the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. [On iPhone the app works with VoiceOver, Voice Control and text sizes up to the largest accessibility size, and follows Reduce Motion: each feature named only once a device pass shows it.] [We test against that goal: only once the checks under How we check run.]
>
> **What we know is not there yet.**
> [Known gap 1: the app works in portrait only. Kept or removed by the RT-A11Y-17 decision.]
> [Known gaps from the first device pass with VoiceOver, one line each.]
>
> **How we check.** [Automated checks run on every change to the app and the website. A person goes through the app with VoiceOver before each release. An outside audit once a year, from the first audit's date.]
>
> **Tell us.** If something is hard to use, write to us from Settings > Help in the app, or from the support page on this website. [A person reads every message, and we reply: a promise the CLO keeps or removes.]
>
> Last reviewed: [date].

## 5. Where each claim comes from

| Claim | Source | State |
|---|---|---|
| WCAG 2.2 AA for app, website, legal pages, paywall and emails | LEGAL-REQ-051 (P0); CR-070 | Target in requirements. Not yet shown on a device: `docs/design/A11Y-AND-TYPE-AUDIT-20nov.md` says "No screen was seen on a phone and VoiceOver was not run." |
| VoiceOver, Dynamic Type to AX5, Reduce Motion | LEGAL-REQ-051; NS-33 accessibility floor; TDD 09 | Built to as design rules; device pass pending. |
| Switch users | No source | Bracketed. Needs a device pass with Switch Control before the statement names it. |
| Voice Control | A11Y audit section 1 ("A control's accessible name is its visible label (WCAG 2.5.3, Voice Control)") | Design rule. Needs a device check before the statement names it. |
| Portrait only | `docs/qa/RELEASE_TEST_PLAN.md` RT-A11Y-17 | Open founder and counsel decision: list it as a known gap, or support landscape. |
| Automated checks, a VoiceOver script each release, a yearly outside audit | LEGAL-REQ-051 | Required, not all running. The bracketed sentence stays out until each one runs. |
| Contact route | Settings > Help writes to the support mailbox (`settings/index.tsx`, LEGAL-REQ-014); the site serves `/support` | Built. |
| "A person reads every message, and we reply" | Solo founder reads support mail | A promise. The CLO decides whether it stays. |

## 6. Open items for the CLO's read

1. Publish at 1.0.0 or at 1.0.1, as F20 plans.
2. RT-A11Y-17: whether portrait-only is listed as a known gap.
3. Whether naming Voice Control and switch users is a promise we can keep before a device pass.
4. Whether "A person reads every message, and we reply" stays.

## 7. When the words are approved

One PR adds the page at `/legal/accessibility`, the content keys, `brand.web.accessibility`, and the Legal row with a test that the row opens that URL. The website deploy and anything published stay the founder's.
