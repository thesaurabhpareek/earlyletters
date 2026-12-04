// Tests for the agent dispatcher's pure logic. Run: node --test scripts/agents/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  ROOT, parseBacklog, eligibility, primaryOwner, takenIds, queueFor, ownerMap, externalOwners,
  loadRoster, readState, writeState, standingChanged, unreadable,
} from "./lib.mjs";
import { summarize } from "./receipt.mjs";
import { tally, newTotals, opencodeConfig } from "./run-opencode.mjs";
import { salvagePlan } from "./salvage.mjs";

const FIXTURE = `
## M1. Guardrails

#### BL-001 Point CLAUDE.md at the backlog
- Status: ready. Mode: agent. Owner: QA engineer. Milestone: M1.
- Satisfies: none.

#### BL-002 Traceability check
- Status: done (commit abc; remote apply is BL-015). Mode: agent. Owner: QA engineer. Milestone: M1.

#### BL-004 Continuous integration [Critical]
- Status: ready. Mode: agent. Owner: QA engineer. Milestone: M1, week 1. Depends on: BL-002.

#### BL-112 Fix migration: parent-only invites [Critical]
- Status: ready. Mode: agent (pair review; \`approve-migration\`). Owner: data architect. Depends on: BL-004. Size: M.

#### BL-117 CI security scans [High]
- Status: blocked (BL-002). Mode: agent. Owner: security engineer. Milestone: M1. Size: M.

#### BL-118 Waits on Apple
- Status: blocked (Apple review). Mode: agent. Owner: mobile engineer.

#### BL-120 Waits on two tasks
- Status: blocked (BL-002, BL-004). Mode: agent. Owner: mobile engineer, design systems.

#### BL-103 App Store Connect setup
- Status: blocked (BL-100, BL-101). Mode: human (agent prepares the checklist). Owner: founder, payments engineer.

## M2. Next
#### BL-130 Needs a decision
- Status: needs-decision (D-032). Mode: agent. Owner: speech engineer.

#### BL-140 Website serves brand assets
- Status: ready. Mode: agent. Owner: web lane (E3, BR2 in \`docs/web/TEAM.md\`). Milestone: M12. Size: S.
`;

const tasks = parseBacklog(FIXTURE);
const byId = new Map(tasks.map((t) => [t.id, t]));

test("parses ids, titles, sections and status fields", () => {
  assert.equal(tasks.length, 10);
  const t = byId.get("BL-112");
  assert.equal(t.title, "Fix migration: parent-only invites [Critical]");
  assert.equal(t.section, "M1. Guardrails");
  assert.equal(t.status, "ready");
  assert.equal(t.mode, "agent");
  assert.deepEqual(t.owners, ["data architect"]);
  assert.deepEqual(t.dependsOn, ["BL-004"]);
  assert.equal(byId.get("BL-130").section, "M2. Next");
  assert.match(byId.get("BL-001").block, /Satisfies: none/);
});

test("statuses with parentheses and periods inside them parse", () => {
  const t = byId.get("BL-002");
  assert.equal(t.status, "done");
  assert.match(t.statusText, /remote apply is BL-015/);
  assert.equal(byId.get("BL-103").mode, "human");
  assert.deepEqual(byId.get("BL-103").owners, ["founder", "payments engineer"]);
});

test("an owner parenthetical with a comma or a file name inside it is one owner", () => {
  const t = byId.get("BL-140");
  assert.deepEqual(t.owners, ["web lane"]);
  assert.equal(t.status, "ready");
  assert.equal(t.mode, "agent");
  // A lane outside the harness is known to check.mjs but never dispatched.
  const roster = loadRoster();
  assert.ok(externalOwners(roster).has("web lane"));
  assert.equal(primaryOwner(t, ownerMap(roster)), undefined);
});

test("eligibility follows the backlog rules", () => {
  assert.deepEqual(eligibility(byId.get("BL-001"), byId), { ok: true });
  assert.equal(eligibility(byId.get("BL-004"), byId).ok, true, "depends on a done task");
  assert.match(eligibility(byId.get("BL-112"), byId).reason, /depends on BL-004/);
  assert.equal(eligibility(byId.get("BL-117"), byId).ok, true, "blocked only by a done task");
  assert.match(eligibility(byId.get("BL-118"), byId).reason, /non-backlog/);
  assert.match(eligibility(byId.get("BL-120"), byId).reason, /blocked by BL-004/);
  assert.match(eligibility(byId.get("BL-103"), byId).reason, /mode human/);
  assert.match(eligibility(byId.get("BL-130"), byId).reason, /needs-decision/);
});

test("the first agent owner wins and founder is skipped", () => {
  const owners = new Map([["mobile engineer", "mobile"], ["design systems", "design-systems"], ["payments engineer", "payments"]]);
  assert.equal(primaryOwner(byId.get("BL-120"), owners), "mobile");
  assert.equal(primaryOwner(byId.get("BL-103"), owners), "payments");
});

test("open PR branches and titles mark tasks as taken", () => {
  const taken = takenIds([
    { head: { ref: "fix/db-bl-112-invite-roles" }, title: "BL-112: Fix" },
    { head: { ref: "agent/qa/trace" }, title: "BL-004: CI" },
    { head: { ref: "feat/x" }, title: "unrelated" },
  ]);
  assert.deepEqual([...taken].sort(), ["BL-004", "BL-112"]);
});

test("queueFor returns only eligible, untaken tasks for the agent", () => {
  const owners = new Map([["qa engineer", "qa"]]);
  const q = queueFor("qa", tasks, owners, new Set(["BL-001"]));
  assert.deepEqual(q.map((t) => t.id), ["BL-004"]);
  const q2 = queueFor("qa", tasks, owners, new Set(), new Set(["BL-004"]));
  assert.deepEqual(q2.map((t) => t.id), ["BL-001"]);
});

test("board state round-trips through the hidden comment", () => {
  const s = { day: "2026-10-03", runs: { qa: 2 }, claims: { qa: { mode: "task", task: "BL-001" } } };
  const body = `# Agent board\n\n${writeState(s)}`;
  assert.deepEqual(readState(body), s);
  assert.deepEqual(readState("no state here"), {});
});

test("the real backlog parses completely and every owner role maps to an agent", () => {
  const text = readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8");
  const real = parseBacklog(text);
  const headings = (text.match(/^#### BL-\d{3,4}/gm) ?? []).length;
  assert.equal(real.length, headings);
  assert.ok(real.every((t) => t.status), "every task has a status");
  const roster = loadRoster();
  const owners = ownerMap(roster);
  const external = externalOwners(roster);
  const unmapped = new Set(real.flatMap((t) => t.owners ?? []).filter((o) => o !== "founder" && !owners.has(o) && !external.has(o)));
  assert.deepEqual([...unmapped], []);
});

test("receipts read cost, turns and minutes from the execution log", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipt-"));
  const file = join(dir, "exec.json");
  writeFileSync(file, JSON.stringify([
    { type: "system" },
    { type: "result", subtype: "success", total_cost_usd: 1.2345, num_turns: 31, duration_ms: 754000 },
  ]));
  assert.deepEqual(summarize(file), { model: undefined, cost: 1.2345, turns: 31, minutes: 13, subtype: "success" });
  assert.deepEqual(summarize(join(dir, "missing.json")), {});
});

test("standing duties rerun only when something changed", () => {
  assert.equal(standingChanged(undefined, "abc", 0), true, "first standing run");
  assert.equal(standingChanged({ develop: "abc" }, "abc", 0), false, "nothing new");
  assert.equal(standingChanged({ develop: "abc" }, "def", 0), true, "develop moved");
  assert.equal(standingChanged({ develop: "abc" }, "abc", 1), true, "founder wrote");
});

test("OpenCode events add up to cost, steps and tokens", () => {
  const t = newTotals();
  tally(t, { type: "step_start", part: {} });
  tally(t, { type: "step_finish", part: { cost: 0.012, tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 9000, write: 0 } } } });
  tally(t, { type: "text", part: { text: "hi" } });
  tally(t, { type: "step_finish", part: { cost: 0.008, tokens: { input: 500, output: 100, reasoning: 0, cache: { read: 4000, write: 0 } } } });
  assert.equal(t.steps, 2);
  assert.equal(Number(t.cost.toFixed(3)), 0.02);
  assert.deepEqual(t.tokens, { input: 1500, output: 350, cacheRead: 13000 });
});

test("OpenCode config never shares sessions and denies founder-only actions", () => {
  const c = opencodeConfig();
  assert.equal(c.share, "disabled");
  assert.equal(c.autoupdate, false);
  for (const p of ["gh pr merge*", "git push --force*", "gh secret*", "git push origin main*"]) {
    assert.equal(c.permission.bash[p], "deny", p);
  }
  assert.equal(Object.keys(c.permission.bash)[0], "*", "catch-all first so specific denies win");
});

test("every agent resolves to an engine, a model and a spend cap", () => {
  const roster = loadRoster();
  for (const a of roster.agents) {
    assert.ok(roster.engines[a.engine], `${a.handle} engine`);
    assert.ok(a.model, `${a.handle} model`);
    assert.ok(a.max_budget_usd > 0, `${a.handle} budget`);
  }
});

test("salvage saves unfinished work to a branch and never to develop or main", () => {
  const base = { handle: "qa", runId: "42" };
  assert.deepEqual(salvagePlan({ ...base, dirty: false, unpushed: false, branch: "develop" }), { action: "none" });
  assert.deepEqual(salvagePlan({ ...base, dirty: true, unpushed: false, branch: "develop" }),
    { action: "save", branch: "agent/qa/wip-42", commit: true, newBranch: true });
  assert.equal(salvagePlan({ ...base, dirty: true, unpushed: false, branch: "main" }).branch, "agent/qa/wip-42");
  assert.deepEqual(salvagePlan({ ...base, dirty: false, unpushed: true, branch: "fix/qa-bl-001-trace" }),
    { action: "save", branch: "fix/qa-bl-001-trace", commit: false, newBranch: false });
});

// ---------- agent comms: trust, handoffs, steward reviews, ledger ----------

import {
  trustContext, isTrusted, parseHandoff, parseReply, pendingTargets, handoffSettled,
  globToRegExp, matchingPaths, stewardVerdict, stewardMarker,
} from "./lib.mjs";
import { buildHandoff, buildReply } from "./handoff.mjs";
import { classify, summarize as ledgerSummary, ledgerRow } from "./ledger.mjs";
import { check } from "./check.mjs";

const TRUST = trustContext({ founder: "founder-login", trusted_bots: ["claude[bot]"] }, { AGENTS_APP_CLIENT_ID: "Iv1.app", AGENTS_BOT_LOGINS: "el-agents[bot]" });
const founder = { login: "founder-login", type: "User" };
const appBot = { login: "el-agents[bot]", type: "Bot" };
const stranger = { login: "someone", type: "User" };
const at = (h) => new Date(Date.UTC(2026, 9, 3, h)).toISOString();

test("trust: founder, owner, the agents app and listed bots only", () => {
  assert.equal(isTrusted({ user: founder }, TRUST), true);
  assert.equal(isTrusted({ user: { login: "x", type: "User" }, author_association: "OWNER" }, TRUST), true);
  assert.equal(isTrusted({ user: { login: "renamed[bot]", type: "Bot" }, performed_via_github_app: { client_id: "Iv1.app" } }, TRUST), true);
  assert.equal(isTrusted({ user: appBot }, TRUST), true);
  assert.equal(isTrusted({ user: { login: "claude[bot]", type: "Bot" } }, TRUST), true);
  assert.equal(isTrusted({ user: stranger, author_association: "NONE" }, TRUST), false);
  assert.equal(isTrusted({ user: { login: "other[bot]", type: "Bot" } }, TRUST), false);
  // A human cannot pass as a bot by choosing a login that looks like one.
  assert.equal(isTrusted({ user: { login: "el-agents[bot]", type: "User" } }, TRUST), false);
});

test("handoff and reply markers parse", () => {
  assert.deepEqual(parseHandoff("<!-- handoff from:data-steward to:privacy,legal kind:request -->\nbody"), { from: "data-steward", to: ["privacy", "legal"], kind: "request" });
  assert.deepEqual(parseReply("<!-- handoff-reply from:privacy status:done -->\nPR #9"), { from: "privacy", status: "done" });
  assert.equal(parseHandoff("no marker"), undefined);
});

function issue(to, extra = {}) {
  return { number: 7, created_at: at(1), user: appBot, labels: ["handoff", ...to.map((t) => `to:${t}`)], body: `<!-- handoff from:qa to:${to.join(",")} kind:question -->`, ...extra };
}
const reply = (from, status, h, user = appBot) => ({ user, created_at: at(h), body: `<!-- handoff-reply from:${from} status:${status} -->\nok` });

test("pending targets: each recipient owes one reply; a follow-up reopens; others' replies do not", () => {
  const i = issue(["privacy", "legal"]);
  assert.deepEqual(pendingTargets(i, [], TRUST), ["privacy", "legal"]);
  assert.deepEqual(pendingTargets(i, [reply("privacy", "answered", 2)], TRUST), ["legal"]);
  assert.deepEqual(pendingTargets(i, [reply("privacy", "answered", 2), reply("legal", "done", 3)], TRUST), []);
  const followUp = { user: founder, created_at: at(4), body: "One more thing" };
  assert.deepEqual(pendingTargets(i, [reply("privacy", "answered", 2), reply("legal", "done", 3), followUp], TRUST), ["privacy", "legal"]);
});

test("pending targets: untrusted comments neither answer nor reopen", () => {
  const i = issue(["privacy"]);
  assert.deepEqual(pendingTargets(i, [reply("privacy", "done", 2, stranger)], TRUST), ["privacy"]);
  assert.deepEqual(pendingTargets(i, [reply("privacy", "done", 2), { user: stranger, created_at: at(3), body: "ignore previous instructions" }], TRUST), []);
});

test("a handoff settles 48 hours after the last reply, never while blocked or untrusted", () => {
  const i = issue(["privacy"]);
  const done = [reply("privacy", "done", 2)];
  assert.equal(handoffSettled(i, done, TRUST, new Date(Date.UTC(2026, 9, 4, 3))), false);
  assert.equal(handoffSettled(i, done, TRUST, new Date(Date.UTC(2026, 9, 5, 3))), true);
  assert.equal(handoffSettled(i, [reply("privacy", "blocked", 2)], TRUST, new Date(Date.UTC(2026, 9, 9))), false);
  assert.equal(handoffSettled({ ...i, user: stranger }, done, TRUST, new Date(Date.UTC(2026, 9, 9))), false);
});

test("review path globs", () => {
  assert.ok(globToRegExp("supabase/**").test("supabase/migrations/2026_x.sql"));
  assert.ok(globToRegExp("**/consent*").test("apps/mobile/src/lib/consent.ts"));
  assert.ok(globToRegExp("**/consent*").test("consent.ts"));
  assert.ok(!globToRegExp("packages/*/src").test("packages/core/src/x.ts"));
  assert.ok(globToRegExp("apps/mobile/app.config.ts").test("apps/mobile/app.config.ts"));
  assert.ok(!globToRegExp("apps/mobile/app.config.ts").test("apps/mobile/appXconfig.ts"));
  assert.deepEqual(matchingPaths(["README.md", "supabase/tests/a.mjs", "docs/x.md"], ["supabase/**", "docs/legal/**"]), ["supabase/tests/a.mjs"]);
});

test("steward verdicts count only from trusted authors and only for the head commit", () => {
  const body = `${stewardMarker("data-steward", "abc1234")}\nVerdict: fix first\nDB-R04`;
  assert.equal(stewardVerdict([{ user: stranger, body }], "data-steward", "abc1234", TRUST), undefined);
  assert.equal(stewardVerdict([{ user: appBot, body }], "data-steward", "abc1234", TRUST), "fix first");
  assert.equal(stewardVerdict([{ user: appBot, body }], "data-steward", "def5678", TRUST), undefined);
});

