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
import { ROOT, loadRoster, ownerMap, externalOwners, parseBacklog, readText, STATUS_VALUES } from "./lib.mjs";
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
 * is right. Every field copied from the backlog into a message goes through echo(): printable ASCII,
 * at most ECHO_MAX characters.
 */
export function checkStatuses(tasks, baseline = STATUS_BASELINE) {
  const errors = [];
  const warnings = [];
  const ids = new Set();
  for (const t of tasks) {
    ids.add(t.id);
    if (t.statusText === undefined) continue; // no Status line at all: not this check's concern
    const where = `backlog ${t.id} (docs/BACKLOG.md line ${t.line})`;
    const fix = baseline.get(t.id);
    if (t.statusValue) {
      const first = t.statusValue.split(" ")[0];
      if (t.status === first) {
        if (fix) warnings.push(`${where}: baseline entry no longer needed, its status "${t.statusValue}" is listed; delete ${t.id} from STATUS_BASELINE in scripts/agents/check.mjs`);
        continue;
      }
      const msg = `Status "${echo(t.statusText)}" reads as "${echo(t.status, WORD_MAX)}" to the dispatcher, ${CONSEQUENCE[first] ?? `which does not read it as "${t.statusValue}"`}; ${hint(t.statusText, t.statusValue)}`;
      if (fix) warnings.push(`${where}: ${msg} (baselined, BL-2277); the backlog owner changes it to ${fix}`);
      else errors.push(`${where}: ${msg}`);
      continue;
    }
    // Up to three words before any parenthesis or punctuation: "decided", "next", "in review".
    const word = t.statusText.match(/^[^(,.;:]*/)[0].trim().split(/\s+/).slice(0, 3).join(" ").toLowerCase() || "(empty)";
    if (fix) warnings.push(`${where}: status "${echo(word, WORD_MAX)}" is not a listed status value (baselined, BL-2277); the backlog owner changes it to ${fix}`);
    else errors.push(`${where}: status "${echo(word, WORD_MAX)}" is not a listed status value; start the Status line with one of: ${STATUS_VALUES.join(", ")} (docs/BACKLOG.md header, ADR 0011)`);
  }
  for (const id of baseline.keys()) {
    if (!ids.has(id)) warnings.push(`backlog ${id}: baseline entry no longer needed, the row is not in docs/BACKLOG.md; delete it from STATUS_BASELINE in scripts/agents/check.mjs`);
  }
  return { errors, warnings };
}

// What a listed value the dispatcher misreads costs (checkStatuses).
const CONSEQUENCE = {
  ready: "which skips it",
  blocked: "which skips it even once its blockers are done",
  done: "which does not count it done, so rows that depend on it stay blocked",
};

/**
 * What to write instead of a misread listed value. Only a value with nothing meaningful after it
 * ("done;", "ready,", a zero-width space) gets an exact rewrite. Text after the value may say the
 * row waits on something ("ready, once X", "done, once PR #1 merges"); folding it into "ready (once
 * X)" would have the dispatcher run the row now, or count it done, so the hint names the choice
 * instead. "blocked" always needs its ids in a parenthesis: a bare "blocked" has no blockers, so
 * the dispatcher runs it at once (lib.mjs eligibility).
 */
function hint(statusText, value) {
  if (value === "blocked") return 'write "blocked (BL-n)" with the ids of the rows it waits on';
  const m = statusText.match(new RegExp(`^\\s*${value.replace(/ /g, "\\s+")}`, "i"));
  const rest = statusText.slice(m ? m[0].length : 0);
  if (!/[\p{L}\p{N}]/u.test(rest)) return `write "${value}"`;
  return `write "${value}" if the row really is ${value} now, or "blocked (BL-n)" if it waits on something`;
}

// Longest backlog text a message echoes (echo), and the shorter cap for a word the message names
// (what the dispatcher reads, or an unlisted status's first words), a few characters on any real row.
const ECHO_MAX = 120;
const WORD_MAX = 40;

/** Backlog text as a message shows it: printable ASCII only (visible), cut to `max` with "...". */
function echo(s, max = ECHO_MAX) {
  const out = visible(String(s).slice(0, max + 1)); // bounded work on a huge line
  if (out.length <= max && String(s).length <= max) return out;
  // Never end on half of a \u escape.
  return `${out.slice(0, max - 3).replace(/\\(u[0-9a-f]{0,3})?$/, "")}...`;
}

/** Shows characters outside printable ASCII, such as a zero-width space, as \u escapes. */
function visible(s) {
  return s.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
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
