#!/usr/bin/env node
// Lists the numbered ids that open PRs add (decision D-ids, ADR numbers,
// supabase/APPLY.md file numbers, backlog BL-ids, CTO ruling CR-ids, device-plan S1-ids and the exec
// rulings' CPO-, CPrivO-, CDesO- (and other seat) ids) and reports any id that
// two open PRs both add, or that an open PR adds although develop already has it.
// Parallel threads picked these numbers by hand and collided: D-089 onward
// (#108, #122, #128), ADR 0023 (#139, #146, #150), APPLY.md File 26 (#306, #311), and on 8 Nov D-139, CR-48, CR-49 and S1-132.
// BL-2276: one- and three-digit CR ids (CR-1 to CR-9, CR-100 on) and the exec seat ids were not read until then.
//
//   node scripts/agents/id-collisions.mjs                 -> live: develop plus open PRs (GitHub REST)
//   node scripts/agents/id-collisions.mjs --pr N          -> author pre-push check: exit 1 if PR N is in a collision, 2 if none
//                                                            but some of its files went unchecked (default output unchanged)
//   node scripts/agents/id-collisions.mjs --json          -> the same, as JSON
//   node scripts/agents/id-collisions.mjs --ref <ref>     -> compare against <ref> instead of origin/develop
//   node scripts/agents/id-collisions.mjs --all-bases     -> also PRs into main or other branches (noisy)
//   node scripts/agents/id-collisions.mjs --fixture <f>   -> offline, from a JSON file (see id-collisions.fixture.json)
// Exit code: 0 no collisions, 1 collisions found, 2 usage or fetch error (with --pr N, also: a file of PR N went unchecked).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// One kind per exec seat that heads rulings in docs/agents/exec/RULINGS.md ("### CPrivO-12 ..."). The test
// "every exec heading prefix ..." reads that file and fails when a heading uses a prefix missing here, and
// addedIds reports such a heading in an open PR as `unknown`, so a new seat is never skipped silently.
// CBO is a council seat (docs/agents/exec/COUNCIL.md) with no ruling yet; its first one is checked too.
// Each prefix is matched whole, between the heading marks and "-", so CDO never matches CDesO and CPO never CPrivO.
export const EXEC_KINDS = ["CPO", "CPrivO", "CDesO", "CLO", "CCO", "CISO", "CDO", "CMO", "CAIO", "CFO", "CBO"];
export const KINDS = ["D", "ADR", "APPLY", "BL", "CR", "S1", ...EXEC_KINDS];
const FILE_KINDS = KINDS.filter((k) => k !== "ADR");
const CR_FILE = "docs/agents/cto/RULINGS.md";
const EXEC_FILE = "docs/agents/exec/RULINGS.md";