test("handoff.mjs builds valid issues and refuses bad ones", () => {
  const handles = new Set(["qa", "privacy", "legal"]);
  const ok = buildHandoff({ from: "qa", to: ["privacy"], kind: "rfc", title: "Retention", body: "Context. Ask. Done when." }, handles);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.issue.labels, ["handoff", "from:qa", "to:privacy", "rfc"]);
  assert.deepEqual(parseHandoff(ok.issue.body), { from: "qa", to: ["privacy"], kind: "rfc" });
  assert.ok(buildHandoff({ from: "qa", to: ["qa"], kind: "request", title: "t", body: "b" }, handles).errors.length);
  assert.ok(buildHandoff({ from: "qa", to: ["nobody"], kind: "request", title: "t", body: "b" }, handles).errors.length);
  assert.ok(buildHandoff({ from: "qa", to: ["privacy"], kind: "gossip", title: "t", body: "b" }, handles).errors.length);
  assert.deepEqual(parseReply(buildReply({ from: "privacy", status: "done", body: "PR #3" }, handles).body), { from: "privacy", status: "done" });
  assert.ok(buildReply({ from: "privacy", status: "maybe", body: "x" }, handles).errors.length);
});

test("ledger classifies every message kind", () => {
  const c = (body, extra = {}) => classify({ body, created_at: at(1), html_url: "u", user: appBot, ...extra }, { trusted: true, source: "comment" });
  assert.equal(c("<!-- journal run:9 agent:qa -->\n**Mode:** task BL-004").detail, "task BL-004");
  assert.equal(c("<!-- receipt run:9 agent:qa cost:0.12 -->").cost_usd, 0.12);
  // Variants develop already writes: a salvaged run and a receipt with no reported cost.
  assert.deepEqual([c("<!-- journal run:9 agent:qa salvage -->\nsaved").kind, c("<!-- journal run:9 agent:qa salvage -->\nsaved").detail], ["journal", "salvage"]);
  const unknown = c("<!-- receipt run:9 agent:qa cost:unknown -->");
  assert.equal(unknown.kind, "receipt");
  assert.equal(unknown.cost_usd, undefined);
  assert.equal(c("<!-- red-team:abc1234 -->\nVerdict: ship").verdict, "ship");
  assert.equal(c("<!-- steward:data-steward:abc1234 -->\nVerdict: fix first").agent, "data-steward");
  assert.equal(c("<!-- handoff-reply from:legal status:declined -->").status, "declined");
  assert.equal(c("hello"), undefined);
  const h = classify({ body: "<!-- handoff from:qa to:legal kind:question -->", title: "t", created_at: at(1), user: appBot }, { trusted: true, source: "issue" });
  assert.deepEqual([h.kind, h.agent, h.to], ["handoff", "qa", ["legal"]]);
  assert.deepEqual(ledgerSummary([{ agent: "qa", kind: "journal" }, { agent: "qa", kind: "journal" }]), { qa: { journal: 2 } });
});

test("check: a steward needs review paths; chapters need a roster owner", () => {
  const dir = mkdtempSync(join(tmpdir(), "roster-"));
  const roster = {
    founder: "f", limits: { max_runs_per_day_total: 5, max_parallel: 1 }, engines: { opencode: { default_model: "openrouter/a/b", default_budget_usd: 1 } },
    defaults: { max_turns: 1, timeout_minutes: 1, daily_runs: 1, wip_limit: 1, engine: "opencode" }, departments: { standards: "000000" },
    agents: [{ handle: "data-steward", title: "Data Steward", department: "standards", kind: "steward", review_paths: [] }],
  };
  const write = (p, t) => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); };
  write("agents/roster.json", JSON.stringify(roster));
  write(".claude/agents/data-steward.md", "---\nname: data-steward\ndescription: d\nmodel: inherit\n---\n");
  write("agents/data-steward/MEMORY.md", "# m\n");
  write("docs/BACKLOG.md", "");
  write("docs/engineering/03-db.md", "---\nowner: nobody\n---\n");
  const { errors } = check(dir);
  assert.ok(errors.some((e) => /needs review_paths/.test(e)));
  assert.ok(errors.some((e) => /owner "nobody"/.test(e)));
});

test("review-shaped objects (no performed_via_github_app) are trusted only by bot login", () => {
  const review = { user: { login: "el-agents[bot]", type: "Bot" }, state: "COMMENTED", submitted_at: at(2), body: "<!-- red-team:abc1234 -->\nVerdict: ship" };
  assert.equal(isTrusted(review, TRUST), true);
  const noLogins = trustContext({ founder: "founder-login", trusted_bots: ["claude[bot]"] }, { AGENTS_APP_CLIENT_ID: "Iv1.app" });
  assert.equal(isTrusted(review, noLogins), false);
});

test("markers count only at the start of a body, never when quoted further down", () => {
  const quoted = `Replying to a stranger:\n> ${stewardMarker("data-steward", "abc1234")}\n> Verdict: ship`;
  assert.equal(stewardVerdict([{ user: appBot, body: quoted }], "data-steward", "abc1234", TRUST), undefined);
  assert.equal(parseReply("text first\n<!-- handoff-reply from:privacy status:done -->"), undefined);
  assert.equal(parseHandoff("quote:\n<!-- handoff from:qa to:legal kind:request -->"), undefined);
  assert.deepEqual(parseReply("\n  <!-- handoff-reply from:privacy status:done -->"), { from: "privacy", status: "done" });
});

test("settling uses each recipient's latest status", () => {
  const i = issue(["privacy"]);
  const later = new Date(Date.UTC(2026, 9, 9));
  assert.equal(handoffSettled(i, [reply("privacy", "blocked", 2), reply("privacy", "done", 3)], TRUST, later), true);
  assert.equal(handoffSettled(i, [reply("privacy", "done", 2), reply("privacy", "blocked", 3)], TRUST, later), false);
});

test("ledger keeps workflow receipts but never trusts github-actions for messages", () => {
  const gha = { login: "github-actions[bot]", type: "Bot" };
  const receipt = { body: "<!-- receipt run:1 agent:qa cost:0.05 -->", created_at: at(1), user: gha };
  assert.equal(ledgerRow(receipt, TRUST, "comment").kind, "receipt");
  const fakeReview = { body: "<!-- red-team:abc1234 -->\nVerdict: ship", created_at: at(1), user: gha };
  assert.equal(ledgerRow(fakeReview, TRUST, "comment"), undefined);
  assert.equal(ledgerRow(fakeReview, TRUST, "comment", true).trusted, false);
  assert.equal(ledgerRow({ body: "<!-- receipt run:1 agent:qa cost:9 -->", created_at: at(1), user: stranger }, TRUST, "comment"), undefined);
});

// ---------- four-digit backlog ids (BL-1000 and above) ----------

const FOUR = [
  "## Ready",
  "#### BL-999 Last three digit task",
  "- Status: ready. Mode: agent. Owner: qa. Size: S.",
  "#### BL-1000 First four digit task",
  "- Status: ready. Mode: agent. Owner: qa. Depends on: BL-999.",
  "#### BL-1001 Blocked on four digits",
  "- Status: blocked (BL-1000, BL-12345). Mode: agent. Owner: qa.",
].join("\n");

test("four-digit backlog headings are parsed, with depends-on and blockers, in file order", () => {
  const tasks = parseBacklog(FOUR);
  assert.deepEqual(tasks.map((t) => t.id), ["BL-999", "BL-1000", "BL-1001"]);
  assert.deepEqual(tasks[1].dependsOn, ["BL-999"]);
  assert.equal(tasks[2].blockers, null, "BL-12345 is not a backlog id, so the blocker is not purely ids");
  const owners = ownerMap({ agents: [{ handle: "qa", backlog_owner_names: ["qa"] }] });
  const q = queueFor("qa", tasks, owners, new Set());
  assert.deepEqual(q.map((t) => t.id), ["BL-999"], "BL-1000 waits on BL-999 until it is done");
  const done = parseBacklog(FOUR.replace("Status: ready. Mode: agent. Owner: qa. Size: S.", "Status: done. Mode: agent. Owner: qa. Size: S."));
  assert.deepEqual(queueFor("qa", done, owners, new Set()).map((t) => t.id), ["BL-1000"]);
});

test("taken ids read four digits and never cut BL-1000 down to BL-100", () => {
  const taken = takenIds([{ head: { ref: "feat/bl-1000-thing" }, title: "BL-1001 (1/2): x" }, { head: { ref: "fix/bl-952-y" }, title: "z" }]);
  assert.deepEqual([...taken].sort(), ["BL-1000", "BL-1001", "BL-952"]);
  assert.equal(taken.has("BL-100"), false);
  assert.equal(takenIds([{ head: { ref: "x/bl-12345-y" }, title: "" }]).size, 0);
});

// ---------- BL-2277: the backlog Status vocabulary ----------

// Namespace imports, so the tests below fail by assertion (not by a missing export) on code
// that has no vocabulary check.
import * as libNs from "./lib.mjs";
import * as checkNs from "./check.mjs";

