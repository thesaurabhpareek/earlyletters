#!/usr/bin/env node
// Prints the next free backlog, decision, ADR and supabase/APPLY.md file numbers, the next CTO ruling
// (CR) and the next exec ruling for each seat (CPO, CPrivO, CDesO, ...; BL-2276),
// counting develop AND every open PR, so parallel PRs never pick the same id.
//   node scripts/agents/next-id.mjs        -> {"BL":"BL-441","D":"D-100","ADR":"0023","APPLY":"26","CR":"CR-246","CPO":"CPO-106",...}
// Exit code: 0 when every open PR and file was counted; 2 when a list or file could not be read (nothing is printed
// then), or when a warning fired: a file or a list (cut at GitHub's cap or by the byte budget) was only partly counted.
// The ids are still printed then, but one of them may already be used by an open PR.
// To find ids that open PRs already share: node scripts/agents/id-collisions.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadRoster, repoSlug } from "./lib.mjs";
import { nextIds } from "./hardening.mjs";
import { nextApplyFile, nextRulingId, EXEC_KINDS, wholeFileReader, openPrTexts, ghText, WHOLE_LIMITS, byteBudget, listAll } from "./id-collisions.mjs";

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
// Only the head is read: next-id never uses the merge-base copy. One byte budget covers the PR list, the file lists and
// the whole-file reads, so a huge list cannot download past it either.
const budget = byteBudget(ghText, WHOLE_LIMITS.bytes);
const readHead = wholeFileReader(repo, ghText, WHOLE_LIMITS, { headOnly: true, budget });
let warnings = 0;
let open;
try {
  // A PR list (or a PR's file list) that cannot be read stops next-id: taking it as empty would hand out an id an open
  // PR already uses. One that may be cut is counted as far as it was read, and warned.
  open = openPrTexts({
    listPrs: () => listAll(budget, `/repos/${repo}/pulls?state=open`),
    listFiles: (pr) => listAll(budget, `/repos/${repo}/pulls/${pr.number}/files`),
    readHead,
    warn: (text) => {
      warnings++;
      console.error(text);
    },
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
if (warnings) {
  console.error(`next-id: exit 2: ${warnings} warning(s) above, so the ids printed may miss one an open PR already uses; check the PRs and files named before taking an id`);
  process.exitCode = 2;
}
