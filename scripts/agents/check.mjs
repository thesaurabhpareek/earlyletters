#!/usr/bin/env node
// Checks that the agent team is consistent: every roster agent has a charter
// and a memory file, charters match the roster, every backlog owner role maps
// to an agent, charters cite decisions instead of restating them, harness docs
// cite only scripts that exist (charter-lint.mjs), and every backlog Status
// starts with a listed value (BL-2277). Runs in CI
// (.github/workflows/agents-check.yml).
//
//   node scripts/agents/check.mjs
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkRank } from "./rank-check.mjs";
import { ROOT, loadRoster, ownerMap, externalOwners, parseBacklog, readText, STATUS_VALUES, eligibility } from "./lib.mjs";
import { lintCharters, missingScriptCitations } from "./charter-lint.mjs";

const CLAUDE_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-4-5-20251001"]);
const OPENCODE_MODEL = /^openrouter\/[a-z0-9~-]+\/[a-z0-9.:-]+$/;
const KINDS = new Set(["worker", "reviewer", "planner", "digest", "steward"]);

// Backlog rows on develop whose Status starts with a word outside STATUS_VALUES (lib.mjs), when
// BL-2277 made that an error. Each maps to the status the row should become. Only the backlog
// owner edits those rows, so they warn here instead of failing. Delete an entry once the backlog
// owner fixes its row: check() then warns "baseline entry no longer needed" until you do. Never
// add an id: a new row with an unlisted status is fixed in its own PR.
export const STATUS_BASELINE = new Map([
  ["BL-348", '"partly done" (app part done in #165; the website, PR #144, is left), or "done" once PR #144 is merged'],
  ["BL-2177", '"blocked (BL-2216)"'],
]);

/**
 * Every backlog Status must start with a listed value (BL-2277). The dispatcher, brief and rank
 * check compare single words such as "ready" and "blocked"; an unlisted word ("decided", "next",
 * "in review") matches none of them, so the dispatcher silently skips the row as not ready.
 * The dispatcher reads `task.status`, the text up to the first space or "(" (lib.mjs), so a listed
 * value with punctuation glued to it ("ready, once X", "done;", "blocked:", "done/x", a zero-width
 * space) reads as "ready," or "done;" and matches nothing either: that fails too, and the message
 * says what to write (hint). For "partly done" the dispatcher reads "partly", its first word, which
 * is right. A "blocked" with no parenthesis naming the rows it waits on has no blockers, so the
 * dispatcher runs it at once: that fails too. Every field copied from the backlog into a message
 * goes through echo(): printable ASCII, at most ECHO_MAX characters; a whole message, error or
 * baselined warning, is at most MESSAGE_MAX (clip). A Status with an invisible character, or one the
 * dispatcher can run that is not the listed value as written, fails baselined or not (BL-2367), as
 * do a line a reader takes for a Status or Mode line that the parser ignores, and a character outside
 * plain ASCII on the Status line, or any line of the row that is not plain text, for a row the
 * dispatcher runs or counts done (BL-2371).
 */