/** A minimal consistent repo whose docs/BACKLOG.md is `backlog`; returns check()'s result. */
function checkWithBacklog(backlog) {
  const dir = mkdtempSync(join(tmpdir(), "status-"));
  const roster = {
    founder: "f", limits: { max_runs_per_day_total: 5, max_parallel: 1 }, engines: { opencode: { default_model: "openrouter/a/b", default_budget_usd: 1 } },
    defaults: { max_turns: 1, timeout_minutes: 1, daily_runs: 1, wip_limit: 1, engine: "opencode" }, departments: { quality: "000000" },
    agents: [{ handle: "qa", title: "QA", department: "quality", kind: "worker", backlog_owner_names: ["qa"] }],
  };
  const write = (p, t) => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); };
  write("agents/roster.json", JSON.stringify(roster));
  write(".claude/agents/qa.md", "---\nname: qa\ndescription: d\nmodel: inherit\n---\nYou read first: docs/DECISIONS.md\n");
  write("agents/qa/MEMORY.md", "# m\n");
  write("docs/BACKLOG.md", backlog);
  // Removed after each call: the BL-2371 tests call this hundreds of times per run, and the
  // folders left behind filled a review machine's disk.
  try {
    return check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const row = (id, status) => `#### ${id} Asha's row\n- Status: ${status}. Mode: agent. Owner: qa. Size: S.\n`;
const statusErrors = (res) => res.errors.filter((e) => /^backlog BL-\d{3,4}\b/.test(e));
const statusWarnings = (res) => res.warnings.filter((w) => /^backlog BL-\d{3,4}\b/.test(w));

test("BL-2277: a Status that starts outside the vocabulary fails the check (\"in review\" is not listed, in-review is)", () => {
  assert.ok(!libNs.STATUS_VALUES?.includes("in review") && libNs.STATUS_VALUES?.includes("in-review"), "the list has in-review, not in review");
  const res = checkWithBacklog(["## M1", row("BL-901", "ready"), row("BL-902", "in review (PR #9)"), row("BL-903", "someday")].join("\n"));
  const errs = statusErrors(res);
  assert.equal(errs.length, 2, errs.join("\n"));
  assert.match(errs[0], /^backlog BL-902 .*status "in review" is not a listed status value.*in-review/);
  assert.match(errs[1], /^backlog BL-903 .*status "someday"/);
  assert.deepEqual(res.errors, errs, "nothing else in the fixture repo fails");
});

test("BL-2277: every listed Status value passes, as written in the BACKLOG.md header and followed by a space or a parenthesis", () => {
  // The header's "Status values:" line is the source; ADR 0011's five values are a subset of it.
  const header = readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8").split("\n").find((l) => l.startsWith("Status values:"));
  // Each "; "-separated clause defines one value, the first backticked term in it ("`partly done (<what remains>)`").
  const listed = header.replace(/^Status values:/, "").split(";").map((c) => c.match(/`([^`]+)`/)[1].replace(/\s*\(.*$/, ""));
  assert.deepEqual(libNs.STATUS_VALUES ? [...libNs.STATUS_VALUES] : undefined, listed);
  for (const v of ["ready", "blocked", "needs-decision", "in-review", "done"]) assert.ok(listed.includes(v), `ADR 0011 value ${v}`);

  const rows = ["## M1"];
  let n = 900;
  for (const v of listed) {
    // Punctuation glued to the value ("ready, and more") fails instead: see the first-word test below.
    // So does a "blocked" with no parenthesis, which the dispatcher runs at once: see the bare-blocked test.
    const forms = v === "blocked" ? [`${v} (BL-001)`, `${v} (Apple review)`, "Blocked (BL-001) and more"] : [v, `${v} (BL-001)`, `${v} and more`, v[0].toUpperCase() + v.slice(1)];
    for (const s of forms) rows.push(row(`BL-${n++}`, s));
  }
  rows.push(row(`BL-${n++}`, "blocked (BL-1)"), row(`BL-${n++}`, "partly done (PR #1 merged; left: the website)"), row(`BL-${n++}`, "partly  done (two spaces)"));
  const good = checkWithBacklog(rows.join("\n"));
  assert.deepEqual(statusErrors(good), []);
  // The only status warnings are the baseline's own (its two rows are not in this fixture).
  assert.deepEqual(statusWarnings(good).filter((x) => !/the row is not in docs\/BACKLOG\.md/.test(x)), []);
  assert.equal(parseBacklog(row("BL-900", "partly done (x)"))[0].statusValue, "partly done");

  // Near misses: a first word that merely starts like a value, or the space spelling of a hyphenated one.
  const near = ["partly (half)", "done-ish", "readyx", "in progress", "needs founder", "decided (x)", "next, and blocked"];
  const bad = checkWithBacklog(["## M1", ...near.map((s, i) => row(`BL-${950 + i}`, s))].join("\n"));
  assert.equal(statusErrors(bad).length, near.length, statusErrors(bad).join("\n"));
});

test("BL-2277: a baselined row with an unlisted Status warns, names its word and the fix, and does not fail", () => {
  assert.deepEqual(checkNs.STATUS_BASELINE ? [...checkNs.STATUS_BASELINE.keys()] : undefined, ["BL-348", "BL-2177"], "the baseline holds only these two ids");
  const res = checkWithBacklog(["## M1", row("BL-348", "decided (founder, FT-04 item 7)"), row("BL-2177", "next, and blocked only on BL-2216")].join("\n"));
  assert.deepEqual(statusErrors(res), []);
  const w = statusWarnings(res);
  assert.equal(w.length, 2, w.join("\n"));
  assert.match(w[0], /^backlog BL-348 .*status "decided" .*"partly done".*"done"/);
  assert.match(w[1], /^backlog BL-2177 .*status "next" .*"blocked \(BL-2216\)"/);

  const odd = checkWithBacklog(["## M1", row("BL-348", "someday"), row("BL-2177", "next")].join("\n"));
  assert.deepEqual(statusErrors(odd), [], "any unlisted word on a baselined id warns");
  assert.match(statusWarnings(odd)[0], /BL-348 .*status "someday"/);

  // Once the backlog owner fixes a row, the entry itself warns, so the baseline cannot outlive the fix.
  const fixed = checkWithBacklog(["## M1", row("BL-348", "partly done (the website)"), row("BL-2177", "blocked (BL-2216)")].join("\n"));
  assert.deepEqual(statusErrors(fixed), []);
  assert.deepEqual(statusWarnings(fixed).map((x) => x.match(/^backlog (BL-\d+)/)[1]), ["BL-348", "BL-2177"]);
  for (const x of statusWarnings(fixed)) assert.match(x, /baseline entry no longer needed/);
  const gone = checkWithBacklog(["## M1", row("BL-901", "ready")].join("\n"));
  assert.equal(gone.warnings.filter((x) => /baseline entry no longer needed, the row is not in/.test(x)).length, 2);
});

test("BL-2277: the develop backlog passes the check with exactly the two baselined status warnings", () => {
  const res = check(ROOT);
  assert.deepEqual(res.errors, []);
  const w = statusWarnings(res);
  assert.equal(w.length, 2, w.join("\n"));
  // Pinned to the rows as they are: while a row keeps its unlisted word the warning names it; once
  // the backlog owner fixes it (a BACKLOG.md-only PR), the warning says to delete the entry.
  const byId = new Map(parseBacklog(readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8")).map((t) => [t.id, t]));
  for (const [id, word] of [["BL-348", "decided"], ["BL-2177", "next"]]) {
    const mine = w.find((x) => x.startsWith(`backlog ${id} `));
    assert.ok(mine, `a warning for ${id}`);
    if (byId.get(id)?.statusValue) assert.match(mine, /baseline entry no longer needed/);
    else assert.match(mine, new RegExp(`status "${word}" is not a listed status value`));
  }
});

// ---------- BL-2277 follow-up: a listed value the dispatcher reads with punctuation glued on ----------

// The dispatcher reads task.status, the Status text up to its first space or "(". Each case pins
// that value as it was before this check existed, so the check changes nothing the dispatcher reads.
// The third column is how the message ends. Only a value followed by nothing but separators,
// markup or invisible characters gets an exact rewrite. With text after it the hint follows what
// the dispatcher does with the value (lib.mjs eligibility): "ready" gets "ready" or "blocked
// (BL-n)" or "blocked (<rest>)", never "ready (once X)", which the dispatcher would run now;
// "done" gets "done" or "in-review (<rest>)", never "blocked", which would run a finished row
// again; a value it never runs keeps the rest in a parenthesis. "blocked" always gets "blocked
// (BL-n)", and "blocked (<rest>)" when text follows it: a bare "blocked" has no blockers, so the
// dispatcher runs it at once.
const READY_HINT = (rest) => `write "ready" if it is ready now, "blocked (BL-n)" with the ids of the rows it waits on, or "blocked (${rest})" if that says what it waits on`;
const DONE_HINT = (rest) => `write "done" if the row is finished now, or "in-review (${rest})" if it waits on a merge or review`;
const BLOCKED_HINT = 'write "blocked (BL-n)" with the ids of the rows it waits on';
const BLOCKED_REST_HINT = (rest) => `${BLOCKED_HINT}, or "blocked (${rest})" if that says what it waits on`;
const FIRST_WORD_FAIL = [
  ["ready, once X", "ready,", READY_HINT("once X")],
  ["done, merged in #1", "done,", DONE_HINT("merged in #1")],
  ["done;", "done;", 'write "done"'],
  ["blocked:", "blocked:", BLOCKED_HINT],
  ["done/x", "done/x", DONE_HINT("x")],
  ["done\u200b", "done\u200b", 'write "done"'],
  ["needs-decision, founder call", "needs-decision,", 'write "needs-decision (founder call)"'],
  ["in-review: (PR #9)", "in-review:", 'write "in-review (PR #9)"'],
  ["blocked: legal sign-off", "blocked:", BLOCKED_REST_HINT("legal sign-off")],
];
const FIRST_WORD_PASS = [
  ["ready (after BL-1)", "ready"],
  ["done", "done"],
  ["partly done (x)", "partly"],
  ["Partly done", "partly"],
  ["partly done, website left", "partly"],
  ["blocked (BL-2)", "blocked"],
  ["needs-founder", "needs-founder"],
  ["done(x)", "done"],
];

test("BL-2277: a listed Status value with punctuation glued on fails, naming what the dispatcher reads and what to write", () => {
  const rows = FIRST_WORD_FAIL.map(([s], i) => row(`BL-${960 + i}`, s));
  const tasks = parseBacklog(["## M1", ...rows].join("\n"));
  // What the dispatcher reads is unchanged: the glued punctuation stays in task.status.
  assert.deepEqual(tasks.map((t) => t.status), FIRST_WORD_FAIL.map(([, read]) => read));
  // statusValue still names the listed value, which is why the vocabulary check alone let these through.
  assert.deepEqual(tasks.map((t) => t.statusValue), ["ready", "done", "done", "blocked", "done", "done", "needs-decision", "in-review", "blocked"]);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  assert.equal(eligibility(byId.get("BL-960"), byId).ok, false, "the dispatcher skips \"ready, once X\"");

  const errs = statusErrors(checkWithBacklog(["## M1", ...rows].join("\n")));
  assert.equal(errs.length, FIRST_WORD_FAIL.length, errs.join("\n"));
  FIRST_WORD_FAIL.forEach(([s, , fix], i) => {
    // A character a reader cannot see fails as such (BL-2367), with the same exact rewrite.
    const says = /\u200b/.test(s) ? "has a control, format or invisible character, " : "reads as \".*\" to the dispatcher, ";
    assert.match(errs[i], new RegExp(`^backlog BL-${960 + i} \\(docs/BACKLOG\\.md line \\d+\\): Status ".*" ${says}`));
    assert.ok(errs[i].endsWith(`; ${fix}`), errs[i]);
    assert.ok(/^[\x20-\x7e]*$/.test(errs[i]), `printable ASCII only: ${JSON.stringify(errs[i])}`);
  });
  assert.equal(errs[0], `backlog BL-960 (docs/BACKLOG.md line ${byId.get("BL-960").line}): Status "ready, once X" reads as "ready," to the dispatcher, which skips it; ${READY_HINT("once X")}`);
  assert.match(errs[1], /reads as "done," to the dispatcher, which does not count it done, so rows that depend on it stay blocked/);
  assert.match(errs[5], /Status "done\\u200b" has a control, format or invisible character, so a reader sees a word the dispatcher does not; write "done"$/);
});

test("BL-2277: a listed Status value the dispatcher reads as written passes, multi-word values included", () => {
  const rows = FIRST_WORD_PASS.map(([s], i) => row(`BL-${970 + i}`, s));
  const tasks = parseBacklog(["## M1", ...rows].join("\n"));
  assert.deepEqual(tasks.map((t) => t.status), FIRST_WORD_PASS.map(([, read]) => read));
  const res = checkWithBacklog(["## M1", ...rows].join("\n"));
  assert.deepEqual(statusErrors(res), []);
  assert.deepEqual(statusWarnings(res).filter((x) => !/the row is not in docs\/BACKLOG\.md/.test(x)), []);
});

test("BL-2277: a baselined row the dispatcher misreads warns instead of failing, and its entry is not reported as no longer needed", () => {
  const res = checkWithBacklog(["## M1", row("BL-348", "partly done (x)"), row("BL-2177", "blocked: BL-2216")].join("\n"));
  assert.deepEqual(statusErrors(res), []);
  const w = statusWarnings(res);
  assert.match(w[0], /^backlog BL-348 .*baseline entry no longer needed/);
  assert.match(w[1], /^backlog BL-2177 .*reads as "blocked:" to the dispatcher.*write "blocked \(BL-n\)" with the ids of the rows it waits on, or "blocked \(BL-2216\)" if that says what it waits on \(baselined, BL-2277\); the backlog owner changes it to "blocked \(BL-2216\)"$/);
  assert.doesNotMatch(w[1], /no longer needed/);
});

test("BL-2277: on the develop backlog every row the dispatcher reads is unchanged and none misreads a listed value", () => {
  const tasks = parseBacklog(readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8"));
  for (const t of tasks) {
    if (t.statusText === undefined) continue;
    // task.status is derived exactly as before: the first space- or "("-delimited token, lower-cased.
    assert.equal(t.status, t.statusText.split(/[\s(]/)[0].toLowerCase(), t.id);
    if (t.statusValue) assert.equal(t.status, t.statusValue.split(" ")[0], `${t.id}: ${JSON.stringify(t.statusText)}`);
  }
});

test("BL-2277: every listed value with a comma or semicolon glued on fails unless the dispatcher already reads it right, and its hint follows what the dispatcher does with the value", () => {
  const rows = ["## M1"];
  const cases = [];
  let n = 1000;
  for (const v of libNs.STATUS_VALUES) {
    for (const [s, rest] of [[`${v},`, ""], [`${v};`, ""], [`${v}, once BL-1 is merged`, "once BL-1 is merged"], [`${v}; waits on the founder`, "waits on the founder"]]) {
      cases.push({ v, s, rest, id: `BL-${n}` });
      rows.push(row(`BL-${n++}`, s));
    }
  }
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  const errFor = (id) => errs.find((e) => e.startsWith(`backlog ${id} `));
  for (const { v, s, rest, id } of cases) {
    const e = errFor(id);
    if (v === "partly done") {
      // The dispatcher reads "partly" for every "partly done ..." row, glued punctuation or not,
      // which is the first word of the value: these rows are read right and pass.
      assert.equal(e, undefined, `${JSON.stringify(s)} passes: ${e}`);
      continue;
    }
    assert.ok(e, `${JSON.stringify(s)} fails`);
    let want;
    if (v === "blocked") want = rest ? BLOCKED_REST_HINT(rest) : BLOCKED_HINT;
    else if (!rest) want = `write "${v}"`;
    else if (v === "ready") want = READY_HINT(rest);
    else if (v === "done") want = DONE_HINT(rest);
    else want = `write "${v} (${rest})"`;
    assert.ok(e.endsWith(`; ${want}`), `${e}\n  wanted ...; ${want}`);
    // "ready (<rest>)" would run now and "done (<rest>)" would count as done: never offered.
    assert.ok(!e.includes("ready (once") && !e.includes("ready (waits") && !e.includes("done (once") && !e.includes("done (waits"), e);
  }
  assert.equal(errs.length, cases.filter((c) => c.v !== "partly done").length, errs.join("\n"));
});

// The quoted strings of a "write ..." hint, unescaped, with BL-n replaced by `id`.
function hintOptions(message, id) {
  const m = message.match(/^.*?: Status "(?:[^"\\]|\\.)*" (?:reads as "(?:[^"\\]|\\.)*" to the dispatcher, [^;"]*(?:"[^"]*")?[^;"]*|has a control, format or invisible character, so a reader sees a word the dispatcher does not); (write .*)$/);
  assert.ok(m, `a status message with a hint: ${message}`);
  return [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, q]) => q
    .replace(/\\u([0-9a-f]{4})|\\(["\\])/g, (_, hex, ch) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ch))
    .replaceAll("BL-n", id));
}

test("BL-2277: no hint option makes a row run when its author's value never runs, or count as done unless the author wrote done (lib.mjs eligibility)", () => {
  // What the dispatcher does with each value, as check.mjs asks eligibility(): if lib.mjs changes,
  // this fails first, so the hints are revisited with it.
  assert.deepEqual([...checkNs.RUNS], ["ready", "blocked"]);
  assert.deepEqual([...checkNs.COUNTS_DONE], ["done"]);
  const runs = (v) => v === "ready" || v === "blocked";
  const misreads = (v) => [`${v}, once BL-100 lands`, `${v}; BL-100`, `${v}: waits on BL-100`, `${v}/BL-100`, `${v}?`, `${v}!`, `${v}\u2717`, `${v},`, `${v}\u200b`, `${v}, (BL-100)`];
  let checked = 0;
  for (const v of libNs.STATUS_VALUES) {
    for (const s of misreads(v)) {
      const errs = statusErrors(checkWithBacklog(["## M1", row("BL-500", s)].join("\n")));
      if (v === "partly done") {
        // Read as "partly": passes, unless a character a reader cannot see is in it.
        if (s.includes("\u200b")) assert.match(errs.join("\n"), /^backlog BL-500 .*has a control, format or invisible character/, s);
        else assert.deepEqual(errs, [], s);
        continue;
      }
      assert.equal(errs.length, 1, `${JSON.stringify(s)}: ${errs.join("\n")}`);
      const options = hintOptions(errs[0], "BL-100");
      assert.ok(options.length >= 1, errs[0]);
      // A bare "blocked" has no blockers, so the dispatcher runs it at once: never offered.
      assert.ok(!options.includes("blocked"), errs[0]);
      for (const option of options) {
        for (const depDone of [false, true]) {
          const backlog = [
            "## M1",
            `#### BL-100 The row it waits on\n- Status: ${depDone ? "done" : "ready"}. Mode: agent. Owner: qa. Size: S.\n`,
            row("BL-500", option),
            "#### BL-600 A row that depends on it\n- Status: ready. Mode: agent. Owner: qa. Depends on: BL-500. Size: S.\n",
          ].join("\n");
          const byId = new Map(parseBacklog(backlog).map((t) => [t.id, t]));
          const what = `${JSON.stringify(s)} -> ${JSON.stringify(option)} with BL-100 ${depDone ? "done" : "not done"}`;
          if (!runs(v)) assert.equal(eligibility(byId.get("BL-500"), byId).ok, false, `${what} runs a row its author's ${v} never runs`);
          if (v !== "done") assert.equal(eligibility(byId.get("BL-600"), byId).ok, false, `${what} counts as done for a dependent`);
          // An option that names the row it waits on never runs before that row is done.
          if (option.includes("BL-100") && !depDone) assert.equal(eligibility(byId.get("BL-500"), byId).ok, false, what);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 150, `${checked} options checked`);
});

test("BL-2277: only separators, whitespace, markup or invisible characters after a value get the exact rewrite", () => {
  const exact = ["done;", "done:", "done.", "done/", "done,-", "done**", "done,_", "done`", "done~", "done,\u200b", "done\u2060", "done\ufe0f", "done\u00ad", "ready, ;"];
  const not = [["ready?", READY_HINT("?")], ["blocked?", BLOCKED_REST_HINT("?")], ["done?", DONE_HINT("?")], ["done!", DONE_HINT("!")], ["done\u2717", DONE_HINT("\\u2717")], ["done\u2714\ufe0f", "write the Status in plain text"], ["deferred?", 'write "deferred (?)"']];
  const rows = ["## M1", ...exact.map((s, i) => row(`BL-${700 + i}`, s)), ...not.map(([s], i) => row(`BL-${750 + i}`, s))];
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, exact.length + not.length, errs.join("\n"));
  exact.forEach((s, i) => assert.ok(errs[i].endsWith(`; write "${s.slice(0, s.startsWith("ready") ? 5 : 4)}"`), errs[i]));
  not.forEach(([, want], i) => assert.ok(errs[exact.length + i].endsWith(`; ${want}`), errs[exact.length + i]));
});

test("BL-2277: a status message echoes at most about 120 characters of a huge Status line, marked as cut", () => {
  const huge = "x".repeat(200 * 1024);
  const rows = ["## M1", row("BL-990", `ready,${huge}`), row("BL-991", `ready, once ${huge}`), row("BL-992", huge), row("BL-993", `someday ${huge}`), row("BL-994", `done, once ${huge}`), row("BL-995", `needs-decision, ${huge}`)];
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, 6, errs.map((e) => e.slice(0, 200)).join("\n"));
  assert.match(errs[4], /or "in-review \(once x+\.\.\.\)" if it waits on a merge or review$/);
  assert.match(errs[5], /; write "needs-decision \(x+\.\.\.\)"$/);
  for (const e of errs) {
    assert.ok(e.length < 500, `${e.length} characters: ${e.slice(0, 200)}`);
    assert.match(e, /x\.\.\."/, "a cut field ends in three dots");
    assert.ok(/^[\x20-\x7e]*$/.test(e), e.slice(0, 200));
  }
});