// Which file a kind of id is defined in, and the line shapes that define one.
// A mention elsewhere (for example "see D-104") is a reference, not a definition.
const isBacklog = (p) => p === "docs/BACKLOG.md" || (p.startsWith("docs/backlog/") && p.endsWith(".md"));
const RULES = {
  D: { file: (p) => p === "docs/DECISIONS.md", res: [/^\| *D-(\d{3}) *\|/, /^#{2,4} +D-(\d{3})\b/] },
  // Table row "| 26 | `2026...sql` |" and heading "## File 26:". Old timestamp
  // headings ("## File 20261004000000_x.sql") are not numbers in this sense.
  APPLY: { file: (p) => p === "supabase/APPLY.md", res: [/^\| *(\d{1,3}) *\| *`\d{14}_[^`]*\.sql`/, /^#{2,4} +File (\d{1,3})\b(?!_)/] },
  // CTO ruling headings "### CR-1 ...", "### CR-48 ..." and "### CR-230 ..." (a range heading "### CR-16 to CR-18"
  // defines each id in it). The compliance register's zero-padded "| CR-001 |" rows live in docs/legal and are another
  // family: only RULINGS.md counts, and a ruling id never starts with 0, so a stray "CR-001" there is not read as CR-1.
  CR: {
    file: (p) => p === CR_FILE,
    res: [/^#{2,4} +CR-([1-9]\d{0,2})\b(?!-)/, /^\| *CR-([1-9]\d{0,2}) *\|/],
    range: /^#{2,4} +CR-([1-9]\d{0,2}) to CR-([1-9]\d{0,2})\b/,
  },
  // Device test plan sections "### S1-132 StoreKit robustness ..." (or a row starting "| S1-132 |"). The catalog
  // (docs/qa/release-test-catalog.csv, scripts/qa/release-catalog.rows.mjs) only cites S1 ids in covered_by: mentions.
  S1: { file: (p) => p === "docs/qa/DEVICE_TEST_PLAN.md", res: [/^#{2,4} +S1-(\d{3})\b/, /^\| *S1-(\d{3}) *\|/] },
  BL: { file: isBacklog, res: [/^#{2,4} +BL-(\d{3,4})\b/, /^\| *BL-(\d{3,4}) *\|/] },
  // Exec rulings "### CPO-105 ..." (one to three digits, not zero-padded), in docs/agents/exec/RULINGS.md only.
  ...Object.fromEntries(
    EXEC_KINDS.map((k) => [
      k,
      {
        file: (p) => p === EXEC_FILE,
        res: [new RegExp(`^#{2,4} +${k}-([1-9]\\d{0,2})\\b(?!-)`), new RegExp(`^\\| *${k}-([1-9]\\d{0,2}) *\\|`)],
        range: new RegExp(`^#{2,4} +${k}-([1-9]\\d{0,2}) to (?:${k}-)?([1-9]\\d{0,2})\\b`),
      },
    ]),
  ),
};
// Any C-suite shaped heading in the exec log ("### CXO-1 ..."); one whose prefix is not a kind is reported, not skipped.
const EXEC_HEADING = /^#{2,4} +(C[A-Za-z]{0,6}O)-\d/;
// A joint ruling heads with several ids joined by " / ": "### CDesO-66 / CPrivO-64 BL-777: ..." (PR #2281). Every id in
// that leading list is defined, not only the first, so each seat's next id and collisions see it.
const JOINT_HEADING = /^#{2,4} +((?:[A-Za-z]{1,8}-[1-9]\d{0,2} *\/ *)+[A-Za-z]{1,8}-[1-9]\d{0,2})\b(?!-)/;
// Only the start of a line can hold a heading's leading id list, so the regex never sees more than 1 KB: on a
// multi-megabyte line from a file read whole it would otherwise overflow the stack.
const jointIds = (line) => {
  const m = JOINT_HEADING.exec(line.slice(0, 1024));
  return m ? m[1].split("/").map((part) => /^([A-Za-z]+)-(\d+)$/.exec(part.trim())).filter(Boolean) : [];
};

const pad = (kind, n) =>
  kind === "ADR"
    ? String(n).padStart(4, "0")
    : kind === "APPLY"
      ? String(n)
      : kind === "CR" || EXEC_KINDS.includes(kind)
        ? `${kind}-${n}` // ruling ids are written unpadded: CR-5, CR-48, CR-230, CPO-1
        : `${kind}-${String(n).padStart(3, "0")}`;

/** Exec heading prefixes in `lines` of the exec log that are not in EXEC_KINDS (CR, the CTO's, is known). */
export function unknownExecPrefixes(path, lines) {
  const out = new Set();
  if (path !== EXEC_FILE) return out;
  for (const line of lines) {
    const m = EXEC_HEADING.exec(line);
    if (m && !EXEC_KINDS.includes(m[1])) out.add(m[1]);
    for (const [, prefix] of jointIds(line)) if (/^C[A-Za-z]{0,6}O$/.test(prefix) && !EXEC_KINDS.includes(prefix)) out.add(prefix);
  }
  return out;
}

/**
 * How many lines of file `path` define each id of `kind`, as a Map from id to count. A line counts once for each id
 * it defines, so a range heading "### CR-16 to CR-18" or a joint heading defines CR-16 once, not twice.
 */