export function checkStatuses(tasks, baseline = STATUS_BASELINE) {
  const errors = [];
  const warnings = [];
  const ids = new Set();
  for (const t of tasks) {
    ids.add(t.id);
    const where = `backlog ${t.id} (docs/BACKLOG.md line ${t.line})`;
    // A line a reader takes for a Status or Mode line that the parser ignores ("-  Status:", "- status:",
    // "* Status:", "- **Status:**", a lookalike letter in the label): the reader and the dispatcher
    // see different Status values, so it fails, baselined or not, with or without a real one (BL-2371).
    if (t.statusLookalikes) {
      errors.push(clip(`${where}: has ${t.statusLookalikes === 1 ? "a line" : `${t.statusLookalikes} lines`} that a reader takes for a Status or Mode line but the dispatcher ignores (another bullet, case, markup or a lookalike letter in the label); keep exactly one line that starts "- Status:"`));
      continue;
    }
    // A line after a Mode line of its own that runs on from it, sits under it or is no field reads
    // to a person as part of the Mode, which the dispatcher cuts at the line end, so it fails for
    // every row, as a Status line that runs on does (BL-2389).
    if (t.modeWraps) {
      errors.push(clip(`${where}: a Mode line runs onto the next line, has a line indented under it, or is followed by a line that is not a field (such as "- (human only)" or a paragraph), which a reader sees as part of the Mode but the dispatcher does not read; keep the Mode line on one line and follow it with a field line such as "- Owner: qa", or a blank line and the next heading`));
      continue;
    }
    if (t.statusText === undefined) continue; // no Status line at all: not this check's concern
    const fix = baseline.get(t.id);
    // A baselined row warns, with its fix after the message. The message is cut to fit first, so
    // the fix is never cut off; error or warning, a message is at most MESSAGE_MAX characters.
    const report = (msg) => {
      if (!fix) return errors.push(clip(`${where}: ${msg}`));
      const tail = ` (baselined, BL-2277); the backlog owner changes it to ${fix}`;
      warnings.push(clip(`${where}: ${clip(msg, MESSAGE_MAX - where.length - 2 - tail.length)}${tail}`));
    };
    // These three let a row run that its author meant to hold, so a baseline never softens them.
    if (t.statusLines > 1) {
      errors.push(clip(`${where}: has ${t.statusLines} Status lines, and the dispatcher reads only the last; keep one`));
      continue;
    }
    if (t.statusHidden) {
      errors.push(clip(`${where}: the Status line has a second "Status:", or a control, format, invisible or line separator character (such as CR, NEL, U+2028, a zero-width space or a bidi mark) that can hide or move a field; write one plain Status line`));
      continue;
    }
    // A next line that continues the Status line's list item reads to a person as part of it, but
    // the dispatcher reads one line (BL-2371).
    if (t.statusWraps) {
      errors.push(clip(`${where}: the Status line runs onto the next line, which a reader sees as part of it but the dispatcher does not read; keep the Status line on one line, start the next line with "- " or leave a blank line, and indent nothing under it`));
      continue;
    }
    // A character a reader cannot see anywhere on the line ("ready (Mo<U+200B>de: human)") reads to
    // a person as something the dispatcher does not, and the dispatcher holds the row (lib.mjs
    // unreadable), so it fails for every row, baselined or not, with the text shown escaped.
    if (t.statusInvisible) {
      // Only a listed value followed by nothing but noise gets the exact rewrite: any other hint
      // would carry the invisible text into what it says to write.
      const exact = t.statusValue && hint(t.statusText, t.statusValue);
      const fixIt = exact === `write "${t.statusValue}"` || exact === BLOCKED_HINT ? exact : "write the Status in plain text";
      errors.push(clip(`${where}: Status "${echo(t.statusText)}" has a control, format or invisible character, so a reader sees a word the dispatcher does not; ${fixIt}`));
      continue;
    }
    // "blocked" with no "(...)" has no blockers, so the dispatcher runs it at once, whatever the
    // spelling (a Kelvin sign lower-cases to "k"). One whose parenthesis names anything but backlog
    // ids never runs (lib.mjs blockers null): it passes.
    if (t.status === "blocked" && Array.isArray(t.blockers) && !t.blockers.length) {
      errors.push(clip(`${where}: Status "${echo(t.statusText)}" names no blocker in a parenthesis, so the dispatcher runs it at once; ${hint(t.statusText, "blocked")}`));
      continue;
    }
    // The dispatcher reads the first word, lower-cased: "bloc<U+212A>ed (BL-1)" with a Kelvin sign
    // reads as "blocked" and runs once BL-1 is done, though the text is no listed value. A value
    // the dispatcher can run must be the listed value the text starts with, baselined or not
    // (lib.mjs unreadable holds the row until then).
    if (RUNS.has(t.status) && t.statusValue?.split(" ")[0] !== t.status) {
      errors.push(clip(`${where}: Status "${echo(t.statusText)}" reads as "${t.status}" to the dispatcher, which can run it, but is not that listed value as written (a lookalike letter); write "${t.status}" in plain ASCII`));
      continue;
    }
    // A character outside plain ASCII on the line of a row the dispatcher runs or counts done: a
    // lookalike letter ("Mo<U+043E>de: human"), a blank that shows as a space (U+2800) or a
    // combining mark can make a field read to a person as something it is not (BL-2371). The
    // dispatcher holds the row (lib.mjs unreadable), so it fails, baselined or not.
    if (t.statusPlain === false && (RUNS.has(t.status) || COUNTS_DONE.has(t.status))) {
      errors.push(clip(`${where}: Status "${echo(t.statusText)}" is on a line with a character outside plain ASCII (a lookalike letter, a blank that shows as a space or a combining mark), so a reader can see a field the dispatcher does not; write the Status line in plain ASCII`));
      continue;
    }
    // Any other line of such a row that is not plain text (lib.mjs plainRowLine): a character
    // outside plain ASCII, or outside code spans an HTML entity, comment or line-breaking tag, can
    // show a reader a field the dispatcher never reads ("Size: S.<br>Mode: human", a small-capital
    // "Mode"). The dispatcher holds the row, so it fails, baselined or not (BL-2371).
    if (t.rowUnplain && (RUNS.has(t.status) || COUNTS_DONE.has(t.status))) {
      errors.push(clip(`${where}: has ${t.rowUnplain === 1 ? "a line that is" : `${t.rowUnplain} lines that are`} not plain text (a character outside plain ASCII, an odd number of backticks, a line that starts with "<", a code fence or a quote, or outside code spans an HTML entity, comment, link, backslash escape, emoji shortcode, a tilde, GitHub math (a "$" pair, "$$", a "$" before a backslash or next to a code span, or a "$" on a line the next line continues) or "<" that is not a bare placeholder such as <name>, or the next section heading is not plain text with a letter or digit), so a reader can see a field the dispatcher does not; write the row in plain ASCII markdown`));
      continue;
    }
    if (t.statusValue) {
      const first = t.statusValue.split(" ")[0];
      if (t.status === first) {
        heldNote(t, where, warnings);
        if (fix) warnings.push(`${where}: baseline entry no longer needed, its status "${t.statusValue}" is listed; delete ${t.id} from STATUS_BASELINE in scripts/agents/check.mjs`);
        continue;
      }
      report(`Status "${echo(t.statusText)}" reads as "${echo(t.status, WORD_MAX)}" to the dispatcher, ${CONSEQUENCE[first] ?? `which does not read it as "${t.statusValue}"`}; ${hint(t.statusText, t.statusValue)}`);
      continue;
    }
    // Up to three words before any parenthesis or punctuation: "decided", "next", "in review".
    // Escaped before it is lower-cased, so a lookalike such as the Kelvin sign in "bloc\u212aed"
    // shows as its escape, not as the ASCII letter toLowerCase turns it into.
    const raw = t.statusText.match(/^[^(,.;:]*/)[0].trim().split(/\s+/).slice(0, 3).join(" ");
    const word = echo(raw, WORD_MAX).toLowerCase() || "(empty)";
    if (fix) report(`status "${word}" is not a listed status value`);
    else report(`status "${word}" is not a listed status value; start the Status line with one of: ${STATUS_VALUES.join(", ")} (docs/BACKLOG.md header, ADR 0011)`);
  }
  for (const id of baseline.keys()) {
    if (!ids.has(id)) warnings.push(`backlog ${id}: baseline entry no longer needed, the row is not in docs/BACKLOG.md; delete it from STATUS_BASELINE in scripts/agents/check.mjs`);
  }
  return { errors, warnings };
}

// A "mode:" or "Owner:" outside its own field holds a row back (lib.mjs heldBy): say so, since the
// row's Mode and Owner fields alone would let it run or route it.
function heldNote(t, where, warnings) {
  for (const by of t.heldBy ?? []) {
    warnings.push(
      by === "mode"
        ? `${where}: a "mode: ${echo(t.mode, WORD_MAX)}" outside the Mode field holds this row back from the dispatcher; put it in the Mode field or remove it`
        : `${where}: an "Owner:" outside the Owner field routes this row to no agent; keep one Owner field after the Status value`,
    );
  }
}

// What a listed value the dispatcher misreads costs (checkStatuses).
const CONSEQUENCE = {
  ready: "which skips it",
  blocked: "which skips it even once its blockers are done",
  done: "which does not count it done, so rows that depend on it stay blocked",
};

// What the dispatcher does with each listed value, asked of lib.mjs eligibility() itself rather
// than restated here: RUNS holds the values it ever starts (a row with that status, no blockers
// and no open dependencies is eligible), COUNTS_DONE the values that satisfy a dependent's
// "Depends on". Today these are { ready, blocked } and { done }; lib.test.mjs pins that.
const asTask = (value, extra = {}) => ({ id: "BL-0", mode: "agent", status: value.split(" ")[0], blockers: [], dependsOn: [], ...extra });
export const RUNS = new Set(STATUS_VALUES.filter((v) => eligibility(asTask(v), new Map()).ok));
export const COUNTS_DONE = new Set(STATUS_VALUES.filter((v) => eligibility(asTask("ready", { dependsOn: ["BL-1"] }), new Map([["BL-1", asTask(v)]])).ok));

// Trailing text that means nothing: separators, whitespace, markdown markup and invisible
// characters (controls, zero-width and bidi marks, variation selectors). Only a value followed by
// nothing else gets the exact rewrite; "ready?", "done!" or a cross mark after "done" do not.
const NOISE = String.raw`[\s,;:./\-*_` + "`" + String.raw`~\p{Cc}\p{Default_Ignorable_Code_Point}]`;
const ONLY_NOISE = new RegExp(`^${NOISE}*$`, "u");
const NOISE_START = new RegExp(`^${NOISE}+`, "u");
const NOISE_CHAR = new RegExp(`^${NOISE}$`, "u");
const BLOCKED_HINT = 'write "blocked (BL-n)" with the ids of the rows it waits on';

/**
 * `s` without noise at either end, in time linear in its length. A regex such as /N+$/ is retried
 * at every position of a long run of noise that ends in something else, which is quadratic, so the
 * trailing run is found by stepping back one code point at a time instead.
 */
function trimNoise(s) {
  const start = s.match(NOISE_START);
  let str = start ? s.slice(start[0].length) : s;
  let end = str.length;
  while (end > 0) {
    const low = str.charCodeAt(end - 1);
    const width = end > 1 && low >= 0xdc00 && low <= 0xdfff && str.charCodeAt(end - 2) >= 0xd800 && str.charCodeAt(end - 2) <= 0xdbff ? 2 : 1;
    if (!NOISE_CHAR.test(str.slice(end - width, end))) break;
    end -= width;
  }
  return str.slice(0, end);
}

/**
 * What to write instead of a misread listed value. Agents apply a "write ..." hint as written, so
 * no option may make the row run earlier, or count as done, than the value its author wrote:
 * - a value the dispatcher never runs (needs-decision, in-review, deferred, ...): that value, with
 *   any text after it moved into a parenthesis, which the dispatcher ignores for such a value;
 * - "ready": "ready" if it is ready now, "blocked (BL-n)" naming the rows it waits on, or
 *   "blocked (<rest>)", which runs once the rows it names are done and never if it names
 *   anything else (a decision, a person);
 * - "done": "done" if it is finished now, or "in-review (<rest>)" if it waits on a merge or
 *   review; never "blocked", which would run a finished row again once its blockers are done;
 * - "blocked": always "blocked (BL-n)", since a bare "blocked" has no blockers and runs at once,
 *   and with text after it also "blocked (<rest>)", as for "ready".
 * The dispatcher reads "partly" for "partly done", so that value never reaches here.
 */
function hint(statusText, value) {
  const m = statusText.match(new RegExp(`^\\s*${value.replace(/ /g, "\\s+")}`, "i"));
  const rest = statusText.slice(m ? m[0].length : 0);
  if (ONLY_NOISE.test(rest)) return value === "blocked" ? BLOCKED_HINT : `write "${value}"`;
  const core = trimNoise(rest);
  // "done, (PR #9)" becomes "in-review (PR #9)", not "in-review ((PR #9))". Both tests are linear.
  const inner = /^\([^()]*\)$/.test(core) && /\S/.test(core.slice(1, -1)) ? core.slice(1, -1).trim() : core;
  const shown = echo(inner, REST_MAX);
  // "blocked (<rest>)" runs once the rows it names are done, or never if it names anything else.
  // Offered only when the rest has no parenthesis: a ")" in it would close the dispatcher's
  // parenthesis early, so "BL-100) then BL-200" would run once BL-100 alone is done.
  const asBlocked = /[()]/.test(inner) ? "" : `"blocked (${shown})" if that says what it waits on`;
  if (value === "blocked") return asBlocked ? `${BLOCKED_HINT}, or ${asBlocked}` : BLOCKED_HINT;
  if (value === "ready") return asBlocked
    ? `write "ready" if it is ready now, "blocked (BL-n)" with the ids of the rows it waits on, or ${asBlocked}`
    : `write "ready" if it is ready now, or "blocked (BL-n)" with the ids of the rows it waits on`;
  if (value === "done") return `write "done" if the row is finished now, or "in-review (${shown})" if it waits on a merge or review`;
  if (!RUNS.has(value) && !COUNTS_DONE.has(value)) return `write "${value} (${shown})"`;
  // A value the dispatcher runs or counts done that no case above names: offer only the author's own.
  return `write "${value}" if the row really is ${value} now`;
}

// Longest backlog text a message echoes (echo), the shorter cap for a word the message names
// (what the dispatcher reads, or an unlisted status's first words), a few characters on any real
// row, and the cap for the text a hint moves into a parenthesis.
const ECHO_MAX = 120;
const WORD_MAX = 40;
const REST_MAX = 80;
// Longest status message, error or warning (checkStatuses).
const MESSAGE_MAX = 500;

/**
 * A message built from echo()ed text, cut to `max` characters with "..." when longer. Every
 * backslash in it starts a six-character escape such as "\u0022" (visible), and every bare double
 * quote is the message's own: the cut never ends inside an escape and never leaves a quote open,
 * so a reader cannot take the rest of the line for a quoted option.
 */
export function clip(s, max = MESSAGE_MAX) {
  if (s.length <= max) return s;
  let out = s.slice(0, Math.max(0, max - 3));
  const slash = out.lastIndexOf("\\");
  if (slash >= 0 && slash > out.length - 6) out = out.slice(0, slash);
  if (out.split('"').length % 2 === 0) out = out.slice(0, out.lastIndexOf('"'));
  return `${out.trimEnd()}...`;
}

/**
 * Backlog text as a message shows it: printable ASCII only (visible), cut to `max` with "...".
 * The cut is made between whole escapes, never inside one such as "\u2069" or "\u0022".
 */
function echo(s, max = ECHO_MAX) {
  const str = String(s);
  const whole = visible(str.slice(0, max + 1)); // bounded work on a huge line
  if (whole.length <= max && str.length <= max) return whole;
  let out = "";
  for (const c of str.slice(0, max)) {
    const part = visible(c);
    if (out.length + part.length > max - 3) break;
    out += part;
  }
  return `${out}...`;
}

/**
 * Shows characters outside printable ASCII, such as a zero-width space, and every double quote
 * and backslash as \u escapes (a quote as \u0022), so the only double quotes in a message are
 * its own. Backlog text then cannot close the quotes a message puts around it and forge an option
 * such as `"blocked (BL-1)"`, even for a reader that splits on quotes without decoding escapes,
 * nor pass a typed "\u202e" off as an escape.
 */
function visible(s) {
  return s.replace(/["\\]|[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export function check(root = ROOT) {
  const errors = [];
  const warnings = [];
  const roster = loadRoster(root);
  const seen = new Set();

  for (const a of roster.agents) {
    const where = `agent "${a.handle}"`;
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(a.handle)) errors.push(`${where}: handle must be lowercase letters, digits and dashes`);
    if (seen.has(a.handle)) errors.push(`${where}: duplicate handle`);
    seen.add(a.handle);
    if (!roster.departments?.[a.department]) errors.push(`${where}: department "${a.department}" is not in roster.departments`);
    if (!roster.engines?.[a.engine]) errors.push(`${where}: engine "${a.engine}" is not defined in roster.engines`);
    else if (a.engine === "claude-code" && !CLAUDE_MODELS.has(a.model)) errors.push(`${where}: model "${a.model}" is not one of ${[...CLAUDE_MODELS].join(", ")}`);
    else if (a.engine === "opencode" && !OPENCODE_MODEL.test(a.model ?? "")) errors.push(`${where}: OpenCode model "${a.model}" must look like openrouter/<maker>/<model>`);
    if (!KINDS.has(a.kind)) errors.push(`${where}: kind "${a.kind}" is not one of ${[...KINDS].join(", ")}`);
    for (const k of ["daily_runs", "wip_limit", "max_turns", "timeout_minutes"]) {
      if (!Number.isInteger(a[k]) || a[k] < 0) errors.push(`${where}: ${k} must be a whole number`);
    }
    if (!(typeof a.max_budget_usd === "number" && a.max_budget_usd > 0)) errors.push(`${where}: max_budget_usd must be a positive number (set it on the agent or as the engine default)`);
    if (a.paused_until !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(a.paused_until))) errors.push(`${where}: paused_until must be YYYY-MM-DD, or the pause silently ends`);
    if (a.effort && !["low", "medium", "high", "xhigh", "max"].includes(a.effort)) errors.push(`${where}: effort "${a.effort}" is not low, medium, high, xhigh or max`);
    if (a.kind === "steward") {
      if (!Array.isArray(a.review_paths) || !a.review_paths.length || !a.review_paths.every((g) => typeof g === "string" && g && !g.startsWith("/"))) {
        errors.push(`${where}: a steward needs review_paths, a non-empty list of repo-relative globs`);
      }
    } else if (a.review_paths) {
      warnings.push(`${where}: review_paths is only used for kind "steward"`);
    }
    if (a.timeout_minutes > 350) errors.push(`${where}: timeout_minutes must stay under the 6-hour job limit`);

    const charterPath = join(root, ".claude", "agents", `${a.handle}.md`);
    if (!existsSync(charterPath)) {
      errors.push(`${where}: missing charter .claude/agents/${a.handle}.md`);
    } else {
      const fm = frontmatter(readFileSync(charterPath, "utf8"));
      if (fm.name !== a.handle) errors.push(`${where}: charter frontmatter name is "${fm.name}"`);
      if (!fm.description) errors.push(`${where}: charter has no description`);
      else if (fm.description.length > 200) warnings.push(`${where}: charter description is ${fm.description.length} characters; keep it under 200 to save context`);
      if (fm.model && fm.model !== "inherit") {
        errors.push(`${where}: charter model must be "inherit"; the roster chooses the model for automated runs`);
      }
    }
    const memPath = join(root, "agents", a.handle, "MEMORY.md");
    if (!existsSync(memPath)) errors.push(`${where}: missing agents/${a.handle}/MEMORY.md`);
    else {
      const n = readFileSync(memPath, "utf8").split("\n").length;
      if (n > 120) warnings.push(`${where}: MEMORY.md is ${n} lines; the limit is 120`);
    }
  }

  if (roster.trusted_bots && !(Array.isArray(roster.trusted_bots) && roster.trusted_bots.every((b) => /\[bot\]$/.test(b)))) {
    errors.push("trusted_bots must be a list of bot logins ending in [bot]");
  }

  // Engineering chapters name an owner; it must be an agent on the roster.
  const engDir = join(root, "docs", "engineering");
  if (existsSync(engDir)) {
    for (const f of readdirSync(engDir).filter((n) => /^\d\d-.*\.md$/.test(n))) {
      const owner = frontmatter(readFileSync(join(engDir, f), "utf8")).owner;
      if (!owner) errors.push(`docs/engineering/${f}: frontmatter has no owner`);
      else if (!seen.has(owner)) errors.push(`docs/engineering/${f}: owner "${owner}" is not an agent on the roster`);
    }
  }

  const owners = ownerMap(roster);
  const external = externalOwners(roster);
  const tasks = parseBacklog(readText(join(root, "docs", "BACKLOG.md")));
  const unknown = new Set();
  for (const t of tasks) {
    for (const o of t.owners ?? []) if (o !== "founder" && !owners.has(o) && !external.has(o)) unknown.add(o);
  }
  for (const o of unknown) warnings.push(`backlog owner "${o}" maps to no agent; add it to an agent's backlog_owner_names`);

  const statuses = checkStatuses(tasks);
  errors.push(...statuses.errors);
  warnings.push(...statuses.warnings);

  // Charters point at docs/DECISIONS.md; they never restate prices, dates or decision text.
  const lint = lintCharters(root);
  errors.push(...lint.errors);
  warnings.push(...lint.warnings);
  // A harness doc that cites scripts/agents/<name>.mjs must cite a file on this branch.
  errors.push(...missingScriptCitations(root));

  const rank = checkRank(root);
  errors.push(...rank.errors);
  warnings.push(...rank.warnings);

  const daily = roster.agents.reduce((s, a) => s + a.daily_runs, 0);
  const cap = roster.limits.max_runs_per_day_total;
  return { errors, warnings, summary: { agents: roster.agents.length, tasks: tasks.length, dailyRunsSum: daily, cap } };
}

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/i);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { errors, warnings, summary } = check();
  for (const w of warnings) console.log(`warning: ${w}`);
  for (const e of errors) console.log(`error: ${e}`);
  console.log(`${summary.agents} agents, ${summary.tasks} backlog tasks, daily runs ${summary.dailyRunsSum} requested against a cap of ${summary.cap}.`);
  if (errors.length) process.exit(1);
  console.log("agent team is consistent");
}