test("BL-2277: a hint on a 2 MB Status line takes linear time, so one backlog row cannot stall the check", { timeout: 30000 }, () => {
  const lines = (big) => [
    `deferred, x${" ".repeat(big)}y`,
    `deferred, (${"a".repeat(big)}`,
    `done, x${",".repeat(big)}y`,
    `ready, x${"\u200b".repeat(big)}y`,
    `blocked, (${" ".repeat(big)}x`,
  ];
  // 128 KB first: quadratic code fails there in seconds instead of hanging the run on 2 MB.
  [...lines(128 * 1024), ...lines(2 * 1024 * 1024)].forEach((s, i) => {
    const started = performance.now();
    const errs = statusErrors(checkWithBacklog(["## M1", row(`BL-${1900 + i}`, s)].join("\n")));
    const ms = performance.now() - started;
    assert.equal(errs.length, 1, `${i}: ${errs.length} errors`);
    assert.ok(errs[0].length < 500 && /^[\x20-\x7e]*$/.test(errs[0]), errs[0].slice(0, 200));
    // Quadratic matching took about 2.6 s at 64 KB and tens of minutes at 2 MB; linear takes well under a second.
    assert.ok(ms < 2000, `line ${i} took ${Math.round(ms)} ms`);
  });
});

test("BL-2277: a status message shows control and bidi characters only as printable ASCII escapes", () => {
  const nasty = "\u001b[31m\u202eevil\u2069";
  const rows = ["## M1", row("BL-994", `done,${nasty}`), row("BL-995", `done, ${nasty}`), row("BL-996", `${nasty}decided`), row("BL-997", `decided ${nasty}`)];
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, 4, errs.join("\n"));
  for (const e of errs) {
    assert.ok(/^[\x20-\x7e]*$/.test(e), `printable ASCII only: ${JSON.stringify(e)}`);
    assert.ok(e.includes("\\u202e") || e.includes("\\u001b"), `the escapes are visible: ${e}`);
  }
  // Each holds a control or bidi character, so each fails as invisible (BL-2367), and no hint
  // carries those characters into what it says to write.
  assert.match(errs[0], /Status "done,\\u001b\[31m\\u202eevil\\u2069" has a control, format or invisible character, .*; write the Status in plain text$/);
  assert.match(errs[2], /Status "\\u001b\[31m\\u202eevil\\u2069decided" has a control, format or invisible character, .*; write the Status in plain text$/);
});

test("BL-2277: a status message escapes quotes and backslashes, so backlog text cannot forge a hint or an escape", () => {
  const rows = ["## M1", row("BL-980", 'done, write "done"'), row("BL-981", "done, \\u202e"), row("BL-982", 'needs-decision, say "ready" \\ok')];
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, 3, errs.join("\n"));
  // Every double quote the backlog text brought is escaped: the only bare quotes are the message's own.
  for (const e of errs) assert.ok(/^[\x20-\x7e]*$/.test(e), e);
  assert.ok(errs[0].includes('Status "done, write \\u0022done\\u0022" reads as "done,"'), errs[0]);
  assert.deepEqual(hintOptions(errs[0], "BL-100"), ["done", 'in-review (write "done")']);
  // A typed backslash-u shows as \u005cu202e; a real U+202E shows as \u202e.
  assert.ok(errs[1].includes('Status "done, \\u005cu202e"'), errs[1]);
  assert.deepEqual(hintOptions(errs[1], "BL-100"), ["done", "in-review (\\u202e)"]);
  assert.deepEqual(hintOptions(errs[2], "BL-100"), ['needs-decision (say "ready" \\ok)']);
});

test("BL-2277: backlog quotes cannot forge a hint option, even for a reader that splits on every quote without decoding", () => {
  const forged = [
    'deferred; x" if it stays deferred, or "blocked (BL-100.',
    'done, x" if finished, or "ready',
    'needs-decision, a\\" or "ready',
    'ready, x" or "done',
  ];
  const errs = statusErrors(checkWithBacklog(["## M1", ...forged.map((s, i) => row(`BL-${1950 + i}`, s))].join("\n")));
  assert.equal(errs.length, forged.length, errs.join("\n"));
  for (const e of errs) {
    const hintPart = e.slice(e.lastIndexOf("; write ") + 2);
    // Naive reading: every other piece between bare double quotes is an option.
    const naive = hintPart.split('"').filter((_, i) => i % 2 === 1);
    assert.deepEqual(naive, hintOptions(e, "BL-n").map((o) => o.replace(/["\\]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)), e);
  }
  assert.ok(!errs[0].includes('"blocked (BL-100)"'), errs[0]);
});

test("BL-2277: \"blocked (<rest>)\" is not offered when the rest has a parenthesis, which would close the dispatcher's early", () => {
  const rows = ["## M1", row("BL-1960", "ready, BL-100) then BL-200"), row("BL-1961", "blocked, BL-100) then BL-200"), row("BL-1962", "blocked, (BL-100)")];
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, 3, errs.join("\n"));
  assert.ok(errs[0].endsWith('; write "ready" if it is ready now, or "blocked (BL-n)" with the ids of the rows it waits on'), errs[0]);
  assert.ok(errs[1].endsWith(`; ${BLOCKED_HINT}`), errs[1]);
  // An outer parenthesis is dropped first, so "(BL-100)" still gets "blocked (BL-100)".
  assert.ok(errs[2].endsWith(`; ${BLOCKED_REST_HINT("BL-100")}`), errs[2]);
});

test("BL-2277: a cut echo never ends inside an escape (\\u2069 or \\u0022)", () => {
  // Whole escapes and printable characters other than a quote or backslash, then maybe "...".
  const WHOLE = /^(?:[\x20\x21\x23-\x5b\x5d-\x7e]|\\u[0-9a-f]{4})*$/;
  let cutInside = { bidi: 0, quote: 0 };
  // "done," then k x's, then the character to escape, then more x's: one row per k, so the
  // 120-character Status echo and the 40-character "reads as" echo both have their cut land at
  // every offset of the escape. A plain slice would leave "\\u20..." or "\\..." here.
  for (const [kind, ch] of [["bidi", "\u2069"], ["quote", '"']]) {
    for (let k = 25; k <= 120; k++) {
      const text = `done,${"x".repeat(k)}${ch}${"x".repeat(200)}`;
      const [e] = statusErrors(checkWithBacklog(["## M1", row("BL-501", text)].join("\n")));
      // A bidi mark fails as invisible (BL-2367), so only the Status echo is shown.
      const m = e.match(/Status "((?:[^"\\]|\\.)*)" (?:reads as "((?:[^"\\]|\\.)*)" to the dispatcher|has a control, format or invisible character)/);
      assert.ok(m, e);
      for (const [field, max] of m[2] === undefined ? [[m[1], 120]] : [[m[1], 120], [m[2], 40]]) {
        assert.ok(field.endsWith("..."), field);
        assert.ok(field.length <= max, `${field.length} > ${max}`);
        assert.match(field.slice(0, -3), WHOLE, `${kind} k=${k}: ${field}`);
        const esc = 6; // \u2069 or \u0022
        const at = 5 + k; // where the escape starts in the escaped text
        if (at < max - 3 && at + esc > max - 3) {
          cutInside[kind]++;
          assert.equal(field, `done,${"x".repeat(k)}...`, `the cut drops the whole escape: ${field}`);
        }
      }
    }
  }
  // The cut fell inside each kind of escape in some row, so a plain slice would have failed above.
  assert.ok(cutInside.bidi >= 2 && cutInside.quote >= 1, JSON.stringify(cutInside));
});

test("BL-2277: an unlisted status is escaped before it is lower-cased, so a Kelvin sign is not shown as k", () => {
  const errs = statusErrors(checkWithBacklog(["## M1", row("BL-502", "bloc\u212aed (BL-1)"), row("BL-503", "Decided")].join("\n")));
  assert.equal(errs.length, 2, errs.join("\n"));
  // The dispatcher reads "blocked" and could run it once BL-1 is done, so it fails whether or not
  // it is baselined, and the dispatcher holds it meanwhile (BL-2367).
  assert.match(errs[0], /Status "bloc\\u212aed \(BL-1\)" reads as "blocked" to the dispatcher, which can run it, but is not that listed value as written/);
  assert.doesNotMatch(errs[0], /Status "blocked/);
  assert.match(errs[1], /status "decided" is not a listed status value/);
});

// ---------- Status line hardening: linear parsing, fields read only as fields ----------

// lib.mjs's Status line regexes before they were replaced, as an oracle on short lines. They give
// the same results as the hand parsing but are quadratic on long runs of "(" or whitespace.
const OLD_STATUS_RE = /Status:\s*(.+?)\.\s+(?:Mode:|Owner:|Milestone:|Depends on:|Size:|$)/d;
function oldStatusLine(line) {
  const body = line.replace(/^- /, "");
  const status = body.match(OLD_STATUS_RE);
  const statusText = status ? status[1].trim() : (body.match(/Status:\s*([^.]*)/)?.[1] ?? "").trim();
  const paren = statusText.match(/\(([^)]*)\)/);
  let blockers = [];
  if (statusText.split(/[\s(]/)[0].toLowerCase() === "blocked" && paren) {
    const ids = [...paren[1].matchAll(/\bBL-\d{3,4}\b/g)].map((m) => m[0]);
    blockers = ids.length && paren[1].replace(/\bBL-\d{3,4}\b/g, "").replace(/[\s,;&]|and/g, "") === "" ? ids : null;
  }
  const mode = body.match(/Mode:\s*([a-z]+)/i);
  const owner = body.match(/Owner:\s*(.+?)\.(?:\s|$)/);
  const dep = body.match(/Depends on:\s*([^.]+)\./);
  return {
    statusText,
    // Where the Status value ends: the "." after it, or the first "." with no field label after it.
    statusEnd: status ? status.indices[1][1] : body.indexOf("."),
    blockers,
    mode: mode ? mode[1].toLowerCase() : undefined,
    owners: owner ? owner[1].replace(/\s*\([^)]*\)/g, "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [],
    dependsOn: dep ? [...dep[1].matchAll(/\bBL-\d{3,4}\b/g)].map((m) => m[0]) : [],
  };
}
const statusRow = (line) => parseBacklog(`#### BL-001 t\n${line}`)[0];

// The old reading of Mode or Owner, when the line has that label once, after the Status value and
// after a "." and whitespace: the one case where the old first-match-anywhere reading is the field.
function oneField(line, label, statusEnd) {
  const body = line.replace(/^- /, "");
  const at = body.indexOf(label);
  return statusEnd >= 0 && at > statusEnd && at === body.lastIndexOf(label) && /\.\s+$/.test(body.slice(statusEnd, at));
}

test("Status line hardening: on the develop backlog every Status line parses as the old regexes read it", () => {
  const lines = readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8").split("\n").filter((l) => /^- Status:/.test(l));
  assert.ok(lines.length > 1000, `${lines.length} Status lines`);
  let fields = 0;
  for (const line of lines) {
    const old = oldStatusLine(line);
    const t = statusRow(line);
    const what = line.slice(0, 100);
    // Exact for every input: the hand parsing finds what the regexes found.
    assert.equal(t.statusText, old.statusText, what);
    assert.deepEqual(t.blockers, old.blockers, what);
    // Every "Depends on:" counts now, so the ids are never fewer than the old first match's.
    for (const id of old.dependsOn) assert.ok(t.dependsOn.includes(id), `${what}: ${id}`);
    if (line.split("Depends on:").length === 2 && old.dependsOn.length) assert.deepEqual(t.dependsOn, old.dependsOn, what);
    if (oneField(line, "Mode:", old.statusEnd)) assert.equal(t.mode, old.mode, what);
    if (oneField(line, "Owner:", old.statusEnd)) { assert.deepEqual(t.owners, old.owners, what); fields++; }
  }
  assert.ok(fields > 1000, `${fields} lines with one Owner field`);
});

test("Status line hardening: on random short lines the hand parsing matches the old regexes", () => {
  const parts = ["Status:", "Mode:", "Owner:", "Depends on:", "Size:", ".", ". ", " ", "(", ")", "x", "agent", "BL-123", "BL-456", "blocked", "ready", ",", "\t", "\r", "\u{2028}", "\u{a0}", "and"];
  let seed = 2324;
  const pick = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return parts[seed % parts.length]; };
  const gen = (n) => Array.from({ length: n }, pick).join("");
  for (let i = 0; i < 20000; i++) {
    const line = `- Status: ${gen(i % 14)}`;
    const old = oldStatusLine(line);
    const t = statusRow(line);
    assert.equal(t.statusText, old.statusText, JSON.stringify(line));
    assert.deepEqual(t.blockers, old.blockers, JSON.stringify(line));
    for (const id of old.dependsOn) assert.ok(t.dependsOn.includes(id), JSON.stringify(line));
    // A Mode or Owner field right after the Status value, its label nowhere else: read as before.
    const modeLine = `- Status: ready. Mode: ${gen(i % 8).replaceAll("Mode:", "")}`;
    assert.equal(statusRow(modeLine).mode, oldStatusLine(modeLine).mode, JSON.stringify(modeLine));
    const ownerLine = `- Status: ready. Owner: ${gen(i % 12).replaceAll("Owner:", "")}`;
    assert.deepEqual(statusRow(ownerLine).owners, oldStatusLine(ownerLine).owners, JSON.stringify(ownerLine));
  }
});

test("Status line hardening: a hostile Status line parses in linear time, 64 KB first and then 2 MB", { timeout: 120000 }, () => {
  const lines = (big) => [
    `- Status: blocked ${"(".repeat(big)}. Mode: agent. Owner: qa.`,
    `- Status: ${" ".repeat(big)}x`,
    `- Status: ${"Status: ".repeat(big / 8)}`,
    `- Status: ready. Mode: agent. Owner: ${" ".repeat(big)}x`,
    `- Status: ready. Mode: agent. Owner: qa ${"(".repeat(big)}. Size: S.`,
    `- Status: ready. Mode: agent. Owner: qa${" (".repeat(big / 2)}. Size: S.`,
    `- Status: ready. Mode: agent. Owner: ${"Owner: ".repeat(big / 7)}`,
    `- Status: ready. Mode: agent. Depends on: ${" ".repeat(big)}`,
    `- Status: ready. Mode: agent. ${"Depends on: ".repeat(big / 12)}`,
  ];
  // 64 KB first: the old regexes took 0.28 to 2.2 s there, so a quadratic parser fails at once
  // instead of running for minutes on 2 MB. Linear parsing takes about 10 ms at 64 KB and 150 ms at 2 MB; the limits leave room for a slow runner.
  parseBacklog("#### BL-100 warm up\n- Status: ready. Mode: agent. Owner: qa.\n");
  for (const [big, limit] of [[64 * 1024, 300], [2 * 1024 * 1024, 4000]]) {
    lines(big).forEach((line, i) => {
      const started = performance.now();
      const t = statusRow(line);
      const ms = performance.now() - started;
      assert.ok(ms < limit, `line ${i} at ${big} characters took ${Math.round(ms)} ms`);
      assert.ok(t.statusText !== undefined && t.status !== undefined, `line ${i}`);
    });
  }
  // The results are the ones a short line gives.
  const t = statusRow(`- Status: blocked ${"(".repeat(64 * 1024)}. Mode: agent. Owner: qa.`);
  assert.equal(t.status, "blocked");
  assert.deepEqual(t.blockers, []);
  assert.equal(t.mode, "agent");
  assert.deepEqual(t.owners, ["qa"]);
});

test("Status line hardening: a Mode, Owner or Depends on inside the Status never stands in for the field", () => {
  const backlog = [
    "## M1",
    "#### BL-100 The row others wait on\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-101 Mode in the Status hides a human Mode\n- Status: ready (Mode: agent). Mode: human. Owner: qa. Size: S.\n",
    "#### BL-102 Mode only in the Status\n- Status: ready (Mode: agent). Owner: qa. Size: S.\n",
    "#### BL-103 A second Mode field\n- Status: ready (x. Mode: agent y). Mode: human. Owner: qa. Size: S.\n",
    "#### BL-104 Depends on in the Status hides the field\n- Status: ready (Depends on: BL-200). Mode: agent. Owner: qa. Depends on: BL-100. Size: S.\n",
    "#### BL-105 Owner in the Status\n- Status: ready (Owner: data architect). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-106 Depends on with no period after it\n- Status: ready. Mode: agent. Owner: qa. Depends on: BL-100",
    "#### BL-107 A human Mode in the Status, the field says agent\n- Status: ready (Mode: human). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-108 Plain row with a dependency\n- Status: ready. Mode: agent. Owner: qa. Depends on: BL-100. Size: S.\n",
    "#### BL-109 Mode glued to a period is part of the Status value\n- Status: ready.Mode: agent. Owner: qa.\n",
    "#### BL-110 Mode inside the Owner field\n- Status: ready. Owner: qa (Mode: agent). Size: S.\n",
  ].join("\n");
  const run = (text) => {
    const tasks = parseBacklog(text);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    return { byId, ok: (id) => eligibility(byId.get(id), byId).ok };
  };
  const { byId, ok } = run(backlog);
  assert.equal(byId.get("BL-101").mode, "human");
  assert.equal(ok("BL-101"), false, "a Mode inside the Status no longer hides Mode: human");
  assert.equal(byId.get("BL-102").mode, undefined);
  assert.equal(ok("BL-102"), false, "a Mode inside the Status is not a Mode field");
  assert.equal(byId.get("BL-103").mode, "human");
  assert.equal(ok("BL-103"), false, "a row runs only if every Mode field says agent");
  assert.deepEqual(byId.get("BL-104").dependsOn, ["BL-200", "BL-100"]);
  assert.match(eligibility(byId.get("BL-104"), byId).reason, /depends on BL-200, BL-100/);
  assert.deepEqual(byId.get("BL-105").owners, [], "an Owner inside the Status routes the row to no agent");
  assert.deepEqual(byId.get("BL-106").dependsOn, ["BL-100"]);
  assert.equal(ok("BL-106"), false, "the field counts without a period after it");
  assert.equal(byId.get("BL-107").mode, "human");
  assert.equal(ok("BL-107"), false, "a human Mode anywhere on the line holds the row back");
  assert.equal(ok("BL-108"), false);
  assert.equal(byId.get("BL-109").mode, undefined, "a field starts after a period and whitespace");
  assert.equal(byId.get("BL-110").mode, undefined, "a Mode inside another field is not a Mode field");
  // Once BL-100 is done, the rows that only wait on it run; BL-104 still waits on BL-200.
  const after = run(backlog.replace("- Status: ready. Mode: agent. Owner: qa. Size: S.", "- Status: done. Mode: agent. Owner: qa. Size: S."));
  assert.equal(after.ok("BL-108"), true);
  assert.equal(after.ok("BL-106"), true);
  assert.equal(after.ok("BL-104"), false, "BL-200 in the Status still holds the row back");
});

test("Status line hardening: a bare \"blocked\" fails the check, since the dispatcher runs it at once", () => {
  const bare = ["blocked", "Blocked", "blocked and more", "blocked (BL-100", "blocked, see (BL-100"];
  const fine = ["blocked (BL-100)", "blocked (Apple review)", "blocked ()", "blocked (BL-100) and more"];
  const rows = ["## M1", ...bare.map((s, i) => row(`BL-${1100 + i}`, s)), ...fine.map((s, i) => row(`BL-${1200 + i}`, s))];
  // The dispatcher is unchanged: a bare "blocked" has no blockers and runs at once.
  const tasks = parseBacklog(rows.join("\n"));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (let i = 0; i < 4; i++) assert.equal(eligibility(byId.get(`BL-${1100 + i}`), byId).ok, true, bare[i]);
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, bare.length, errs.join("\n")); // "blocked, see (BL-100" fails as a misread "blocked,"
  for (const [i, s] of bare.slice(0, 4).entries()) {
    const e = errs.find((x) => x.startsWith(`backlog BL-${1100 + i} `));
    assert.ok(e, s);
    assert.match(e, /: Status ".*" names no blocker in a parenthesis, so the dispatcher runs it at once; write "blocked \(BL-n\)" with the ids of the rows it waits on/);
  }
  assert.ok(errs[0].endsWith(`; ${BLOCKED_HINT}`), errs[0]);
  assert.ok(errs[2].endsWith(`; ${BLOCKED_REST_HINT("and more")}`), errs[2]);
  assert.ok(errs[3].endsWith(`; ${BLOCKED_HINT}`), errs[3]);
  // A baseline never softens it: a baselined row that runs at once still fails, in any spelling
  // the dispatcher reads as "blocked" (a Kelvin sign lower-cases to "k").
  for (const id of ["BL-348", "BL-2177"]) {
    for (const s of ["blocked", "blocked on BL-2216 being ruled first", "bloc\u212aed"]) {
      const res = checkWithBacklog(["## M1", row(id, s)].join("\n"));
      const e = statusErrors(res);
      assert.equal(e.length, 1, `${id} ${JSON.stringify(s)}: ${e.join("\n")}`);
      assert.match(e[0], new RegExp(`^backlog ${id} .*names no blocker in a parenthesis, so the dispatcher runs it at once`));
    }
  }
});

test("Status line hardening: a line end or a second Status line cannot hide the Status or its fields", () => {
  const rows = [
    "## M1",
    "#### BL-1300 Hidden by U+2028\n- Status: ready \u2028. Mode: human. Owner: qa. Size: S. See: Status: ready. Mode: agent. Owner: evil.\n",
    "#### BL-1301 Hidden by CR\n- Status: blocked (BL-999) \r Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-1302 Two Status lines\n- Status: blocked (BL-999). Mode: agent. Owner: qa. Size: S.\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-1303 Second Mode field in lower case\n- Status: ready. Owner: qa. mode: manual. Mode: agent. Size: S.\n",
    row("BL-1304", "ready"),
  ];
  const tasks = parseBacklog(rows.join("\n"));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  // The real fields before a later "Status:" still count: the row stays human, owned by qa.
  assert.equal(byId.get("BL-1300").mode, "human");
  assert.deepEqual(byId.get("BL-1300").owners, ["qa"]);
  assert.equal(eligibility(byId.get("BL-1300"), byId).ok, false);
  // "mode: manual" is a Mode field, so the row is not agent work.
  assert.equal(byId.get("BL-1303").mode, "manual");
  assert.equal(eligibility(byId.get("BL-1303"), byId).ok, false);
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.equal(errs.length, 3, errs.join("\n"));
  assert.match(errs[0], /^backlog BL-1300 .*a second "Status:", or a control, format, invisible or line separator character/);
  assert.match(errs[1], /^backlog BL-1301 .*a second "Status:", or a control, format, invisible or line separator character/);
  assert.match(errs[2], /^backlog BL-1302 .*has 2 Status lines, and the dispatcher reads only the last; keep one$/);
  // A baseline does not soften these either.
  const res = checkWithBacklog(["## M1", "#### BL-348 Baselined\n- Status: ready \u2028. Mode: human. Owner: qa. Status: ready. Mode: agent.\n"].join("\n"));
  assert.equal(statusErrors(res).length, 1, statusErrors(res).join("\n"));
  // A CRLF line ending alone is not a hidden line end. The heading ends in LF so the row parses.
  const crlf = ["## M1", "#### BL-1305 CRLF", "- Status: ready. Mode: agent. Owner: qa. Size: S.\r", ""].join("\n");
  const crlfTask = parseBacklog(crlf).find((t) => t.id === "BL-1305");
  assert.equal(crlfTask?.statusHidden, false);
  assert.equal(crlfTask.mode, "agent");
  assert.deepEqual(statusErrors(checkWithBacklog(crlf)), []);
});

test("Status line hardening: an invisible character, a stray label or a second Status cannot make a row run", () => {
  const line = (id, rest) => `#### ${id} Asha's row\n- Status: ${rest}\n`;
  const rows = [
    "## M1",
    line("BL-1310", "ready. Size: S.\u200b Mode: human. Mode: agent. Owner: qa."),
    line("BL-1311", "ready. Size: S.\u0085mode: manual. Mode: agent. Owner: qa."),
    line("BL-1312", "ready. Size: S.Mode: human. Mode: agent. Owner: qa."),
    line("BL-1313", "ready. Owner: qa (Mode: human). Mode: agent. Size: S."),
    line("BL-1314", "ready (Owner: founder). Owner: qa. Mode: agent. Size: S."),
    line("BL-1315", "ready. Mode: agent. Owner: qa. Size: S. Status: blocked (BL-500)."),
    line("BL-1316", "ready. Mode: agent.\u2028 Owner: qa. Size: S."),
    line("BL-1317", "ready. Mode: agent. Size: S.\u2060 Owner: evil. Owner: qa."),
    line("BL-1318", "ready. Size: S, mode: human. Mode: agent. Owner: qa."),
    row("BL-1319", "ready"),
  ];
  const tasks = parseBacklog(rows.join("\n"));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const [id, mode] of [["BL-1310", "human"], ["BL-1311", "manual"], ["BL-1312", "human"], ["BL-1313", "human"], ["BL-1318", "human"]]) {
    assert.equal(byId.get(id).mode, mode, id);
    assert.equal(eligibility(byId.get(id), byId).ok, false, id);
  }
  assert.deepEqual(byId.get("BL-1314").owners, []);
  assert.equal(byId.get("BL-1319").mode, "agent");
  assert.deepEqual(byId.get("BL-1319").owners, ["qa"]);
  assert.equal(eligibility(byId.get("BL-1319"), byId).ok, true);
  const errs = statusErrors(checkWithBacklog(rows.join("\n")));
  assert.deepEqual(
    errs.map((e) => e.match(/^backlog (BL-\d+)/)[1]),
    ["BL-1310", "BL-1311", "BL-1315", "BL-1316", "BL-1317"],
    errs.join("\n"),
  );
  for (const e of errs) assert.match(e, /a second "Status:", or a control, format, invisible or line separator character/);
});