export function definitionCounts(kind, path, lines) {
  const rule = RULES[kind];
  const out = new Map();
  if (!rule || !rule.file(path)) return out;
  const joint = kind === "CR" || EXEC_KINDS.includes(kind);
  for (const line of lines) {
    const here = new Set();
    for (const re of rule.res) {
      const m = re.exec(line);
      if (m) here.add(Number(m[1]));
    }
    const range = rule.range ? rule.range.exec(line) : null;
    if (range) for (let n = Number(range[1]); n <= Number(range[2]) && n - Number(range[1]) < 50; n++) here.add(n);
    if (joint) for (const [, prefix, n] of jointIds(line)) if (prefix === kind) here.add(Number(n));
    for (const id of here) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** Ids of `kind` defined by the given lines of file `path`. */
export function definedIds(kind, path, lines) {
  return new Set(definitionCounts(kind, path, lines).keys());
}

const adrNumber = (filename) => {
  const m = /^docs\/adr\/(\d{4})-[^/]+\.md$/.exec(filename ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * Ids a PR adds, from its REST "files" list ({filename, status, patch, previous_filename}).
 * An id counts as added when an added line defines it and no removed line in the
 * same file did (so editing an existing decision row is not "adding" it).
 *
 * GitHub sends no `patch` for a large file (#2228's 2.2 MB docs/BACKLOG.md), which once hid the BL-2251 to BL-2258
 * clash. `readWhole(file)`, when given, returns {head, base}: the file's full text at the PR head and at its merge
 * base with develop, or null when either cannot be read. An id is then added when more lines define it at head than at
 * base: a new id, or a second definition of an id the base already has (as an added line does in a patch). The file
 * is listed in `whole`. Without a reader, or when it returns null, the file stays `unchecked`.
 */
export function addedIds(files, readWhole) {
  const ids = Object.fromEntries(KINDS.map((k) => [k, new Set()]));
  const unchecked = [];
  const unknown = [];
  const whole = [];
  for (const f of files ?? []) {
    const n = adrNumber(f.filename);
    if (n !== null && f.status !== "removed" && (f.status === "added" || f.status === "copied" || (f.status === "renamed" && adrNumber(f.previous_filename) !== n))) {
      ids.ADR.add(n);
    }
    const kinds = FILE_KINDS.filter((k) => RULES[k].file(f.filename));
    if (!kinds.length) continue;
    if (typeof f.patch !== "string") {
      // Any throw while reading or scanning the whole file (a hostile file name, a pathological line) leaves the file
      // unchecked, as a failed fetch does; it never stops the run or counts as "no ids added".
      let found = null;
      try {
        const texts = f.status !== "removed" && readWhole ? readWhole(f) : null;
        if (texts && typeof texts.head === "string" && typeof texts.base === "string") {
          const head = texts.head.split("\n");
          const base = texts.base.split("\n");
          // The base copy may sit at the old path of a renamed file; its ids are read under the new path's rules.
          found = { ids: [], unknown: [] };
          for (const k of kinds) {
            const before = definitionCounts(k, f.filename, base);
            for (const [id, n] of definitionCounts(k, f.filename, head)) if (n > (before.get(id) ?? 0)) found.ids.push([k, id]);
          }
          const knownBefore = unknownExecPrefixes(f.filename, base);
          for (const prefix of unknownExecPrefixes(f.filename, head)) if (!knownBefore.has(prefix)) found.unknown.push(prefix);
        }
      } catch {
        found = null;
      }
      if (!found) {
        unchecked.push(f.filename);
        continue;
      }
      for (const [k, id] of found.ids) ids[k].add(id);
      for (const prefix of found.unknown) unknown.push({ file: f.filename, prefix });
      whole.push(f.filename);
      continue;
    }
    const lines = f.patch.split("\n");
    const plus = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    const minus = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).map((l) => l.slice(1));
    for (const k of kinds) {
      const gone = definedIds(k, f.filename, minus);
      for (const id of definedIds(k, f.filename, plus)) if (!gone.has(id)) ids[k].add(id);
    }
    for (const prefix of unknownExecPrefixes(f.filename, plus)) unknown.push({ file: f.filename, prefix });
  }
  return { ids, unchecked, unknown, whole };
}

/** Ids already on develop. `files` maps repo path to full text; `adrFiles` lists docs/adr file names. */
export function developIds(files, adrFiles = []) {
  const ids = Object.fromEntries(KINDS.map((k) => [k, new Set()]));
  for (const [path, text] of Object.entries(files ?? {})) {
    for (const k of FILE_KINDS) for (const id of definedIds(k, path, String(text).split("\n"))) ids[k].add(id);
  }
  for (const f of adrFiles) {
    const n = adrNumber(f.startsWith("docs/adr/") ? f : `docs/adr/${f}`);
    if (n !== null) ids.ADR.add(n);
  }
  return ids;
}

/**
 * prs: [{number, title, files, parent?}]. Returns {added, collisions, unchecked, unknown, whole}.
 * A collision is {kind, id, prs: [numbers], onDevelop: bool}: either two or more
 * open PRs add the id, or one does and develop already has it.
 * readWhole(pr, file), optional, reads a file GitHub sent no patch for (see addedIds); `whole` lists those read.
 */
export function findCollisions({ develop, prs, readWhole }) {
  const added = [];
  const unchecked = [];
  const unknown = [];
  const whole = [];
  const byId = new Map();
  const list = [...(prs ?? [])].sort((a, b) => a.number - b.number);
  const scanned = new Map(list.map((pr) => [pr.number, addedIds(pr.files, readWhole ? (f) => readWhole(pr, f) : undefined)]));
  const byNumber = new Map(list.map((pr) => [pr.number, pr]));
  // A stacked PR (one with `parent`) is compared with develop, so its diff also holds
  // what its parent PRs add. Ids an ancestor adds belong to the ancestor alone.
  const fromAncestor = (pr, k, id) => {
    const seen = new Set();
    for (let up = byNumber.get(pr.parent); up && !seen.has(up.number); up = byNumber.get(up.parent)) {
      seen.add(up.number);
      if (scanned.get(up.number).ids[k].has(id)) return true;
    }
    return false;
  };
  for (const pr of list) {
    const r = scanned.get(pr.number);
    for (const f of r.unchecked) unchecked.push({ pr: pr.number, file: f });
    for (const u of r.unknown) unknown.push({ pr: pr.number, ...u });
    for (const f of r.whole) whole.push({ pr: pr.number, file: f });
    const flat = [];
    for (const k of KINDS) {
      for (const id of [...r.ids[k]].sort((a, b) => a - b)) {
        if (fromAncestor(pr, k, id)) continue;
        flat.push(`${k === "ADR" ? "ADR " : k === "APPLY" ? "File " : ""}${pad(k, id)}`);
        const key = `${k}:${id}`;
        if (!byId.has(key)) byId.set(key, { kind: k, n: id, prs: [] });
        byId.get(key).prs.push(pr.number);
      }
    }
    if (flat.length) added.push({ pr: pr.number, title: pr.title ?? "", ids: flat });
  }
  const collisions = [];
  for (const { kind, n, prs: who } of byId.values()) {
    const onDevelop = develop[kind].has(n);
    if (who.length > 1 || onDevelop) collisions.push({ kind, id: pad(kind, n), prs: who.sort((a, b) => a - b), onDevelop });
  }
  collisions.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.id.localeCompare(b.id, "en", { numeric: true }));
  return { added, collisions, unchecked, unknown, whole };
}

/**
 * The open PRs whose ids can land on develop: PRs into `base`, plus PRs stacked
 * on the head branch of one of those. PRs into main (website releases) or into a
 * branch with no open PR to develop are left out: their diff is against another
 * base, so it can list ids develop already has.
 */
export function selectPrs(prs, base = "develop") {
  const heads = new Set([base]);
  const chosen = new Set();
  for (let grew = true; grew; ) {
    grew = false;
    for (const pr of prs) {
      if (!chosen.has(pr) && heads.has(pr.base?.ref)) {
        chosen.add(pr);
        if (pr.head?.ref) heads.add(pr.head.ref);
        grew = true;
      }
    }
  }
  return prs.filter((pr) => chosen.has(pr));
}

/** True when `path` is where D, APPLY or BL ids are defined (next-id counts only these). */
export const definesIds = (path) => ["D", "APPLY", "BL"].some((k) => RULES[k].file(path));

/**
 * The text next-id counts for one file of an open PR: the lines its patch adds or, when GitHub sent no patch, the
 * file's full text at the PR head from `readWhole(file)` (see addedIds). A removed file adds nothing. When the read
 * fails, `onUnread(file)` is called (next-id warns) and nothing is counted for the file.
 */
export function addedTextOf(f, readWhole, onUnread = () => {}) {
  if (typeof f.patch === "string") return f.patch.split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n");
  if (f.status === "removed") return "";
  let texts = null;
  try {
    texts = readWhole ? readWhole(f) : null;
  } catch {
    texts = null;
  }
  if (texts && typeof texts.head === "string") return texts.head;
  onUnread(f);
  return "";
}

/**
 * What next-id counts from the open PRs: for each PR from `listPrs()`, each file from `listFiles(pr)` that defines
 * ids, the lines it adds (addedTextOf, with `readHead(headSha, file)` for a file with no patch), sorted into the
 * lists next-id passes to nextIds, nextApplyFile and nextRulingId, plus the ADR file names. Either list call may
 * throw; an answer that is not an array throws too. A list that cannot be read is never taken as empty, because
 * next-id would then hand out an id an open PR already holds. `warn(text)` names a file that could not be read.
 */
export function openPrTexts({ listPrs, listFiles, readHead, warn = () => {} }) {
  const out = { texts: [], applyTexts: [], crTexts: [], execTexts: [], adrFiles: [] };
  const prs = listPrs();
  if (!Array.isArray(prs)) throw new Error("the open PR list could not be read");
  for (const pr of prs) {
    const files = listFiles(pr);
    if (!Array.isArray(files)) throw new Error(`the files of PR #${Number(pr?.number)} could not be read`);
    const added = (f) =>
      addedTextOf(f, (file) => readHead(pr.head?.sha, file), () =>
        warn(`next-id: warning: #${pr.number} ${shown(f.filename)} has no patch and could not be read whole at its head, so the ids it adds are not counted`),
      );
    for (const f of files) {
      if (f.filename.startsWith("docs/adr/")) out.adrFiles.push(f.filename);
      if (f.filename === CR_FILE || f.filename === EXEC_FILE) {
        (f.filename === CR_FILE ? out.crTexts : out.execTexts).push(added(f));
        continue;
      }
      // Only the files that define ids: a test fixture mentioning "D-999" (#164) once made this print D-1000.
      if (!definesIds(f.filename)) continue;
      const text = added(f);
      if (f.filename === "supabase/APPLY.md") out.applyTexts.push(text);
      out.texts.push(text);
    }
  }
  return out;
}

/** Next free CR or exec ruling id ("CR-246", "CPrivO-62"), from texts of the file that defines it: develop's copy and lines open PRs add to it. */
export function nextRulingId(kind, texts) {
  if (kind !== "CR" && !EXEC_KINDS.includes(kind)) throw new Error(`nextRulingId: ${kind} is not CR or an exec kind`);
  const path = kind === "CR" ? CR_FILE : EXEC_FILE;
  let max = 0;
  for (const t of texts) for (const id of definedIds(kind, path, String(t).split("\n"))) max = Math.max(max, id);
  return pad(kind, max + 1);
}

/** Next free APPLY.md file number, from develop's APPLY.md text and lines open PRs add to it. */
export function nextApplyFile(texts) {
  let max = 0;
  for (const t of texts) for (const id of definedIds("APPLY", "supabase/APPLY.md", String(t).split("\n"))) max = Math.max(max, id);
  return String(max + 1);
}

// File names come from PR data: print only printable ASCII, so a name cannot forge a line or move the terminal.
const shown = (name) => String(name).replace(/[^\x20-\x7e]/g, "?");
const uncheckedLine = (u) => `unchecked: #${u.pr} ${shown(u.file)} (GitHub sent no patch, usually because the diff is too large)`;

export function report({ added, collisions, unchecked, unknown = [], whole = [] }) {
  const out = [];
  const label = { D: "decision", ADR: "ADR", APPLY: "APPLY.md File", BL: "backlog", CR: "CTO ruling", S1: "device row", ...Object.fromEntries(EXEC_KINDS.map((k) => [k, "exec ruling"])) };
  if (!collisions.length) out.push("No id collisions between open PRs or with develop.");
  for (const c of collisions) {
    const who = c.prs.map((n) => `#${n}`).join(", ");
    const parts = [];
    if (c.prs.length > 1) parts.push(`added by ${who}`);
    if (c.onDevelop) parts.push(c.prs.length > 1 ? "and already on develop" : `added by ${who} but already on develop`);
    out.push(`COLLISION ${label[c.kind]} ${c.id}: ${parts.join(" ")}. Renumber all but the first to merge (next free: node scripts/agents/next-id.mjs).`);
  }
  for (const u of unchecked) out.push(uncheckedLine(u));
  for (const w of whole) out.push(`read whole at head: #${w.pr} ${shown(w.file)} (GitHub sent no patch, so its ids were read from the file at the PR head against its merge base with develop)`);
  for (const u of unknown) out.push(`unknown: #${u.pr} ${u.file} heads a ruling ${u.prefix}-n, but ${u.prefix} is not in EXEC_KINDS of scripts/agents/id-collisions.mjs, so its ids are not checked`);
  if (added.length) out.push("", "Ids added by open PRs:");
  for (const a of added) out.push(`  #${a.pr} ${a.ids.join(" ")}`);
  return out.join("\n");
}

/**
 * The --pr N text when PR N is in no collision: "adds no id" only when every id file of the PR was read; otherwise
 * it names the files that went unchecked, since an id in them is not known.
 */
export function prReport(n, unchecked) {
  const mine = unchecked.filter((u) => u.pr === n);
  if (!mine.length) return `PR #${n} adds no id that develop or another open PR already has.`;
  return [`PR #${n}: ${mine.length} file(s) went unchecked, so it is not known whether they add an id that develop or another open PR already has. The files that were read add none.`, ...mine.map(uncheckedLine)].join("\n");
}

// Characters JSON.stringify leaves raw that can still mislead a reader or a terminal: DEL, the C1 controls, the line
// and paragraph separators (a line break to some JSON readers and to JavaScript before ES2019) and the bidi controls
// that reorder text on screen. Titles and file names come from PR data, so --json writes these as \uXXXX. They only
// ever occur inside a JSON string, where the escape parses back to the same character.
const JSON_UNSAFE = /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
/** JSON.stringify(value, null, 2), with JSON_UNSAFE characters escaped: still valid JSON that parses to the same value. */
export function jsonText(value) {
  return JSON.stringify(value, null, 2).replace(JSON_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// ---------- live inputs ----------

function git(root, args) {
  try {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** A fetch that stopped because the response passed its byte cap: the bytes it read still count against the budget. */
export const OVERFLOW = Symbol("overflow");
const MAX_CALL_BYTES = 64 * 1024 * 1024;

/**
 * Output of `gh api` with argument list `args` (never a shell string), or OVERFLOW when the response passed `maxBytes`
 * (gh has then already downloaded that much), or {failed: true, bytes} when the call failed otherwise (a non-zero exit
 * or the 60 s timeout): `bytes` is the size of what it wrote before it stopped, which still counts against the budget.
 * `exec` is injectable so tests stay offline.
 */
export function ghText(args, maxBytes = MAX_CALL_BYTES, exec = execFileSync) {
  try {
    return exec("gh", ["api", ...args], { encoding: "utf8", maxBuffer: maxBytes, timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    if (e?.code === "ENOBUFS") return OVERFLOW;
    const out = e?.stdout;
    return { failed: true, bytes: typeof out === "string" || Buffer.isBuffer(out) ? Buffer.byteLength(out) : 0 };
  }
}

// Per run, at most this many files are read whole and this many bytes downloaded; past either, a file stays
// unchecked. One open PR with many large files could otherwise spend the shared token's rate limit and gigabytes.
export const WHOLE_LIMITS = { files: 20, bytes: 50 * 1024 * 1024 };
const SHA = /^[0-9a-f]{40}$/;
// A path segment git itself would refuse ("", ".", ".."); never put one in an API path.
const badPath = (p) => typeof p !== "string" || p.split("/").some((seg) => seg === "" || seg === "." || seg === "..");

/**
 * The live reader for a file GitHub sent no patch for: returns (headSha, file) => {head, base} | null, the file's full
 * text at the PR head and at the merge base of develop and that head (a renamed or copied file is read at its
 * previous_filename there, an added one is empty there). The raw media type is used because the JSON contents API
 * stops at 1 MB. Any failed fetch gives null, which the callers report; it never counts as "no ids added".
 * With `{headOnly: true}` (next-id, which counts only the head) it returns {head} and makes no merge-base or base
 * call, so a file that exists only at a stacked PR's head is still read.
 * `fetchText(args, maxBytes)` is injectable so tests stay offline; it returns the text, OVERFLOW, {failed, bytes} or null.
 */
export function wholeFileReader(repo, fetchText = ghText, limits = WHOLE_LIMITS, { headOnly = false } = {}) {
  const bases = new Map();
  let files = 0;
  let bytes = 0;
  // Every call, the merge-base lookup included, is charged against the byte budget: what it returned, what a failed
  // call wrote before it stopped, or the rest of the budget for one that overflowed. Once the budget is spent, no call
  // is made and the file stays unchecked.
  const fetchCharged = (args) => {
    const left = limits.bytes - bytes;
    if (left <= 0) return null;
    // A call may read no more than what is left of the budget; one that passes it spends the rest of the budget,
    // because gh had already downloaded that much before it stopped.
    const text = fetchText(args, Math.min(MAX_CALL_BYTES, left));
    if (text === OVERFLOW) {
      bytes = limits.bytes;
      return null;
    }
    if (typeof text !== "string") {
      if (text?.failed === true) bytes += Math.max(0, Number(text.bytes) || 0);
      return null;
    }
    bytes += Buffer.byteLength(text, "utf8");
    return bytes > limits.bytes ? null : text;
  };
  // The compare response is read whole, not through --jq: it holds the PR's own diff (up to 300 files), so what gh
  // downloads is what is charged and capped, not the 41 bytes of a sha.
  const mergeBase = (sha) => {
    if (!bases.has(sha)) {
      const out = fetchCharged([`repos/${repo}/compare/develop...${sha}?per_page=1`]);
      let base = "";
      try {
        base = String(JSON.parse(out ?? "null")?.merge_base_commit?.sha ?? "");
      } catch {
        base = "";
      }
      bases.set(sha, SHA.test(base) ? base : null);
    }
    return bases.get(sha);
  };
  const contents = (path, ref) => {
    let url;
    try {
      url = `repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${ref}`;
    } catch {
      return null; // a name encodeURIComponent refuses (a lone surrogate)
    }
    return fetchCharged(["-H", "Accept: application/vnd.github.raw", url]);
  };
  return (headSha, f) => {
    if (!SHA.test(String(headSha ?? "")) || !f?.filename) return null;
    const old = f.previous_filename ?? f.filename;
    if (badPath(f.filename) || (!headOnly && f.status !== "added" && badPath(old))) return null;
    if (files >= limits.files) return null;
    files++;
    if (headOnly) {
      const head = contents(f.filename, headSha);
      return head === null ? null : { head };
    }
    const base = mergeBase(headSha);
    if (!base) return null;
    const head = contents(f.filename, headSha);
    if (head === null) return null;
    const before = f.status === "added" ? "" : contents(old, base);
    if (before === null) return null;
    return { head, base: before };
  };
}

/** Develop's files at `ref`; falls back to the working tree when the ref is missing. */
export function loadDevelop(root, ref) {
  const files = {};
  let adrFiles = [];
  const listed = git(root, ["ls-tree", "-r", "--name-only", ref, "--", "docs/DECISIONS.md", "docs/BACKLOG.md", "docs/backlog", "supabase/APPLY.md", "docs/adr", CR_FILE, EXEC_FILE, "docs/qa/DEVICE_TEST_PLAN.md"]);
  if (listed !== null) {
    for (const p of listed.split("\n").filter(Boolean)) {
      if (p.startsWith("docs/adr/")) adrFiles.push(p);
      else if (p.endsWith(".md")) files[p] = git(root, ["show", `${ref}:${p}`]) ?? "";
    }
    return { files, adrFiles, source: ref };
  }
  const read = (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  for (const p of ["docs/DECISIONS.md", "docs/BACKLOG.md", "supabase/APPLY.md", CR_FILE, EXEC_FILE, "docs/qa/DEVICE_TEST_PLAN.md"]) {
    const t = read(p);
    if (t !== null) files[p] = t;
  }
  const bdir = join(root, "docs", "backlog");
  if (existsSync(bdir)) for (const f of readdirSync(bdir, { recursive: true })) if (String(f).endsWith(".md")) files[`docs/backlog/${f}`] = read(`docs/backlog/${f}`);
  const adir = join(root, "docs", "adr");
  if (existsSync(adir)) adrFiles = readdirSync(adir).map((f) => `docs/adr/${f}`);
  return { files, adrFiles, source: "working tree" };
}

async function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const json = argv.includes("--json");
  let develop;
  let prs;
  let readWhole;
  const fixture = arg("--fixture");
  if (argv.includes("--fixture") && !fixture) throw new Error("--fixture needs a file");
  if (fixture) {
    const fx = JSON.parse(readFileSync(fixture, "utf8"));
    develop = developIds(fx.develop?.files, fx.develop?.adrFiles);
    prs = argv.includes("--all-bases") || !(fx.prs ?? []).some((p) => p.base) ? fx.prs ?? [] : selectPrs(fx.prs);
    // A fixture PR may carry `whole: {path: {head, base}}` for a file listed without a patch.
    readWhole = (pr, f) => pr.whole?.[f.filename] ?? null;
  } else {
    const { ROOT, loadRoster, repoSlug, gh, ghAll } = await import("./lib.mjs");
    const repo = repoSlug(loadRoster());
    const d = loadDevelop(ROOT, arg("--ref") ?? "origin/develop");
    develop = developIds(d.files, d.adrFiles);
    const open = ghAll(`/repos/${repo}/pulls?state=open`);
    const parentOf = (pr) => open.find((o) => o.head?.ref === pr.base?.ref && o.number !== pr.number)?.number;
    const live = wholeFileReader(repo);
    readWhole = (pr, f) => live(pr.headSha, f);
    prs = (argv.includes("--all-bases") ? open : selectPrs(open)).map((pr) => ({
      number: pr.number,
      title: pr.title,
      headSha: pr.head?.sha,
      parent: pr.base.ref === "develop" ? undefined : parentOf(pr),
      // A stacked PR's own diff is against a branch that may be far behind develop
      // (#167 lists 1,094 files), so compare its head with develop instead.
      files:
        pr.base.ref === "develop"
          ? ghAll(`/repos/${repo}/pulls/${pr.number}/files`)
          : gh(`/repos/${repo}/compare/develop...${pr.head.sha}`)?.files ?? [],
    }));
  }
  const result = findCollisions({ develop, prs, readWhole });
  const prArg = arg("--pr");
  if (argv.includes("--pr")) {
    const n = Number(prArg);
    if (!Number.isInteger(n)) throw new Error("--pr needs a PR number");
    if (!prs.some((p) => p.number === n)) throw new Error(`PR ${n} is not an open PR into develop (or stacked on one)`);
    const mine = result.collisions.filter((c) => c.prs.includes(n));
    const unread = result.unchecked.filter((u) => u.pr === n);
    if (json) console.log(jsonText({ pr: n, collisions: mine, unchecked: unread.map((u) => u.file) }));
    else console.log(mine.length ? report({ ...result, collisions: mine, added: [] }) : prReport(n, result.unchecked));
    // A file that went unchecked may hold a colliding id, so the pre-push check does not pass: exit 2, as for a
    // failed fetch.
    return mine.length ? 1 : unread.length ? 2 : 0;
  }
  console.log(json ? jsonText(result) : report(result));
  return result.collisions.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err.message);
      process.exit(2);
    },
  );
}
