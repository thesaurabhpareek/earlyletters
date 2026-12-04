#!/usr/bin/env node
// Prints the next free backlog, decision, ADR and supabase/APPLY.md file numbers, the next CTO ruling
// (CR) and the next exec ruling for each seat (CPO, CPrivO, CDesO, ...; BL-2276),
// counting develop AND every open PR, so parallel PRs never pick the same id.
//   node scripts/agents/next-id.mjs        -> {"BL":"BL-441","D":"D-100","ADR":"0023","APPLY":"26","CR":"CR-246","CPO":"CPO-106",...}
// To find ids that open PRs already share: node scripts/agents/id-collisions.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadRoster, repoSlug, ghAll } from "./lib.mjs";
import { nextIds } from "./hardening.mjs";
import { nextApplyFile, nextRulingId, EXEC_KINDS, wholeFileReader, openPrTexts, ghText, WHOLE_LIMITS } from "./id-collisions.mjs";

const roster = loadRoster();
const repo = repoSlug(roster);
const read = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), "utf8") : "");
const texts = [read("docs/BACKLOG.md"), read("docs/DECISIONS.md")];
const applyTexts = [read("supabase/APPLY.md")];
// Ruling ids are read only from their own log: RULINGS.md mentions BL and D ids, so it stays out of `texts`.
const CR_FILE = "docs/agents/cto/RULINGS.md";
const EXEC_FILE = "docs/agents/exec/RULINGS.md";
const crTexts = [read(CR_FILE)];
const execTexts = [read(EXEC_FILE)];
const backlogDir = join(ROOT, "docs", "backlog");
if (existsSync(backlogDir)) {
  for (const f of readdirSync(backlogDir, { recursive: true })) if (String(f).endsWith(".md")) texts.push(read(join("docs/backlog", String(f))));
}
const adrFiles = existsSync(join(ROOT, "docs", "adr")) ? readdirSync(join(ROOT, "docs", "adr")) : [];
// GitHub sends no patch for a large file (#2228's 2.2 MB docs/BACKLOG.md); the reader then fetches it whole at the PR
// head (see id-collisions.mjs), so an id that PR holds is never handed out again. A failed read is warned, not hidden.
// Only the head is read: next-id never uses the merge-base copy.
const readHead = wholeFileReader(repo, ghText, WHOLE_LIMITS, { headOnly: true });
let open;
try {
  // No allowFail: a PR list (or a PR's file list) that cannot be read stops next-id. Taking it as empty would hand
  // out an id an open PR already uses.
  open = openPrTexts({
    listPrs: () => ghAll(`/repos/${repo}/pulls?state=open`),
    listFiles: (pr) => ghAll(`/repos/${repo}/pulls/${pr.number}/files?per_page=100`),
    readHead,
    warn: (text) => console.error(text),
  });
} catch (err) {
  console.error(`next-id: could not read the open PRs, so no id is suggested (one an open PR uses could be handed out): ${err.message}`);
  process.exit(2);
}
texts.push(...open.texts);
applyTexts.push(...open.applyTexts);
crTexts.push(...open.crTexts);
execTexts.push(...open.execTexts);
adrFiles.push(...open.adrFiles);
const rulings = { CR: nextRulingId("CR", crTexts), ...Object.fromEntries(EXEC_KINDS.map((k) => [k, nextRulingId(k, execTexts)])) };
console.log(JSON.stringify({ ...nextIds(texts, adrFiles), APPLY: nextApplyFile(applyTexts), ...rulings }));