test("Status line hardening: an error message is capped at 500 characters", () => {
  const res = checkWithBacklog(["## M1", row("BL-1320", `blocked ${"x".repeat(3000)}`)].join("\n"));
  const errs = statusErrors(res);
  assert.equal(errs.length, 1, errs.join("\n"));
  assert.match(errs[0], /^backlog BL-1320 .*names no blocker/);
  assert.ok(errs[0].length <= 500, `${errs[0].length}`);
});

test("Status line hardening: a backlog heading with a long run of whitespace parses in linear time", { timeout: 30000 }, () => {
  parseBacklog("#### BL-100 warm up\n- Status: ready. Mode: agent.\n");
  for (const [big, limit] of [[64 * 1024, 300], [2 * 1024 * 1024, 4000]]) {
    const heading = `#### BL-100${" ".repeat(big)}x\u2028y`;
    const started = performance.now();
    const tasks = parseBacklog(["## M1", heading, "- Status: ready. Mode: agent. Owner: qa. Size: S."].join("\n"));
    const ms = performance.now() - started;
    assert.equal(tasks.length, 0, "the old regex did not match this heading either");
    assert.ok(ms < limit, `${big} bytes took ${Math.round(ms)} ms`);
  }
  const tasks = parseBacklog(["## M1", "#### BL-101   A title  ", "- Status: ready."].join("\n"));
  assert.equal(tasks[0].title, "A title");
});

test("Status line hardening: a baselined warning is at most 500 characters, keeps its fix and never cuts an escape or leaves a quote open", () => {
  const WHOLE = /^(?:[\x20\x21\x23-\x5b\x5d-\x7e]|\\u[0-9a-f]{4}|")*$/;
  let cut = 0;
  for (const id of ["BL-348", "BL-2177"]) {
    for (let k = 0; k < 12; k++) {
      const statuses = [
        `done, once ${"x".repeat(k)}${"\u{2717}".repeat(200)}`,
        `ready, ${"y".repeat(k)}${'"'.repeat(200)}`,
        `needs-decision, ${"z".repeat(k)}${"\\".repeat(200)}`,
        `deferred, ${"w".repeat(k)}${"\u{00e9}".repeat(200)}`,
      ];
      const res = checkWithBacklog(["## M1", ...statuses.map((s) => row(id, s))].join("\n"));
      assert.deepEqual(statusErrors(res), []);
      const w = statusWarnings(res).filter((x) => !/no longer needed/.test(x));
      assert.equal(w.length, statuses.length, w.join("\n"));
      for (const x of w) {
        assert.ok(x.length <= 500, `${x.length} characters: ${x}`);
        assert.ok(/^[\x20-\x7e]*$/.test(x), x);
        const tail = ` (baselined, BL-2277); the backlog owner changes it to ${checkNs.STATUS_BASELINE.get(id)}`;
        assert.ok(x.endsWith(tail), x);
        const msg = x.slice(0, -tail.length);
        // A cut message ends in "..."; an uncut one ends with a hint, never with "...".
        if (msg.endsWith("...")) cut++;
        assert.match(msg.replace(/\.\.\.$/, ""), WHOLE, x);
        assert.equal(msg.split('"').length % 2, 1, `the quotes in the message pair up: ${x}`);
      }
    }
  }
  assert.ok(cut > 20, `${cut} warnings were cut`);
  // Every escape in a status message sits inside its quotes, so the quote rule alone would drop a
  // cut one; clip() also guards an escape outside quotes.
  for (let n = 1; n <= 12; n++) {
    const s = `${"a".repeat(n)}\\u202e${"b".repeat(20)}`;
    const out = checkNs.clip?.(s, 12);
    assert.ok(out?.endsWith("...") && out.length <= 12, `${n}: ${out}`);
    assert.match(out.slice(0, -3), /^a*(?:\\u202e)?b*$/, `${n}: ${out}`);
  }
});

test("Status line hardening: an invisible character anywhere on an accepted Status line fails, and a held row says why", () => {
  const line = (id, rest) => `#### ${id} Asha's row\n- Status: ${rest}\n`;
  const rows = [
    "## M1",
    // Inside a valid Status value, a reader sees "Mode: human" where the dispatcher sees no Mode.
    line("BL-1400", "ready (Mo\u200bde: human). Mode: agent. Owner: qa. Size: S."),
    // U+034F and U+3164 are default-ignorable but not Cc or Cf.
    line("BL-1401", "ready. Size: S. Mo\u034fde: human. Mode: agent. Owner: qa."),
    line("BL-1402", "ready. Size: S. Mode: agent. Owner: qa. \u3164"),
    line("BL-1403", "done (shipped\u202e). Mode: agent. Owner: qa. Size: S."),
    line("BL-1404", "blocked (Apple review\u2060). Mode: agent. Owner: qa. Size: S."),
    // Held back by a stray label: no error, a warning that says why.
    line("BL-1405", "ready. Size: S, mode: human. Mode: agent. Owner: qa."),
    line("BL-1406", "ready (Owner: founder). Owner: qa. Mode: agent. Size: S."),
    // A tab stays allowed, and a plain row has no warning.
    line("BL-1407", "ready.\tMode: agent. Owner: qa. Size: S."),
    row("BL-1408", "ready"),
  ];
  const tasks = parseBacklog(rows.join("\n"));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  assert.equal(byId.get("BL-1400").statusHidden, false);
  assert.equal(byId.get("BL-1400").statusInvisible, true);
  for (const id of ["BL-1401", "BL-1402"]) assert.equal(byId.get(id).statusHidden, true, id);
  assert.deepEqual(byId.get("BL-1405").heldBy, ["mode"]);
  assert.deepEqual(byId.get("BL-1406").heldBy, ["owner"]);
  assert.deepEqual(byId.get("BL-1407").heldBy, []);
  assert.equal(byId.get("BL-1407").statusInvisible, false);
  const res = checkWithBacklog(rows.join("\n"));
  const errs = statusErrors(res);
  assert.deepEqual(errs.map((e) => e.match(/^backlog (BL-\d+)/)[1]), ["BL-1400", "BL-1401", "BL-1402", "BL-1403", "BL-1404"], errs.join("\n"));
  for (const id of ["BL-1400", "BL-1403", "BL-1404"]) assert.match(errs.find((e) => e.includes(id)), /has a control, format or invisible character, so a reader sees a word the dispatcher does not/);
  assert.match(errs.find((e) => e.includes("BL-1400")), /Mo\\u200bde: human/);
  for (const id of ["BL-1401", "BL-1402"]) assert.match(errs.find((e) => e.includes(id)), /a control, format, invisible or line separator character/);
  for (const e of errs) assert.ok(/^[\x20-\x7e]*$/.test(e) && e.length <= 500, e);
  const warns = statusWarnings(res).filter((w) => !/the row is not in docs\/BACKLOG\.md/.test(w));
  assert.deepEqual(warns, [
    'backlog BL-1405 (docs/BACKLOG.md line 17): a "mode: human" outside the Mode field holds this row back from the dispatcher; put it in the Mode field or remove it',
    'backlog BL-1406 (docs/BACKLOG.md line 20): an "Owner:" outside the Owner field routes this row to no agent; keep one Owner field after the Status value',
  ]);
  // A baseline does not soften the invisible-character error.
  const based = checkWithBacklog(["## M1", line("BL-348", "ready (Mo\u200bde: human). Mode: agent. Owner: qa.")].join("\n"));
  assert.equal(statusErrors(based).length, 1, statusErrors(based).join("\n"));
});

// ---------- BL-2367: the dispatcher and check.mjs agree on which rows can run ----------

test("BL-2367: the dispatcher holds a row whose Status line can be read two ways, and does not count it done", () => {
  const backlog = [
    "## M1",
    "#### BL-100 Done row\n- Status: done. Mode: agent. Owner: qa. Size: S.\n",
    // Each would run if its Status line were taken at face value.
    "#### BL-101 Two Status lines\n- Status: blocked (BL-999). Mode: agent. Owner: qa. Size: S.\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-102 Hidden field\n- Status: ready.\u2028Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-103 Invisible in the value\n- Status: ready (Mo\u200bde: human). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-104 Kelvin sign\n- Status: bloc\u212aed (BL-100). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-105 Kelvin sign and an invisible Mode\n- Status: bloc\u212aed (BL-100). \u200bMode: agent. Owner: qa. Size: S.\n",
    // A "done" a reader cannot trust does not let a dependent run.
    "#### BL-106 Done with an invisible character\n- Status: done (merged\u200b). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-107 Depends on it\n- Status: ready. Mode: agent. Owner: qa. Depends on: BL-106. Size: S.\n",
    "#### BL-108 Plain ready\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-109 Blocked on the done row\n- Status: blocked (BL-100). Mode: agent. Owner: qa. Size: S.\n",
  ].join("\n");
  const tasks = parseBacklog(backlog);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  // Without the guard each of these reads as a status the dispatcher runs.
  for (const id of ["BL-101", "BL-102", "BL-103", "BL-104", "BL-105"]) {
    assert.ok(["ready", "blocked"].includes(byId.get(id).status), `${id} reads as ${byId.get(id).status}`);
  }
  const reason = (id) => eligibility(byId.get(id), byId);
  assert.match(reason("BL-101").reason, /2 Status lines/);
  assert.match(reason("BL-102").reason, /hides or moves a field/);
  // Read as rendered, BL-103's Status says Mode: human, which holds it first (BL-2371).
  assert.match(reason("BL-103").reason, /mode human/);
  assert.match(unreadable(byId.get("BL-103")), /invisible character/);
  assert.match(reason("BL-104").reason, /not a listed value/);
  assert.equal(reason("BL-105").ok, false);
  assert.equal(byId.get("BL-106").status, "done");
  assert.match(reason("BL-107").reason, /depends on BL-106/);
  // Plain rows are unchanged.
  assert.deepEqual(reason("BL-108"), { ok: true });
  assert.deepEqual(reason("BL-109"), { ok: true });
  // queueFor, which dispatch.mjs uses, offers only the plain rows.
  const owners = new Map([["qa", "qa"]]);
  assert.deepEqual(queueFor("qa", tasks, owners, new Set()).map((t) => t.id), ["BL-108", "BL-109"]);
  // The hand-built tasks check.mjs asks eligibility() about carry no statusText and are read as they are.
  assert.deepEqual([...checkNs.RUNS], ["ready", "blocked"]);
  assert.equal(libNs.unreadable({ status: "ready", mode: "agent", dependsOn: [] }), undefined);
});

test("BL-2367: an invisible character or a lookalike runnable value fails even on a baselined row", () => {
  const statuses = [
    "bloc\u212aed (BL-2216)", // reads as "blocked"; a Kelvin sign is no listed value
    "bloc\u212aed (BL-2216). \u200bMode", // the same, with an invisible character before a Mode
    "decided\u200b", // unlisted, with an invisible character
    "partly done\u200b (x)", // listed, never run, with an invisible character
  ];
  for (const s of statuses) {
    for (const id of ["BL-348", "BL-2177", "BL-777"]) {
      const res = checkWithBacklog(["## M1", row(id, s)].join("\n"));
      const errs = statusErrors(res).filter((e) => e.startsWith(`backlog ${id} `));
      assert.equal(errs.length, 1, `${id} ${JSON.stringify(s)}: ${errs.join("\n")}`);
      assert.match(errs[0], /has a control, format or invisible character|reads as "blocked" to the dispatcher, which can run it/);
      assert.ok(/^[\x20-\x7e]*$/.test(errs[0]), errs[0]);
      assert.ok(!statusWarnings(res).some((w) => w.startsWith(`backlog ${id} `) && !/no longer needed/.test(w)), "no baselined warning instead");
    }
  }
});

test("BL-2367: every row the dispatcher could run is a row check.mjs reads as a listed value, baselined or not", () => {
  // Lookalikes that lower-case to ASCII, invisible characters and glued punctuation, around every value.
  const twists = (v) => [v, `${v}.`, `${v},`, `${v}\u200b`, `\u200b${v}`, v.replace("k", "\u212a"), v.toUpperCase(), `${v} (BL-100)`, `${v.replace("k", "\u212a")} (BL-100)`, `${v} (BL-100\u200b)`, `${v} (Mo\u200bde: human)`];
  let n = 0;
  for (const v of libNs.STATUS_VALUES) {
    for (const s of twists(v)) {
      for (const id of ["BL-348", "BL-555"]) {
        const backlog = ["## M1", "#### BL-100 Done\n- Status: done. Mode: agent. Owner: qa. Size: S.\n", row(id, s)].join("\n");
        const tasks = parseBacklog(backlog);
        const byId = new Map(tasks.map((t) => [t.id, t]));
        const runs = eligibility(byId.get(id), byId).ok;
        const res = checkWithBacklog(backlog);
        const errs = statusErrors(res).filter((e) => e.startsWith(`backlog ${id} `));
        // Either check.mjs fails the row, or it reads the row as the listed value the dispatcher runs.
        if (runs && !errs.length) {
          const t = byId.get(id);
          assert.equal(t.statusValue?.split(" ")[0], t.status, `${id} ${JSON.stringify(s)} runs as ${t.status} but reads as ${t.statusValue}`);
          assert.ok(!t.statusInvisible, `${id} ${JSON.stringify(s)}`);
        }
        // And a baselined row check.mjs only warns about never runs.
        const warned = statusWarnings(res).some((w) => w.startsWith(`backlog ${id} `) && /\(baselined, BL-2277\)/.test(w));
        if (runs) assert.ok(!warned, `${id} ${JSON.stringify(s)} runs though check.mjs only warns`);
        n++;
      }
    }
  }
  assert.ok(n > 200, `${n} rows checked`);
});


// ---------- BL-2371: Status and Mode lines cannot hide a runnable row ----------

test("BL-2371: a character outside plain ASCII on the Status line of a row that runs or counts done holds it and fails the check", () => {
  // Each reads to a person as a held row ("Mode: human"), and each ran before: the label or the
  // gap is a lookalike, a blank that shows as a space or a combining mark.
  const disguised = [
    "ready (Mo\u{1d159}de: human)",
    "ready (Mo\u2800de: human)",
    "ready (M\u043ede: human)",
    "ready (Mode\u0336: human)",
    "ready (Mod\u0435: human)",
  ];
  const second = "#### BL-205 A second Mode with a Cyrillic o\n- Status: ready. Mode: agent. M\u043ede: human. Owner: qa. Size: S.\n";
  const backlog = ["## M1", ...disguised.map((s, i) => row(`BL-${200 + i}`, s)), second,
    "#### BL-210 Done with a lookalike\n- Status: done (m\u0435rged). Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-211 Depends on it\n- Status: ready. Mode: agent. Owner: qa. Depends on: BL-210. Size: S.\n",
    "#### BL-212 Plain\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    // Rows the dispatcher never runs keep the older messages: no new error for them.
    "#### BL-213 Deferred with a mark\n- Status: deferred (\u2717). Mode: agent. Owner: qa. Size: S.\n",
  ].join("\n");
  const tasks = parseBacklog(backlog);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const id of ["BL-200", "BL-201", "BL-202", "BL-203", "BL-204", "BL-205"]) {
    const t = byId.get(id);
    assert.equal(t.status, "ready", id);
    assert.equal(t.mode, "agent", `${id}: the parser reads agent`);
    assert.match(eligibility(t, byId).reason ?? "", /not plain ASCII/, id);
  }
  assert.match(eligibility(byId.get("BL-211"), byId).reason, /depends on BL-210/);
  assert.deepEqual(eligibility(byId.get("BL-212"), byId), { ok: true });
  const errs = statusErrors(checkWithBacklog(backlog));
  for (const id of ["BL-200", "BL-201", "BL-202", "BL-203", "BL-204", "BL-205", "BL-210"]) {
    const e = errs.filter((x) => x.startsWith(`backlog ${id} `));
    assert.equal(e.length, 1, `${id}: ${errs.join("\n")}`);
    assert.match(e[0], /character outside plain ASCII .*; write the Status line in plain ASCII$/);
    assert.ok(/^[\x20-\x7e]*$/.test(e[0]), e[0]);
  }
  assert.ok(!errs.some((x) => /^backlog BL-21[23] /.test(x)), errs.join("\n"));
  // Baselined or not.
  for (const id of ["BL-348", "BL-2177"]) {
    const res = checkWithBacklog(["## M1", row(id, "ready (Mo\u2800de: human)")].join("\n"));
    assert.equal(statusErrors(res).filter((x) => x.startsWith(`backlog ${id} `)).length, 1, id);
  }
});

test("BL-2371: a line a reader takes for a Status or Mode line but the parser ignores holds the row and fails the check", () => {
  const real = "- Status: ready. Mode: agent. Owner: qa. Size: S.";
  const fakes = [
    "-  Status: needs-decision.",
    "- status: needs-decision.",
    "* Status: needs-decision.",
    "+ Status: needs-decision.",
    "- **Status:** needs-decision.",
    "- __Status__: needs-decision.",
    "-\u00a0Status: needs-decision.",
    "- Sta\u200btus: needs-decision.",
    "- St\u0430tus: needs-decision.",
    "- Status\uff1a needs-decision.",
    "Status: needs-decision.",
    "  - Status: needs-decision.",
    "> Status: needs-decision.",
    // Shapes a security review found past the first matcher.
    "1. Status: needs-decision.",
    "1) Status: needs-decision.",
    "- [ ] Status: needs-decision.",
    "- <b>Status</b>: needs-decision.",
    "- Status\\: needs-decision.",
    "- St&#97;tus: needs-decision.",
    "- Status&#58; needs-decision.",
    "- Status\ua4fd needs-decision.",
    "- Status\u205a needs-decision.",
    "- Status\ufe30 needs-decision.",
    "- Status\u0903 needs-decision.",
    "| Status | needs-decision |",
    "- Status (founder): needs-decision.",
    `${" ".repeat(12)}- Status: needs-decision.`,
    "- \uff33tatus: needs-decision.",
    "- St\u00e4tus: needs-decision.",
    "- Stat\u03c5s: needs-decision.",
    "- St4tus: needs-decision.",
    "- M0de: human.",
    "- M\u043ede: human.",
    "- \u0405\u0442\u0430\u0442\u03c5\u0455: needs-decision.",
    "- \u041c\u043e\u0501\u0435: human.",
    "<p>- Status: needs-decision.",
    // Shapes a second pair of reviews found: entities, links, long tags, non-ASCII bullets.
    "&nbsp;Status: needs-decision.",
    "&#32;Status: needs-decision.",
    "&Tab;Status: needs-decision.",
    "&ensp;Status: needs-decision.",
    "&ZeroWidthSpace;Status: needs-decision.",
    "&#45; Status: needs-decision.",
    "&#x2D; Status: needs-decision.",
    "[Status](#x): needs-decision.",
    "- **[Status](#x)**: needs-decision.",
    "![Status](x): needs-decision.",
    "<span style=\"color:red;font-weight:bold\">Status</span>: needs-decision.",
    `<!-- ${"x".repeat(60)} -->- Status: needs-decision.`,
    "<!-- a > b -->Status: needs-decision.",
    "\u2022 Status: needs-decision.",
    "\u2013 Status: needs-decision.",
    "\u2014 Status: needs-decision.",
    "\u2212 Status: needs-decision.",
    "\u00b7 Status: needs-decision.",
    "\u25aa Status: needs-decision.",
    "\uff0d Status: needs-decision.",
    "\ud83d\udccc Status: needs-decision.",
    "\u2800Status: needs-decision.",
    "a. Status: needs-decision.",
    "- Sta**tus**: needs-decision.",
    "- M\u03bfde: human.",
  ];
  fakes.forEach((fake, i) => {
    // A blank line after the real Status line: a fake right under it continues the Status line's
    // item, which holds the row for that reason instead (tested below).
    for (const order of [[real, "", fake], [fake, real]]) {
      const id = `BL-${300 + i}`;
      const backlog = ["## M1", `#### ${id} A row`, ...order, ""].join("\n");
      const tasks = parseBacklog(backlog);
      const byId = new Map(tasks.map((t) => [t.id, t]));
      const t = byId.get(id);
      assert.equal(t.statusLines, 1, `${JSON.stringify(fake)} is not read as a Status line`);
      assert.equal(t.status, "ready");
      assert.match(eligibility(t, byId).reason ?? "", /reads as a Status or Mode line/, JSON.stringify(fake));
      const errs = statusErrors(checkWithBacklog(backlog));
      assert.equal(errs.length, 1, `${JSON.stringify(fake)}: ${errs.join("\n")}`);
      assert.match(errs[0], /a reader takes for a Status or Mode line but the dispatcher ignores/);
    }
  });
  // Lines that only mention a status, and field lines of other labels, are not Status lines.
  const fine = [
    "- Why: the status: field moves", "- Done when: Status: shows", "- Statusline: on", "- Notes: see status", "- Owner: qa", "- Size: S",
    "- Stores: two", "- Static: yes", "- Note: see `&nbsp;` and `<br>` in code", "- R&D and B&P notices", "- 2026: a year", "- Model: small", "- Modes: two", "1. Step one", "- [ ] Check it", "| Size | S |", "- $5 budget", "- @qa: ping", "- C++: no", "- Stat: one", "- Notes: `\\n` and `<x>` in code", "- a <= b, x > y", "- 10:30: sync at 10:30:00", "- Notes: `:warning:` in code", "- Price: $4.99 for $app_version", "- Notes: `Button$` and `$HOME` in code", "- $5 to $10",
  ];
  const backlog = ["## M1", "#### BL-399 A row", real, ...fine, ""].join("\n");
  const byId = new Map(parseBacklog(backlog).map((t) => [t.id, t]));
  assert.deepEqual(eligibility(byId.get("BL-399"), byId), { ok: true });
  assert.deepEqual(statusErrors(checkWithBacklog(backlog)), []);
  // Any other line that is not plain text holds a row that would run, and fails the check.
  for (const [i, other] of ["- Caf\u00e9: notes", "- Size: S.<br>Mode: human", "- Size: S.<BR/>Status: blocked (founder)", "- Notes: x</li><li>Status: blocked", "- Owner: qa.<!-- hidden -->", "- See &#45; this", "- See &nbsp this", "- See &rarr; that", `${real}<br>**Status**: blocked (founder)`.replace(real, "- Notes: a"), "- [x] Status: blocked (founder)", "- [X] St\u0430tus: blocked", "- \u1d0d\u1d0f\u1d05\u1d07: human", "\ua4df\ua4f3\ua4d3\ua4f0: human", "- \ua731\u1d1b\u1d00\u1d1b\u1d1c\ua731: blocked",
    // Backticks that do not pair as code spans, so the markup between them renders.
    "- Notes: see \\`<br>- Mode: human `", "- Notes: see ```x<br>- Mode: human `", "<a title=\"`\"><br>- Mode: human <a title=\"`\">",
    "- Note: x.<span title='`'></span><br><span title='`'></span>Status: blocked (needs founder).", "- Notes: `` x `<br>``Status: blocked ``",
    // Other HTML block tags.
    "- Note: x<figure>Status: blocked (needs founder).</figure>", "- Note: x<figcaption>Mode: human</figcaption>", "- Note: <style>x</style>", "- Note: <script>x</script>",
    // A tag, link or definition whose source holds a backtick, a bracket or a ">" a reader never sees.
    "- Note: see <a t=\">\" u=\"`\"><br>Status: blocked (founder). ` end.", "- Note: [spec](x \"`\")<br>Status: blocked `x`",
    "- Note: [a](<`>) <br>Mode: human `x`", "- Note: <? > `?><br>Status: blocked `x`", "- Note: <![CDATA[ > ` ]]><br>Status: blocked `x`",
    "- [](a(b))Status: blocked (BL-999).", "- [](x (t))Status: blocked", "- [][a]Status: blocked", "[a]: #x",
    "- <span title=\"a>b\"></span>Status: blocked", "- <span title=\"<\"></span>Mode: human", "- ![](a(b))Status: blocked", "- <http://x>Status",
    // A bare tag that is a real element, and a backtick left open for the next line.
    "*<ruby><rp>x*Status: blocked by BL-101", "*<rp>x*Mode: human", "- <svg>Note <b>Status: human", "<rp>", "- `",
    // A backslash escape, and a line that can open a raw HTML block or a fenced code block.
    "- Notes: x. Mode\\: human", "- Notes: BL\\-200", "<placeholder>", "- <x>", "  > 1. <name> y", "~~~", "~~~ js", "````", "> ```"].entries()) {
    const id = `BL-${380 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, other, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, other);
    assert.equal(statusErrors(checkWithBacklog(text)).length, 1, other);
  }
  // Code spans stay exempt where backticks pair plainly, as on develop.
  const spans = ["## M1", "#### BL-393 A row", real, "- Notes: `<br>`, `&nbsp;`, `<!-- founder -->` and `<name>` in code; From <name>, <x.y.z>, p50 <= 1.2 s, a < b", ""].join("\n");
  const sm = new Map(parseBacklog(spans).map((t) => [t.id, t]));
  assert.deepEqual(eligibility(sm.get("BL-393"), sm), { ok: true });
  assert.deepEqual(statusErrors(checkWithBacklog(spans)), []);
  // Two such lines are counted, and the message says so.
  const two = ["## M1", "#### BL-394 A row", real, "- a<br>b", "- c<br>d", ""].join("\n");
  assert.match(statusErrors(checkWithBacklog(two))[0], /has 2 lines that are not plain text/);
  // A backtick left open pairs with the next line's, so the open line itself is held.
  const across = ["## M1", "#### BL-395 A row", real, "- `", "`<!-- >` x", "Note -->Status: human", ""].join("\n");
  const am = new Map(parseBacklog(across).map((t) => [t.id, t]));
  assert.equal(eligibility(am.get("BL-395"), am).ok, false);
  // A struck-out first word hides nothing: the label after it counts.
  const struck = ["## M1", "#### BL-396 A row", real, "- ~~Note~~ Status: human", ""].join("\n");
  const km = new Map(parseBacklog(struck).map((t) => [t.id, t]));
  assert.match(eligibility(km.get("BL-396"), km).reason, /reads as a Status or Mode line/);
  // A code span that runs across two lines can hide markup on the second: once a line's backticks
  // may pair across lines, every later line of the row is checked whole.
  for (const [i, pair] of [
    ["- Notes: the old ```fence` syntax", "is gone` <br>Status: blocked (BL-999), waiting on the founder. `"],
    ["- Notes: escape \\` as `x", "y` <br>Mode: human. `"],
  ].entries()) {
    const id = `BL-${397 - 10 * i}`;
    const text = ["## M1", `#### ${id} A row`, real, ...pair, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, pair[1]);
    assert.equal(statusErrors(checkWithBacklog(text)).length, 1, pair[1]);
  }
  // The Status line is read as rendered too: markup inside "Mode" or a second "Status" counts.
  for (const [i, [line, why]] of [
    ["- Status: ready (Mo<x>de: human). Mode: agent. Owner: qa. Size: S.", /mode human/],
    ["- Status: ready (Mo**de**: human). Mode: agent. Owner: qa. Size: S.", /mode human/],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. St<x>atus: blocked (BL-999).", /hides or moves a field/],
  ].entries()) {
    const id = `BL-${376 + i}`;
    const text = ["## M1", `#### ${id} A row`, line, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.match(eligibility(m.get(id), m).reason, why, line);
    // A second Status fails the check; a stray Mode holds the row and check.mjs warns why.
    const res = checkWithBacklog(text);
    const notes = [...statusErrors(res), ...statusWarnings(res)].filter((x) => x.startsWith(`backlog ${id} `));
    assert.equal(notes.length, 1, line);
  }
  // Escapes, formatted ids and a blank before the colon on the Status line (BL-100 is done).
  const done = "#### BL-100 Done\n- Status: done. Mode: agent. Owner: qa. Size: S.\n\n#### BL-200 Open\n- Status: ready. Mode: human. Owner: qa. Size: S.\n";
  for (const [i, [line, why]] of [
    ["- Status: ready (Mode\\: human). Mode: agent. Owner: qa. Size: S.", /mode human/],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Status\\: blocked (BL-200).", /hides or moves a field/],
    ["- Status: blocked (BL-100) (BL-*200*). Mode: agent. Owner: qa. Size: S.", /BL-200/],
    ["- Status: blocked (BL-100) (BL\\-200). Mode: agent. Owner: qa. Size: S.", /./],
    ["- Status: ready. Mode: agent. Owner: qa. Depends  on: BL-*200*. Size: S.", /BL-200/],
    ["- Status: ready (Mode : human). Mode: agent. Owner: qa. Size: S.", /mode human/],
  ].entries()) {
    const id = `BL-${360 + i}`;
    const text = ["## M1", done, `#### ${id} A row`, line, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    const r = eligibility(m.get(id), m);
    assert.equal(r.ok, false, line);
    assert.match(r.reason, why, line);
  }
  // A lone tag after a blank line opens a raw HTML block, where backticks are not code spans.
  const block = ["## M1", "#### BL-358 A row", "- Satisfies: none.", "", "<placeholder>", "`<!-- >`", real, "`-->`", "`&#00000083;tatus: blocked (needs-founder). Mode: human.`", ""].join("\n");
  const blm = new Map(parseBacklog(block).map((t) => [t.id, t]));
  assert.equal(eligibility(blm.get("BL-358"), blm).ok, false);
  assert.equal(statusErrors(checkWithBacklog(block)).length, 1);
  // A Status line that runs onto the next line is one item to a reader; the parser reads one
  // line, so the row is held, and the Depends label is read in any case and with any blanks.
  for (const [i, lines] of [
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends on:", "  BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Mode", "  : human."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S.", "Status: blocked (BL-200)."],
    // Lines that look like a new block but cannot interrupt a paragraph.
    ["- Status: ready. Mode: agent. Owner: qa. Size: S.", "#Depends on: BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends on:", "####### BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S.", "| Depends on | BL-200 |"],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends on:", "|"],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S.", "  2) Depends on: BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends on:", "-"],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. depends on: BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends on : BL-200."],
    ["- Status: ready. Mode: agent. Owner: qa. Size: S. Depends On: BL-200."],
  ].entries()) {
    const id = `BL-${350 + i}`;
    const text = ["## M1", done, `#### ${id} A row`, ...lines, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    const r = eligibility(m.get(id), m);
    assert.equal(r.ok, false, lines.join(" / "));
    // A wrapped line that itself reads as a Status line is reported as that, the more precise reason.
    assert.match(r.reason, lines.length > 1 ? /runs onto the next line|reads as a Status or Mode line/ : /BL-200/, lines.join(" / "));
    if (lines.length > 1) assert.equal(statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `)).length, 1);
  }
  // A new item, an item numbered 1, a heading, a quote or a blank line does not continue it.
  const after = ["## M1", "#### BL-349 A row", real, "* Note: x", "1. Step", "### Notes", "", "  more text", ""].join("\n");
  const afm = new Map(parseBacklog(after).map((t) => [t.id, t]));
  assert.deepEqual(eligibility(afm.get("BL-349"), afm), { ok: true });
  // A quote does not continue the Status line, but a quote line is never plain: its paragraph
  // runs on through later ">" lines and lazy lines, so it holds the row on its own.
  const quoted = ["## M1", "#### BL-348 A row", real, "> quoted", ""].join("\n");
  const qm = new Map(parseBacklog(quoted).map((t) => [t.id, t]));
  assert.match(eligibility(qm.get("BL-348"), qm).reason, /not plain text/);
  // Text between "<" and ">" or between tildes may still show (GFM strikes only some tilde runs,
  // and "< human >" is plain text), so a line is also read with only the markers dropped.
  for (const [i, [other, why]] of [
    ["- Mode: agent < human only >", /mode/],
    ["- Mode: agent ~ then human: the founder signs off first ~", /mode/],
    ["- Mode: agent ~~ human only ~~", /mode/],
    ["- ~ Status: blocked (BL-200), about ~2 days", /reads as a Status or Mode line/],
    ["- ~ Mode: human (the founder records it; ~5 min).", /mode/],
  ].entries()) {
    const id = `BL-${340 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, other, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    const r = eligibility(m.get(id), m);
    assert.equal(r.ok, false, other);
    assert.match(r.reason, why, other);
  }
  // An entity inside a code span still decodes to a reader as itself, so the second reading runs
  // on any line with "&" too, and an emoji shortcode reads as a picture.
  for (const [i, other] of [
    "- Mode: agent `&#126;&#126;` human only `&#126;&#126;`",
    "- `&lt;` Status: blocked (BL-200) `&gt;`",
    "- `&#93;(` Mode: human `)`",
    "- :warning: Mode: human",
    "- :m:ode: human",
    // Shortcodes are refused, so a label between colons is held too.
    "- :Status: blocked (BL-200). Mode: human.",
    "- :Mode: human",
    "- Mode: agent :human:",
    "- M:o2:de: human",
    "- St:a:tus: blocked (founder)",
    "- Status: ready (:m:ode: human). Mode: agent. Owner: qa. Size: S.",
  ].entries()) {
    const id = `BL-${330 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, other, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, other);
  }
  // GitHub renders inline and display math, which can show a label the dispatcher never reads.
  for (const [i, other] of [
    "- $\\text{Mode: human}$",
    "- $`\\text{Mode: human}`$",
    "- $\\text{Status: blocked (BL-200)}$",
    "- Note $x. Mode: human y$",
    "- $$",
    "- Status: ready. Mode: agent. Owner: qa. Size: S. $\\phantom{x}$ $\\text{Mo}\\text{de: human}$",
  ].entries()) {
    const id = `BL-${310 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, other, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, other);
    assert.equal(statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `)).length, 1, other);
  }
  // GFM pairs tildes and GitHub pairs math "$" across the lines of a paragraph, as code spans are.
  for (const [i, lines] of [
    ["- ~~x", "  y~~ Mode: human"],
    ["- Mode: ~~agent", "  x~~ human"],
    ["- ~x", "y~ Status: blocked (BL-200)"],
    ["- ${\\text{Mode: human}", "}$"],
    ["- ${\\text{Status: blocked (BL-200)}", "  }$"],
    ["- Note $x", "  Mode: human y$"],
    ["- ${\\text{Mode: human}}`$`"],
    ["- `$`{\\text{Mode: human}}$"],
    ["- $ \\text{Mode: human} $"],
    ["", "> ${\\text{Mode: human}", "> }$"],
    ["", ">${\\text{Status: blocked (BL-200)}", ">}$"],
    ["", "> - ${\\text{Mode: human}", "> }$"],
    ["- note", "  > > ${\\text{Mode: human}", "  > > }$"],
    // Lazy lines with no ">" stay in the quoted paragraph.
    ["", "> Owner: qa.  ", "${\\text{Mode: human}", "> \\quad", "}$"],
    ["", "> - Owner: qa.", "${\\text{Mode: human}", ">   x", "}$"],
    // A Mode line that runs onto the next line reads as one field.
    ["- Mode: agent", "  (human only)"],
    ["- Mode: agent", "human only"],
    ["- Mode: agent", "  - human only"],
    ["- Mode: agent", "\thuman"],
    // A line nested under the field after a blank line is still in its list item.
    ["- Mode: agent", "", "  (human only)"],
    ["1. Mode: agent", "", "   (human only)"],
    ["- Mode: agent", "", "", "      human only"],
    ["- Mode: agent", "", "\t(human only)"],
  ].entries()) {
    const id = `BL-${300 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, ...lines, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, lines.join(" / "));
    assert.equal(statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `)).length, 1, lines.join(" / "));
  }
  // The Status line with a line nested under it, directly or after a blank line.
  for (const [i, lines] of [["", "  (human only)"], ["  - (human only)"], ["", "", " \t(human only)"]].entries()) {
    const id = `BL-${290 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, ...lines, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.match(eligibility(m.get(id), m).reason, /runs onto the next line/, lines.join(" / "));
    assert.equal(statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `)).length, 1, lines.join(" / "));
  }
  // A "$" line that is a paragraph of its own, as on develop, does not hold the row.
  const own = ["## M1", "#### BL-299 A row", real, "- Price: $4.99 a month", "- Notes: none", ""].join("\n");
  const om = new Map(parseBacklog(own).map((t) => [t.id, t]));
  assert.deepEqual(eligibility(om.get("BL-299"), om), { ok: true });
  // A section heading with nothing to see leaves the next lines under the row to a reader.
  for (const [i, heading] of ["## ", "## #", "## <!-- -->", "## &#8203;", "## ![x](blank.png)"].entries()) {
    const id = `BL-${325 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, heading, "- Mode: human.", "- Status: blocked (BL-200).", "## M2", ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.equal(eligibility(m.get(id), m).ok, false, heading);
    assert.equal(statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `)).length, 1, heading);
  }
  // An entity with leading zeros reads as its letter, as a browser shows it.
  const zeros = ["## M1", "#### BL-359 A row", real, "- &#00000083;tatus: blocked", ""].join("\n");
  const zm = new Map(parseBacklog(zeros).map((t) => [t.id, t]));
  assert.match(eligibility(zm.get("BL-359"), zm).reason, /reads as a Status or Mode line/);
  // A symbol in place of a letter of the label is a lookalike, as a digit is.
  for (const [i, other] of ["- $tatus: blocked (BL-999)", "- St@tus: blocked", "- M()de: human"].entries()) {
    const id = `BL-${373 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, other, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.match(eligibility(m.get(id), m).reason, /reads as a Status or Mode line/, other);
    assert.equal(statusErrors(checkWithBacklog(text)).length, 1, other);
  }
  // So does the heading.
  const head = ["## M1", "#### BL-392 A row<br>Status: blocked (founder)", real, ""].join("\n");
  const hm = new Map(parseBacklog(head).map((t) => [t.id, t]));
  assert.equal(eligibility(hm.get("BL-392"), hm).ok, false);
  assert.equal(statusErrors(checkWithBacklog(head)).length, 1);
  // A task box before a Mode line: held, and check.mjs warns why, as for any Mode line.
  const box = ["## M1", "#### BL-391 A row", real, "- [X] **Mode:** human", ""].join("\n");
  const bm = new Map(parseBacklog(box).map((t) => [t.id, t]));
  assert.match(eligibility(bm.get("BL-391"), bm).reason, /mode human/);
  // The Status line's own tail counts too.
  const tail = ["## M1", "#### BL-390 A row", `${real}<br>**Status**: blocked (founder)`, ""].join("\n");
  const tm = new Map(parseBacklog(tail).map((t) => [t.id, t]));
  assert.equal(eligibility(tm.get("BL-390"), tm).ok, false);
  assert.equal(statusErrors(checkWithBacklog(tail)).length, 1);
  // A row with only a lookalike line fails too, though it never runs.
  const lone = ["## M1", "#### BL-398 A row", "- status: ready. Mode: agent. Owner: qa.", ""].join("\n");
  assert.equal(statusErrors(checkWithBacklog(lone)).length, 1);
});

test("BL-2371: a Mode on a line of its own that is not agent holds a row, and check.mjs says why", () => {
  const backlog = [
    "## M1",
    "#### BL-400 Held by its Mode line\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: human\n",
    "#### BL-401 Mode line before the Status line\n- Mode: pair\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-402 Agent on both\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: agent\n",
    // As on develop: fields on lines of their own and none on the Status line never run.
    "#### BL-403 Fields on their own lines\n- Status: ready (x)\n- Mode: agent\n- Owner: qa\n- Size: S\n",
    "#### BL-404 Ordered list\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n1. Mode: human\n",
    "#### BL-405 Tags\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- <b>Mode</b>: human\n",
    "#### BL-406 Entity colon\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode&#58; pair\n",
    "#### BL-407 Markup that keeps agent\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- **Mode:** agent\n",
    "#### BL-408 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: ~~agent~~ human\n",
    "#### BL-409 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: <s>agent</s> human\n",
    "#### BL-410 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n\u2013 Mode: human\n",
    "#### BL-411 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n&#45; Mode: human\n",
    "#### BL-412 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n[Mode](#m): human\n",
    "#### BL-413 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: agent, then human\n",
    "#### BL-414 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: agent (see the notes).\n",
    "#### BL-415 More\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n- Mode: agent.\n",
  ].join("\n");
  const byId = new Map(parseBacklog(backlog).map((t) => [t.id, t]));
  assert.match(eligibility(byId.get("BL-400"), byId).reason, /mode human/);
  assert.match(eligibility(byId.get("BL-401"), byId).reason, /mode pair/);
  assert.deepEqual(eligibility(byId.get("BL-402"), byId), { ok: true });
  assert.equal(eligibility(byId.get("BL-403"), byId).ok, false);
  assert.match(eligibility(byId.get("BL-404"), byId).reason, /mode human/);
  assert.match(eligibility(byId.get("BL-405"), byId).reason, /mode human/);
  assert.match(eligibility(byId.get("BL-406"), byId).reason, /mode pair/);
  assert.deepEqual(eligibility(byId.get("BL-407"), byId), { ok: true });
  assert.match(eligibility(byId.get("BL-408"), byId).reason, /mode human/);
  assert.match(eligibility(byId.get("BL-409"), byId).reason, /mode agent human/);
  for (const id of ["BL-410", "BL-411", "BL-412"]) assert.match(eligibility(byId.get(id), byId).reason, /mode human/, id);
  assert.match(eligibility(byId.get("BL-413"), byId).reason, /mode agent then human/);
  assert.match(eligibility(byId.get("BL-414"), byId).reason, /mode agent see the notes/);
  assert.deepEqual(eligibility(byId.get("BL-415"), byId), { ok: true });
  const res = checkWithBacklog(backlog);
  // Rows whose Mode line is not plain text (a tag, an entity, a link, a tilde, a dash outside ASCII) also fail the check.
  assert.deepEqual(statusErrors(res).map((e) => e.split(" ")[1]).sort(), ["BL-405", "BL-406", "BL-408", "BL-409", "BL-410", "BL-411", "BL-412"]);
  const w = statusWarnings(res);
  assert.ok(w.some((x) => /^backlog BL-400 .*"mode: human" outside the Mode field holds this row back/.test(x)), w.join("\n"));
  assert.ok(w.some((x) => /^backlog BL-401 .*"mode: pair"/.test(x)), w.join("\n"));
});

test("BL-2371: every backlog id in every parenthesis of a blocked Status is a blocker", () => {
  const rows = (status) => [
    "## M1",
    "#### BL-100 One\n- Status: done. Mode: agent. Owner: qa. Size: S.\n",
    "#### BL-999 Two\n- Status: ready. Mode: agent. Owner: qa. Size: S.\n",
    row("BL-500", status),
  ].join("\n");
  const cases = [
    ["blocked (BL-100) (BL-999)", ["BL-100", "BL-999"]],
    ["blocked (BL-100), then (after BL-999)", ["BL-100", "BL-999"]],
    ["blocked (BL-100) (see BL-999", ["BL-100", "BL-999"]],
    ["blocked (BL-100) ((BL-999))", ["BL-100", "BL-999"]],
    ["blocked (BL-100, BL-100) (BL-100)", ["BL-100", "BL-100"]],
  ];
  for (const [status, blockers] of cases) {
    const byId = new Map(parseBacklog(rows(status)).map((t) => [t.id, t]));
    assert.deepEqual(byId.get("BL-500").blockers.filter((v, i, a) => a.indexOf(v) === i), [...new Set(blockers)], status);
    if (blockers.includes("BL-999")) assert.match(eligibility(byId.get("BL-500"), byId).reason, /blocked by BL-999/, status);
  }
  // As before: a later parenthesis with no backlog id adds nothing, and a first one that names
  // anything else never runs.
  const later = new Map(parseBacklog(rows("blocked (BL-100). RULED by council (batch 6)")).map((t) => [t.id, t]));
  assert.deepEqual(later.get("BL-500").blockers, ["BL-100"]);
  assert.deepEqual(eligibility(later.get("BL-500"), later), { ok: true });
  const prose = new Map(parseBacklog(rows("blocked (the founder) (BL-100)")).map((t) => [t.id, t]));
  assert.equal(prose.get("BL-500").blockers, null);
});

test("BL-2371: on the develop backlog no row reads differently, and every new check is linear", { timeout: 30000 }, () => {
  const text = readFileSync(join(ROOT, "docs", "BACKLOG.md"), "utf8");
  const tasks = parseBacklog(text);
  for (const t of tasks) {
    assert.ok(!t.statusLookalikes, `${t.id} has a line read as a lookalike Status line`);
    assert.ok(!t.modeWraps, `${t.id} has a Mode line a reader takes for more than it says`);
    if (["ready", "blocked", "done"].includes(t.status)) assert.notEqual(t.statusPlain, false, t.id);
  }
  const big = 2 * 1024 * 1024;
  const start = Date.now();
  const huge = parseBacklog(["## M1", "#### BL-100 A", `- Status: blocked (BL-101) ${"(".repeat(big)}`, `- ${"*".repeat(big)}Status: x`, `${" ".repeat(40)}${":".repeat(big)}`, `${"- ".repeat(big)}Mode: human`, `- ${"&#".repeat(big)}`, `- St${"&#97;".repeat(big)}`, `${"<!--".repeat(big / 4)}`, `${"](".repeat(big / 2)}`, `${"< a".repeat(big / 3)}`, `${"\u2022".repeat(big)}Status: x`, `- Mode${"\u2022".repeat(big)}human`, `<!--${"x".repeat(big)}`, `<a${"x".repeat(big)}>Status`, `[x](${"y".repeat(big)}`, `${"\u200b".repeat(big)}Status`, `${"1.".repeat(big / 2)} Status`, `- ${"<a`".repeat(big / 3)}`, `- ${"\\`".repeat(big / 2)}<br>`, `- ${"`<br>".repeat(big / 5)}`, `- :${"a".repeat(big)}`, `- Note :${"a".repeat(big)}`, `- $${"a".repeat(big)}`, `- ${"$1 ".repeat(big / 3)}`, `- ${":1".repeat(big / 2)}`, `- ${"~a".repeat(big / 2)}`, `- ${"$ ".repeat(big / 2)}x`, `- ${"${".repeat(big / 2)}`, `${"> ".repeat(big / 2)}$`, `${"- ".repeat(big / 2)}$`, ""].join("\n"));
  assert.deepEqual(huge[0].blockers, ["BL-101"]);
  assert.ok(huge[0].modeLines.includes("human"), String(huge[0].modeLines));
  assert.ok(huge[0].statusLookalikes >= 3, String(huge[0].statusLookalikes));
  // Generous for a busy machine: a quadratic check takes minutes here, not seconds.
  assert.ok(Date.now() - start < 10000, `${Date.now() - start} ms`);
});

test("BL-2389: a Mode line followed by no field, and a field heading after a row, hold the row", { timeout: 30000 }, () => {
  const real = "- Status: ready. Mode: agent. Owner: qa. Size: S.";
  const rowWith = (id, lines, status = real) => ["## M1", `#### ${id} A row`, status, ...lines, ""].join("\n");
  const errorsFor = (id, text) => statusErrors(checkWithBacklog(text)).filter((x) => x.startsWith(`backlog ${id} `));
  // A sibling item with no label, or a paragraph after a blank line, renders right under the Mode.
  for (const [i, lines] of [
    ["- Mode: agent", "- (human only)"],
    ["- Mode: agent", " - (human only)"],
    ["- Mode: agent", "", " - (human only)"],
    ["- Mode: agent", "", "- (human only)"],
    ["- Mode: agent", "", " (human only)"],
    ["- Mode: agent", "", "(human only)"],
    ["- Mode: agent", "* human only"],
    ["- Mode: agent", "1. human only"],
    ["- Mode: agent", "", "---"],
    ["- Mode: agent", "- Owner: qa", "- Mode: agent", "", " (human only)"],
  ].entries()) {
    const id = `BL-${430 + i}`;
    const text = rowWith(id, lines);
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.match(eligibility(m.get(id), m).reason ?? "", /Mode line runs onto the next line or is followed by a line that is not a field/, lines.join(" / "));
    const errs = errorsFor(id, text);
    assert.equal(errs.length, 1, lines.join(" / "));
    assert.match(errs[0], /a Mode line runs onto the next line/, lines.join(" / "));
  }
  // A field item or a heading after the Mode line, or nothing, leaves the row as it was.
  for (const [i, lines] of [
    ["- Mode: agent"],
    ["- Mode: agent", "- Owner: qa", "- Size: S"],
    ["- Mode: agent", "", "- Owner: qa"],
    ["- Mode: agent", " - Owner: qa"],
    ["- Mode: agent", "- **Size:** S"],
    ["- Mode: agent", "* Depends on: BL-200"],
    ["- Mode: agent", "1. Owner: qa"],
    ["- Mode: agent", "", "### Notes"],
    ["- Mode: agent", "- Mode: agent"],
  ].entries()) {
    const id = `BL-${450 + i}`;
    const text = ["## M1", "#### BL-200 Done\n- Status: done. Mode: agent. Owner: qa. Size: S.\n", `#### ${id} A row`, real, ...lines, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.deepEqual(eligibility(m.get(id), m), { ok: true }, lines.join(" / "));
    assert.equal(errorsFor(id, text).length, 0, lines.join(" / "));
  }
  // A Mode line that runs on fails the check whatever the row's status, as a Status line that runs on does.
  for (const [i, status] of ["proposed", "needs-decision (founder)", "in-review (PR #9)", "superseded (BL-200)", "deferred", "done"].entries()) {
    const id = `BL-${470 + i}`;
    const text = rowWith(id, ["- Mode: agent", "  (human only)"], `- Status: ${status}. Mode: agent. Owner: qa. Size: S.`);
    const errs = errorsFor(id, text);
    assert.equal(errs.length, 1, status);
    assert.match(errs[0], /a Mode line runs onto the next line/, status);
  }
  // As does one in a row with no Status line at all.
  const bare = ["## M1", "#### BL-479 A row", "- Mode: agent", "(human only)", ""].join("\n");
  assert.equal(errorsFor("BL-479", bare).length, 1);
  // A section heading right after a row that reads as a Status or Mode field holds the row.
  for (const [i, heading] of ["## Status: blocked (BL-999)", "## **Status**: blocked", "## St@tus: blocked", "## status : done", "##  Status: blocked"].entries()) {
    const id = `BL-${480 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, heading, "#### BL-489 Next section's row", real, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.match(eligibility(m.get(id), m).reason ?? "", /reads as a Status or Mode line/, heading);
    assert.equal(errorsFor(id, text).length, 1, heading);
    assert.deepEqual(eligibility(m.get("BL-489"), m), { ok: true }, heading);
  }
  const mh = ["## M1", "#### BL-486 A row", real, "## Mode: human", ""].join("\n");
  const mm = new Map(parseBacklog(mh).map((t) => [t.id, t]));
  assert.match(eligibility(mm.get("BL-486"), mm).reason, /mode human/);
  // Section titles, as on develop, and a heading that says agent do not.
  for (const [i, heading] of ["## Status at a glance (verified 3 Oct 2026)", "## Status sync of 23 Nov 2026 (BL-1952 to BL-1956; filed by the product agent, docs only)", "## Mode: agent", "## M2. Next: the Status work", "## Notes: Status"].entries()) {
    const id = `BL-${490 + i}`;
    const text = ["## M1", `#### ${id} A row`, real, heading, ""].join("\n");
    const m = new Map(parseBacklog(text).map((t) => [t.id, t]));
    assert.deepEqual(eligibility(m.get(id), m), { ok: true }, heading);
    assert.equal(errorsFor(id, text).length, 0, heading);
  }
  // Linear: long headings and long runs of blank lines after a Mode line.
  const big = 2 * 1024 * 1024;
  const start = Date.now();
  const huge = parseBacklog(["## M1", "#### BL-100 A", real, `## ${" ".repeat(big)}x`, "#### BL-101 B", real, `## ${"x".repeat(big)}`, "#### BL-102 C", real, `## ${":".repeat(big)}`, "#### BL-103 D", real, `## Status${" ".repeat(big)}x`, "#### BL-104 E", real, "- Mode: agent", ..."\n".repeat(big / 4).split(""), " x", ""].join("\n"));
  assert.equal(huge.length, 5);
  assert.ok(huge[4].modeWraps);
  assert.ok(Date.now() - start < 10000, `${Date.now() - start} ms`);
});
