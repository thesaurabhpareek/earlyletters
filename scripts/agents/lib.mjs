// Shared helpers for the agent dispatcher, brief builder and receipts.
// Plain Node 22 and the `gh` CLI. No npm dependencies, so the dispatcher job
// starts in seconds and never needs `npm ci`.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---------- roster ----------

export function loadRoster(root = ROOT) {
  const raw = JSON.parse(readFileSync(join(root, "agents", "roster.json"), "utf8"));
  const d = raw.defaults ?? {};
  const agents = raw.agents.map((a, i) => {
    const engine = a.engine ?? d.engine ?? "opencode";
    const e = raw.engines?.[engine] ?? {};
    return {
      kind: "worker",
      backlog_owner_names: [],
      ...a,
      engine,
      model: a.model ?? e.default_model,
      max_turns: a.max_turns ?? d.max_turns,
      timeout_minutes: a.timeout_minutes ?? d.timeout_minutes,
      daily_runs: a.daily_runs ?? d.daily_runs,
      wip_limit: a.wip_limit ?? d.wip_limit,
      max_budget_usd: a.max_budget_usd ?? e.default_budget_usd,
      effort: a.effort ?? d.effort ?? "",
      priority: i,
    };
  });
  return { ...raw, agents };
}

export function ownerMap(roster) {
  const map = new Map();
  for (const a of roster.agents) {
    for (const n of a.backlog_owner_names) map.set(n.trim().toLowerCase(), a.handle);
  }
  return map;
}

/** Backlog Owner names that belong to a thread outside this harness. The dispatcher never assigns their tasks. */
export function externalOwners(roster) {
  return new Set((roster.external_lanes?.owner_names ?? []).map((n) => n.trim().toLowerCase()));
}

// ---------- backlog ----------

// Backlog ids have 3 or 4 digits (BL-001 to BL-9999), the same width id-collisions.mjs and hardening.mjs accept.
// The trailing \b keeps a 5-digit number like BL-12345 from matching as BL-1234.
const BL_RE = /\bBL-\d{3,4}\b/g;

/** Parse docs/BACKLOG.md into task records. Unknown fields are left undefined. */
export function parseBacklog(text) {
  const lines = text.split("\n");
  const tasks = [];
  let cur = null;
  let section = "";
  const flush = (end) => {
    if (cur) {
      cur.block = lines.slice(cur.start, end).join("\n").trimEnd();
      holdOnModeLines(cur);
      tasks.push(cur);
    }
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^## /.test(line)) {
      // A section heading a reader may not see ("## ", "## <!-- -->", "## #", an image) leaves the
      // lines after it under the row above to a reader, though they belong to no row, so that row
      // is held unless the heading is plain text with a letter or digit (BL-2371).
      if (cur && (!plainRowLine(line) || !/[\p{L}\p{N}]/u.test(rendered(line.slice(3))))) cur.rowUnplain = (cur.rowUnplain ?? 0) + 1;
      // A section heading right after a row that reads as a field ("## Status: blocked") reads to a
      // person as the row's own Status or Mode, so it counts as a line of the row (BL-2389). Only a
      // heading whose first word ends at a colon: "## Status at a glance" on develop is a title.
      if (cur && /^[^\s:]*\s*:/.test(rendered(line.slice(3)).trimStart())) {
        const seen = readerLabel(line.slice(3));
        if (seen.word === "status" || seen.word === "lookalike") cur.statusLookalikes = (cur.statusLookalikes ?? 0) + 1;
        else if (seen.word === "mode") (cur.modeLines ??= []).push(seen.value);
      }
      flush(i);
      section = line.replace(/^## /, "").trim();
      continue;
    }
    // (?=(\s+))\2 takes the whitespace atomically: /^#### (BL-\d{3,4})\s+(.*)$/ backtracked through a
    // long run of it before a line end, which is quadratic (2.5 s for a 64 KB heading).
    const h = line.match(/^#### (BL-\d{3,4})(?=(\s+))\2(.*)$/);
    if (h) {
      flush(i);
      cur = { id: h[1], title: h[3].trim(), section, start: i, line: i + 1 };
      if (!plainRowLine(line)) cur.rowUnplain = 1;
      continue;
    }
    // A line a reader may see differently from the dispatcher holds the row (BL-2371). CommonMark
    // pairs code spans across the lines of a paragraph, so once a row line's backticks may not
    // pair the way plainRowLine pairs them, no later line of the row has a span exempt either.
    if (cur && !plainRowLine(line, cur.spansUnclear)) cur.rowUnplain = (cur.rowUnplain ?? 0) + 1;
    if (cur && SPANS_UNCLEAR.test(line)) cur.spansUnclear = true;
    // GitHub pairs math "$" across the lines of a paragraph, as it pairs code spans, so a "$"
    // outside code spans on a line the next line continues holds the row: "- ${\text{Mode: human}"
    // and "}$" read as one math span. develop's "$" lines are each a paragraph of their own.
    if (cur && /\$/.test(cur.spansUnclear ? line : line.replace(CODE_SPAN, "")) && continues(lines[i + 1])) {
      cur.rowUnplain = (cur.rowUnplain ?? 0) + 1;
    }
    if (cur && /^- Status:/.test(line)) {
      // The last Status line wins, as before; check.mjs fails a row with more than one.
      cur.statusLines = (cur.statusLines ?? 0) + 1;
      parseStatusLine(cur, line);
      // A next line that is not blank and starts no new block that can interrupt a paragraph (a
      // non-empty bullet item, an item numbered 1, a heading of one to six "#", a quote) continues the Status line's list
      // item, so a reader sees "Depends on:" and "BL-101." on separate lines as one field the
      // parser never reads. develop has no such line; the row is held (statusWraps).
      if (runsOn(lines, i)) cur.statusWraps = true;
    } else if (cur) {
      // A line a reader takes for a field the parser does not read (BL-2371).
      const seen = readerLabel(line);
      if (seen.word === "status" || seen.word === "lookalike") cur.statusLookalikes = (cur.statusLookalikes ?? 0) + 1;
      else if (seen.word === "mode") {
        (cur.modeLines ??= []).push(seen.value);
        // A Mode line that runs onto the next line, has a line nested under it, or is followed by
        // anything but a field reads as one field ("Mode: agent" then "(human only)") whose value
        // the parser cuts at the line end. develop's Mode lines are each followed by "- Owner:".
        if (modeRunsOn(lines, i)) cur.modeWraps = true;
      }
    }
  }
  flush(lines.length);
  return tasks;
}

// The Status vocabulary: the "Status values" line in the header of docs/BACKLOG.md, which extends
// the values ADR 0011 names (ready, blocked, needs-decision, in-review, done). "partly done" is the
// one two-word value; "in-review" and "in-progress" are hyphenated, so "in review" is not a status.
// check.mjs fails a row whose status starts with anything else (BL-2277).
export const STATUS_VALUES = Object.freeze([
  "proposed", "ready", "partly done", "blocked", "needs-founder", "needs-decision",
  "in-progress", "in-review", "done", "superseded", "deferred",
]);
// Longest value first, so "partly done" is tried as a whole. The lookahead stops "done-ish" or
// "readyx" from passing as "done" or "ready"; a space, comma, period or parenthesis may follow.
const STATUS_VALUE_RE = new RegExp(
  `^(${[...STATUS_VALUES].sort((a, b) => b.length - a.length).map((v) => v.replace(/ /g, "\\s+")).join("|")})(?![\\w-])`,
  "i",
);

/** The listed Status value a status text starts with ("partly done", "blocked", ...), or undefined. */
export function statusValue(statusText) {
  const m = String(statusText ?? "").trim().match(STATUS_VALUE_RE);
  return m ? m[1].toLowerCase().replace(/\s+/g, " ") : undefined;
}

// A Status line is "- Status: <value>. Mode: agent. Owner: qa. Depends on: BL-1. Size: S." Any
// PR author can edit it, so it is parsed in time linear in its length (a regex that backtracks is
// quadratic on a 64 KB run of "(" or whitespace), Mode and Owner are read only as their own fields,
// and every "Depends on:" counts: text inside the Status value can neither stand in for a field
// nor hide one (parseStatusLine).
const STATUS_END_LABELS = ["Mode:", "Owner:", "Milestone:", "Depends on:", "Size:"];
const SPACE = /\s/;
const isSpace = (s, i) => i < s.length && SPACE.test(s[i]);
// The characters "." never matches in a regex: \n, \r, U+2028 and U+2029.
const isLineEnd = (s, i) => {
  const c = s.charCodeAt(i);
  return c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
};

function parseStatusLine(task, line) {
  const body = line.replace(/^- /, "");
  // The value runs to the first "." followed by whitespace and a field label or the end of the
  // line, as /Status:\s*(.+?)\.\s+(?:Mode:|Owner:|Milestone:|Depends on:|Size:|$)/ found it, and
  // without one to the first "." (/Status:\s*([^.]*)/). `fields` is where the value ends.
  const status = lazyMatch(body, "Status:", (e) => endsStatus(body, e));
  const firstLabel = body.indexOf("Status:");
  let fields;
  if (status) {
    task.statusText = body.slice(status[0], status[1]).trim();
    // A line end (CR, U+2028, U+2029) in the first Status value makes the match fall through to a
    // later "Status:". Fields are then read from the first "Status:", so the real fields before
    // the later one still count; check.mjs fails the row (statusHidden).
    fields = status[2] === firstLabel ? status[1] : firstLabel + "Status:".length;
  } else {
    const at = body.indexOf("Status:");
    let start = at + "Status:".length;
    while (at >= 0 && isSpace(body, start)) start++;
    const dot = at < 0 ? -1 : body.indexOf(".", start);
    fields = at < 0 ? body.length : dot < 0 ? body.length : dot;
    task.statusText = (at < 0 ? "" : body.slice(start, fields)).trim();
  }
  // `status` stays the first word ("partly" for "partly done"): the dispatcher, brief and rank
  // check compare it with single words. `statusValue` is the listed value, for check.mjs.
  // check.mjs fails the row (statusHidden) when the line could be read two ways: a second
  // "Status:" in any case, a CR, U+2028 or U+2029 anywhere but a trailing CR, or after the Status
  // value any other control, format or default-ignorable character but a tab (NEL, zero-width and
  // bidi marks, U+034F, U+3164 can hide or move a field). Inside the Status value check.mjs names
  // such characters itself where the value is misread, and fails an accepted value that holds one
  // (statusInvisible), since "ready (Mo<U+200B>de: human)" reads to a person as a Mode it is not.
  const plain = body.replace(/\r$/, "");
  // The line as a reader sees it: "St<x>atus:" or "St**atus**:" later on the line is a second
  // Status to a reader, and "Mo<x>de: human" a Mode (BL-2371).
  const seen = rendered(plain);
  const kept = /[<>~\]&]/.test(plain) ? rendered(plain, true) : seen;
  task.statusHidden =
    (status !== undefined && status[2] !== firstLabel) ||
    countOf(plain, /status:/gi) > 1 ||
    countOf(seen, /status:/gi) > 1 ||
    countOf(kept, /status:/gi) > 1 ||
    /[\r\u2028\u2029]/.test(plain) ||
    INVISIBLE.test(plain.slice(fields));
  task.statusInvisible = INVISIBLE.test(plain);
  // Anything outside tab and printable ASCII: a lookalike letter (a Cyrillic "o" in "Mode"), a
  // blank that shows as a space (U+2800, U+1D159), a combining mark. The dispatcher holds such a
  // row (unreadable) and check.mjs fails one it would run or count done (BL-2371).
  task.statusPlain = /^[\t\x20-\x7e]*$/.test(plain);
  task.status = task.statusText.split(/[\s(]/)[0].toLowerCase();
  task.statusValue = statusValue(task.statusText);
  // Mode counts only as a field after the Status value: a "." and whitespace, then "Mode:". A
  // "Mode: agent" inside the Status is ignored, and a row runs only if every Mode field says agent,
  // so a second Mode field cannot make it runnable either.
  // The label is matched in any case, as /Mode:\s*(\w+)/i did, so "mode: manual" still counts.
  const modes = fieldStarts(body, "Mode:", fields, true).map((at) => {
    const m = /\s*([a-z]+)/iy;
    m.lastIndex = at;
    return m.exec(body)?.[1].toLowerCase();
  });
  task.mode = modes.length && modes.every((m) => m === "agent") ? "agent" : modes.find((m) => m !== "agent");
  // Any other "mode:" on the line, in any case and wherever it sits (inside the Status, the
  // Owner, after a comma, glued to a "."), that does not say agent also holds the row back, so
  // text that is not a field can only make a row run later.
  // `heldBy` records which of these held the row back, so check.mjs can say why.
  task.heldBy = [];
  // The same scan runs on the line as rendered, so "Mo<x>de: human" or "Mo**de**: human" holds it.
  for (const text of [plain, seen, kept]) {
    if (task.mode !== "agent") break;
    for (const m of text.matchAll(/mode[ \t]*:[ \t]*([a-z]*)/gi)) {
      if (m[1].toLowerCase() !== "agent") {
        task.mode = m[1].toLowerCase() || "unset";
        task.heldBy.push("mode");
        break;
      }
    }
  }
  // The owner list ends at a period followed by a space or the end of the
  // line, so a file name inside a parenthetical (`docs/web/TEAM.md`) does not
  // cut it short. Parentheticals go before the split, so a comma inside one
  // ("web lane (E3, BR2 in ...)") does not create a second owner. Only an Owner field after the
  // Status value counts, as for Mode.
  const ownerAt = new Set(fieldStarts(body, "Owner:", fields).map((at) => at - "Owner:".length));
  const owner = lazyMatch(body, "Owner:", (e) => body[e] === "." && (e + 1 === body.length || isSpace(body, e + 1)), (p) => ownerAt.has(p));
  task.owners = owner ? stripParens(body.slice(owner[0], owner[1])).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  // An "Owner:" that is not a field (inside the Status, say) routes the row to no agent, as the
  // old regex did when it read that text, rather than to the field's owner.
  if (countOf(body, /Owner:/g) !== ownerAt.size) {
    if (task.owners.length) task.heldBy.push("owner");
    task.owners = [];
  }
  // Every "Depends on:" on the line counts, each up to the next "." or the end of the line, so
  // text in the Status can add a dependency but never hide the field's, and a missing "." after
  // the field no longer drops it. On a line with one "Depends on:" followed by a "." this is the
  // field /Depends on:\s*([^.]+)\./ read.
  task.dependsOn = dependsOnIds(body);
  // As rendered, with the label in any case and with any blanks ("depends on :", "Depends  On:"),
  // as Mode is read, so "Depends  on: BL-*200*" counts as Depends on: BL-200.
  for (const id of dependsOnIds(seen.replace(/depends[ \t]+on[ \t]*:/gi, "Depends on:"))) if (!task.dependsOn.includes(id)) task.dependsOn.push(id);
  // The first "(" with a ")" after it, up to that ")": what /\(([^)]*)\)/ matched. It says whether
  // the row waits on backlog rows at all; every backlog id in a later parenthesis, closed or not,
  // is a blocker too, since a reader takes "blocked (BL-1) (BL-2)" to wait on both (BL-2371).
  const open = task.statusText.indexOf("(");
  const close = open < 0 ? -1 : task.statusText.indexOf(")", open + 1);
  task.blockers = task.status === "blocked" && close >= 0 ? parseBlockers(task.statusText.slice(open + 1, close)) : [];
  if (task.blockers?.length) {
    for (const id of laterParenIds(task.statusText, close + 1)) if (!task.blockers.includes(id)) task.blockers.push(id);
    // And every id a reader sees in any parenthesis once the value is rendered ("(BL-*200*)").
    for (const id of laterParenIds(rendered(task.statusText), 0)) if (!task.blockers.includes(id)) task.blockers.push(id);
  }
}

/**
 * The first match of /<label>\s*(.+?)<end>/ in `s`, as [start, end) of the capture and the
 * label's position, where
 * isEnd(e) says whether <end> matches at e and needs a non-space character there. Same result
 * as the regex, in linear time: the regex is quadratic on a long run of whitespace after the
 * label, or on many labels, with no <end> after them. Only labels at a position `at` accepts are
 * tried.
 */
function lazyMatch(s, label, isEnd, at = () => true) {
  let failedBefore = -1; // a try whose capture starts before this fails, as the last one did
  for (let p = s.indexOf(label); p >= 0; p = s.indexOf(label, p + label.length)) {
    if (!at(p)) continue;
    const q = p + label.length;
    let start = q;
    while (isSpace(s, start)) start++;
    if (start < failedBefore) continue;
    // \s* takes all the whitespace; (.+?) then takes the fewest characters, none a line end.
    let e = start + 1;
    for (; e < s.length && !isLineEnd(s, e); e++) if (isEnd(e)) return [start, e, p];
    // \s* gives back one whitespace character, which (.+?) takes, when <end> matches right after.
    if (start > q && start < s.length && !isLineEnd(s, start - 1) && isEnd(start)) return [start - 1, start, p];
    failedBefore = e;
  }
  return undefined;
}

// A "." followed by whitespace and a field label, or by whitespace to the end of the line.
function endsStatus(s, e) {
  if (s[e] !== ".") return false;
  let i = e + 1;
  while (isSpace(s, i)) i++;
  return i > e + 1 && (i === s.length || STATUS_END_LABELS.some((l) => s.startsWith(l, i)));
}

/**
 * Where the value of each `label` field after `from` starts: the label follows a "." and
 * whitespace. With anyCase the label matches in any ASCII case.
 */
function fieldStarts(s, label, from, anyCase = false) {
  const out = [];
  const re = new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), anyCase ? "gi" : "g");
  re.lastIndex = Math.max(0, from);
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const p = m.index;
    let j = p;
    while (j > from && isSpace(s, j - 1)) j--;
    if (j < p && j - 1 >= from && s[j - 1] === ".") out.push(p + label.length);
  }
  return out;
}

// What a reader skips before the first word of a line (BL-2371): anything that is not a letter or
// a digit (bullets of any script, symbols, emoji, markup, blank-looking characters) and list
// numbers such as "1." or "a)". It searches for the next letter or digit rather than matching a
// run of noise: a run such as [^...]* or (?:x|y)+ overflows the regex stack on a 2 MB line.
const WORD_CHAR = /[\p{L}\p{N}]/gu;
const LIST_MARK = /\p{N}{1,9}[.)]|\p{L}[.)](?=\s)|[xX]\](?=\s)/uy;
function firstWordAt(s) {
  for (let from = 0; ; ) {
    WORD_CHAR.lastIndex = from;
    const m = WORD_CHAR.exec(s);
    if (!m) return s.length;
    LIST_MARK.lastIndex = m.index;
    if (!LIST_MARK.exec(s)) return m.index;
    from = LIST_MARK.lastIndex;
  }
}
// Outside code spans, an HTML entity (with or without its semicolon for the names that allow
// that), an HTML comment or a tag that breaks the line makes a line render differently from how
// the dispatcher reads it: "&#45; Status:", "Size: S.<br>Mode: human", "<!-- -->". develop's
// backlog has none outside code spans, and no character outside plain ASCII at all.
const CODE_SPAN = /`[^`]*`/g;
// Where single backticks may not pair the way CommonMark pairs code spans: an escaped backtick, a
// run of two or more, or a backtick inside what could be a tag (a tag wins over a code span). On
// such a line no span is exempt and the whole line is checked. A line with an odd number of
// backticks is never plain: CommonMark pairs spans across the lines of a paragraph, so its odd
// backtick can turn the next line's text into code or out of it.
const SPANS_UNCLEAR = /\\`|``|<[a-z/!?][^<>`]*`/i;
// The HTML block tags of CommonMark (start conditions 1 and 6) and <br>: each starts a new line
// or block, or hides text, when rendered. Besides these, outside code spans a line may use "<"
// only before a space, "=" or a digit ("<= 1.2 s") or as a bare placeholder such as "<name>":
// a closing tag, a tag with attributes, "<!", "<?" or an autolink can hide text or carry a
// backtick that pairs differently. Links of any kind ("](", "][", a "[x]:" definition) can hide
// their target or be empty. develop's backlog has none of these outside code spans.
const BLOCK_TAGS =
  "address|article|aside|base|basefont|blockquote|body|br|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|" +
  "fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|" +
  "menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|" +
  "tfoot|th|thead|title|tr|track|ul";
// Every other HTML element name, and svg and math: a bare "<rp>", "<ruby>" or "<svg>" is a real
// element that can hide the text after it, so only a name that is no element ("<name>",
// "<version>", "<screen_id>") passes as a placeholder.
const ELEMENTS =
  "a|abbr|acronym|applet|area|audio|b|bdi|bdo|bgsound|big|blink|button|canvas|cite|code|data|datalist|del|dfn|em|embed|" +
  "font|i|image|img|input|ins|kbd|keygen|label|map|mark|marquee|math|meta|meter|nobr|noembed|noscript|object|output|" +
  "picture|plaintext|progress|q|rb|rp|rt|rtc|ruby|s|samp|select|slot|small|source|span|strike|strong|sub|sup|svg|" +
  "template|time|tt|u|var|video|wbr|xmp|listing|spacer|hgroup";
const RENDERS_DIFFERENTLY = new RegExp(
  `&#\\d|&#x[0-9a-f]|&[a-z][a-z0-9]{0,31};|&(?:nbsp|amp|lt|gt|quot|shy|copy|reg)(?![a-z0-9])|<!--|<\\/?(?:${BLOCK_TAGS})(?![a-z0-9])|<(?![\\s=\\d]|(?!(?:${ELEMENTS})>)[a-z][a-z0-9._-]*>)|\\][(\\[]|^\\s*\\[[^\\]]*\\]:`,
  "i",
);
// Whether a field line at lines[i] reads to a person as running on past its line end: the next
// line continues its paragraph, or the first line after it that is not blank is indented two or
// more blanks, so it nests under the field's list item (a nested item, a second paragraph after a
// blank line, an indented code block). develop has no such line under a Status or Mode line.
function runsOn(lines, i) {
  if (continues(lines[i + 1])) return true;
  let j = i + 1;
  while (j < lines.length && !lines[j].trim()) j++;
  return /^(?: {2}|[ ]?\t)/.test(lines[j] ?? "");
}

// Whether a reader takes what follows a Mode line of its own at lines[i] for part of it
// (BL-2389): it runs on (runsOn), or the first line after it that is not blank is neither a
// heading nor a field item ("- Owner: qa", "1. **Size:** S"). A sibling item with no label
// ("- (human only)") or a paragraph after a blank line, one blank in or none, renders right under
// "Mode: agent" with nothing to set it apart.
const FIELD_ITEM = /^ ?(?:[-*+]|\d{1,9}[.)])[ \t]+[*_]{0,2}[A-Za-z][A-Za-z -]{0,30}[*_]{0,2}:/;
function modeRunsOn(lines, i) {
  if (runsOn(lines, i)) return true;
  let j = i + 1;
  while (j < lines.length && !lines[j].trim()) j++;
  return j < lines.length && !/^ {0,3}#{1,6}(?:[ \t]|$)/.test(lines[j]) && !FIELD_ITEM.test(lines[j]);
}

// Whether the next line continues the current paragraph: not blank, and not one of the blocks that
// can interrupt a paragraph (a non-empty bullet item, an item numbered 1, a heading, a quote).
function continues(next = "") {
  return Boolean(next.trim()) && !/^ {0,3}(?:[-*+][ \t]+\S|1[.)][ \t]+\S|#{1,6}(?:[ \t]|$)|>)/.test(next);
}

/**
 * Whether a backlog line reads the same to a person and to the dispatcher (BL-2371): only tab
 * and printable ASCII, and none of the markup above outside code spans. A row with any other
 * line is held (unreadable) and check.mjs fails it when it would run or count as done, so no
 * lookalike letter, bullet, blank or rendered line break can carry a field the parser misses.
 * With `whole`, code spans are not exempt either: parseBacklog sets it for the lines after one
 * whose backticks may pair across lines.
 */
export function plainRowLine(line, whole = false) {
  const text = line.endsWith("\r") ? line.slice(0, -1) : line; // a CRLF line end is not a character
  if (!/^[\t\x20-\x7e]*$/.test(text)) return false;
  if ((text.match(/`/g)?.length ?? 0) % 2) return false;
  if (opensBlock(text)) return false;
  // A quote line: the quoted paragraph runs on through the next ">" lines and through lazy lines
  // with no ">", so markup can pair across lines the parser reads apart. develop has no quote lines.
  if (inQuote(text)) return false;
  if (MATH_OPEN.test(text)) return false;
  const marked = whole || SPANS_UNCLEAR.test(text) ? text : text.replace(CODE_SPAN, "\0");
  if (/\$[\0`]|[\0`]\$/.test(marked)) return false;
  const checked = marked.replace(/\0/g, "");
  // A "$" in a code span and one outside it may pair around the span.
  if (checked.includes("$") && marked !== text && (text.match(CODE_SPAN) ?? []).some((span) => span.includes("$"))) {
    return false;
  }
  // GFM strikes text between tildes, and pairs them across the lines of a paragraph, so a "~"
  // outside code spans is refused. develop has none.
  if (checked.includes("~")) return false;
  return (
    !RENDERS_DIFFERENTLY.test(checked) && !ESCAPED_PUNCT.test(checked) && !SHORTCODE.test(checked) && !MATH_PAIR.test(checked)
  );
}

// An emoji shortcode (":warning:", ":m:", ":o2:") shows on GitHub as a picture, some of them a
// letter, so "- :m:ode: human" or "- St:a:tus:" can read as a label. develop has none outside code
// spans, so a word between colons is refused rather than guessed at. The letter is found by a
// lookahead, so the run is matched once and a colon before a long run of letters stays linear.
const SHORTCODE = /:(?=[a-z0-9_+-]*[a-z])[a-z0-9_+-]*:/i;
// GitHub renders inline math in Markdown files: "$\text{Mode: human}$" shows only "Mode: human",
// and "$\phantom{...}$" shows nothing, so a math span can hide or forge the start of a line.
// Refused: a "$" before a backslash (blanks between allowed) and "$$" (display math, which can
// span lines) anywhere on the line; outside code spans a "$" on a line whose code spans hold one
// too; a "$" next to a code span (math written "$`...`$"), or next to a backtick
// where spans are unclear; and a closed pair "$x...y$" outside code spans.
// parseBacklog also holds a "$" line that the next line continues. develop's "$" outside code spans are only "$4.99" and
// "$app_version", and inside them a "$" before a closing backtick ("`Button$`") is not math.
const MATH_OPEN = /\$\s*\\|\$\$/;
const MATH_PAIR = /\$(?=\S)[^$]*\S\$/;

// A backslash before punctuation is an escape a reader never sees ("Mode\\: human", "BL\\-200").
// develop's backlog has none outside code spans.
const ESCAPED_PUNCT = /\\[!-/:-@[-`{-~]/;
// The list and quote markers a line's content may follow, matched one at a time.
const CONTAINER_MARK = /[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))/y;
/**
 * Whether a line, after any list or quote markers, starts with "<" or a code fence. Either can
 * open a block (a raw HTML block, a fenced code block) in which backticks are not code spans and
 * the lines after it read differently, so a row with one is held (BL-2371). develop's backlog has
 * no such row line. The markers are matched one at a time, so a long run of them is linear.
 */
function inQuote(text) {
  let quote = false;
  for (CONTAINER_MARK.lastIndex = 0; CONTAINER_MARK.exec(text); ) quote ||= text[CONTAINER_MARK.lastIndex - 1] === ">";
  return quote;
}
function opensBlock(text) {
  let at = 0;
  for (CONTAINER_MARK.lastIndex = 0; CONTAINER_MARK.exec(text); ) at = CONTAINER_MARK.lastIndex;
  while (at < text.length && (text[at] === " " || text[at] === "\t")) at++;
  return text[at] === "<" || text.startsWith("```", at) || text.startsWith("~~~", at);
}

// HTML reads any number of leading zeros ("&#00000083;" is "S").
const NOTHING_TO_RENDER = /^[\x20-\x25\x27-\x29\x2b-\x3b\x3d\x3f-\x5b\x5e\x61-\x7d]*$/;
const ENTITY = /&#0*(\d{1,7});?|&#x0*([0-9a-f]{1,6});?|&([a-z][a-z0-9]{1,31});/gi;
const NAMED = { colon: ":", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
// HTML comments (closed or running to the end of the line) and tags of any length.
const MARKUP = /<!--.*?-->|<!--.*$|<[^<>]*>/g;

/**
 * The line as a reader sees it rendered (BL-2371): HTML entities decoded (a named entity other
 * than the few above shows as blank space or as a symbol, so it becomes a space), comments and
 * tags dropped, a link or image target dropped so only its text is left, struck-out text
 * dropped (a reader skips it), emphasis and code
 * markers dropped, characters that do not show removed and controls turned into spaces. Each
 * step is one linear pass.
 */
function rendered(line, keep = false) {
  // Most lines hold no markup, escape, entity or control: they read as written.
  if (NOTHING_TO_RENDER.test(line)) return line;
  const decoded = line
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(ENTITY, (m, dec, hex, name) => {
      if (name) return NAMED[name.toLowerCase()] ?? " ";
      const cp = Number.parseInt(dec ?? hex, dec ? 10 : 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
    });
  // With `keep`, only the markers go and the text between them stays: GFM strikes "~ x ~" or
  // "~~~x~~~" through only in some forms, and "< human >" is plain text, so a reader may still
  // see what the first reading drops. Callers read both and hold on either (BL-2371).
  const dropped = keep ? decoded.replace(/[<>]/g, " ") : decoded.replace(MARKUP, "").replace(/\]\([^()]*\)/g, "").replace(/~~[^~]*~~|~[^~]+~/g, "");
  return dropped.replace(/[*_~`]|[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/\p{Cc}/gu, " ");
}

/**
 * The first word a reader sees on a backlog line, as { word, value } (BL-2371). The line is
 * read as rendered, then everything before its first word that is not a letter or a digit is
 * skipped, so "-  Status:", "1. Status:", "a) Status:", "<U+2022> Status:", "- **Status:**",
 * "- <span ...>Status</span>:", "[Status](#s):", "&nbsp;Status", "| Status |", "St&#97;tus",
 * "Sta**tus**" and "Sta<U+200B>tus" all give word "status", whatever follows ("Status\\:", a
 * colon lookalike, a qualifier such as "Status (founder):"). "Mode" gives word "mode" and, as
 * value, the words after it: "agent" only when every one of them is agent ("~~agent~~ human"
 * gives "agent human"). A first word a reader takes for either
 * (looksLike: "St<U+0430>tus", "M0de") gives word "lookalike". Anything else gives {}.
 */
function readerLabel(line) {
  // Read with markup dropped and with only its markers dropped; either reading can hold the row.
  // The two differ only where the line has "<", ">", "~", a link, or an entity that decodes to one.
  const a = labelIn(rendered(line));
  const b = /[<>~\]&]/.test(line) ? labelIn(rendered(line, true)) : a;
  for (const w of ["status", "lookalike"]) if (a.word === w || b.word === w) return { word: w };
  const modes = [a, b].filter((x) => x.word === "mode");
  return modes.find((x) => x.value !== "agent") ?? modes[0] ?? {};
}

function labelIn(seen) {
  const rest = seen.slice(firstWordAt(seen));
  const word = rest.match(/^(status|mode)(?![a-z0-9])/i)?.[1].toLowerCase();
  if (word === "status") return { word };
  if (word === "mode") {
    const words = (rest.slice(4).match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.toLowerCase());
    return { word, value: words.length && words.every((w) => w === "agent") ? "agent" : words.join(" ") };
  }
  // The first word with any symbol glued to it ("$tatus", "St@tus", "M()de"), so a symbol that
  // stands in for a letter counts as a character that is not one, as a digit does.
  let from = seen.length - rest.length;
  if (from > 0 && /[\p{S}\p{P}]/u.test(seen[from - 1]) && (from === 1 || /\s/.test(seen[from - 2]))) from--;
  const first = seen.slice(from).match(/^[^\s:]{1,12}/u)?.[0];
  return first && looksLike(first) ? { word: "lookalike" } : {};
}

// Letters a reader takes for a letter of "status" or "mode" (Cyrillic and Greek lookalikes).
const CONFUSABLE = {
  "\u0405": "s", "\u0455": "s", "\u0422": "t", "\u0442": "t", "\u03a4": "t", "\u03c4": "t",
  "\u0410": "a", "\u0430": "a", "\u0391": "a", "\u03b1": "a", "\u03c5": "u", "\u057d": "u",
  "\u041e": "o", "\u043e": "o", "\u039f": "o", "\u03bf": "o", "\u0501": "d", "\u0415": "e",
  "\u0435": "e", "\u0395": "e", "\u041c": "m", "\u043c": "m", "\u039c": "m",
};

/**
 * Whether a first word that is not "status" or "mode" in plain letters is one a reader takes for
 * either (BL-2371): after compatibility folding ("\uff33tatus"), dropping accents and mapping the
 * lookalikes above, it has the same length, every ASCII letter in place, and at most a third of
 * its characters something else (a digit or another letter outside ASCII). "St\u0430tus",
 * "M0de" and "St\u00e4tus" are; "Stores", "Caf\u00e9" and "2026" are not.
 */
function looksLike(word) {
  // "status" and "mode" are 6 and 4 characters: a shorter word in plain ASCII cannot match (one
  // outside ASCII may fold into more characters, so it goes through).
  if (word.length < 4 && /^[\x00-\x7f]*$/.test(word)) return false;
  const w = [...word.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\(\)|\[\]|\{\}/g, "o")]
    .map((c) => CONFUSABLE[c] ?? c)
    .join("")
    .toLowerCase();
  return ["status", "mode"].some((target) => {
    if ([...w].length !== target.length) return false;
    let other = 0;
    for (const [i, c] of [...w].entries()) {
      if (c === target[i]) continue;
      if (/[a-z]/.test(c)) return false;
      other++;
    }
    return other <= Math.floor(target.length / 3);
  });
}

/**
 * A "Mode:" on a line of its own is not read as the row's Mode, but a reader sees it, so one that
 * does not say agent holds a row whose Status line says agent (BL-2371), as a stray "mode:" on
 * the Status line does.
 */
function holdOnModeLines(task) {
  if (task.mode !== "agent") return;
  const other = (task.modeLines ?? []).find((m) => m !== "agent");
  if (other === undefined) return;
  task.mode = other || "unset";
  (task.heldBy ??= []).push("mode");
}

/** s.replace(/\s*\([^)]*\)/g, ""), in linear time: the regex is quadratic on a run of "(" or whitespace. */
// A control, format or default-ignorable character other than a tab: none of these shows, so each
// can hide or split a word or label from a reader.
const INVISIBLE = /(?!\t)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

function countOf(s, re) {
  let n = 0;
  for (const _ of s.matchAll(re)) n++;
  return n;
}

function stripParens(s) {
  let out = "";
  let i = 0;
  for (;;) {
    const open = s.indexOf("(", i);
    const close = open < 0 ? -1 : s.indexOf(")", open + 1);
    if (close < 0) break;
    let ws = open;
    while (ws > i && isSpace(s, ws - 1)) ws--;
    out += s.slice(i, ws);
    i = close + 1;
  }
  return out + s.slice(i);
}

/** The backlog ids after every "Depends on:" on the line, each up to the next "." or the end. */
function dependsOnIds(s) {
  const ids = [];
  let end = -1; // the "." (or the end) the last range ran to; a label before it adds nothing new
  for (let p = s.indexOf("Depends on:"); p >= 0; p = s.indexOf("Depends on:", p + 1)) {
    const q = p + "Depends on:".length;
    if (q <= end) continue;
    const dot = s.indexOf(".", q);
    end = dot < 0 ? s.length : dot;
    for (const m of s.slice(q, end).matchAll(BL_RE)) ids.push(m[0]);
  }
  return ids;
}

/** The backlog ids inside every parenthesis that opens at or after `from`; an unclosed one runs to the end. */
function laterParenIds(s, from) {
  const ids = [];
  for (let open = s.indexOf("(", from); open >= 0; ) {
    let depth = 1;
    let i = open + 1;
    for (; i < s.length && depth; i++) depth += s[i] === "(" ? 1 : s[i] === ")" ? -1 : 0;
    for (const m of s.slice(open + 1, i).matchAll(BL_RE)) ids.push(m[0]);
    open = s.indexOf("(", i);
  }
  return ids;
}

/** Blockers count only when the parenthetical is nothing but backlog ids. */
function parseBlockers(text) {
  const ids = [...text.matchAll(BL_RE)].map((m) => m[0]);
  const rest = text.replace(BL_RE, "").replace(/[\s,;&]|and/g, "");
  return ids.length && rest === "" ? ids : null; // null = blocked on something else
}

export function primaryOwner(task, owners) {
  for (const o of task.owners ?? []) if (owners.has(o)) return owners.get(o);
  return undefined;
}

/**
 * Is this task one an agent may start now? `byId` maps id to task.
 * Returns { ok, reason }.
 */
export function eligibility(task, byId) {
  if (task.mode !== "agent") return { ok: false, reason: `mode ${task.mode ?? "unknown"}` };
  // A Status line a person and the dispatcher can read two ways never runs, and never counts as
  // done for a row that depends on it (BL-2367). check.mjs fails each of these, but the dispatcher
  // reads docs/BACKLOG.md as it is on the base branch, so it holds them itself.
  const why = unreadable(task);
  if (why) return { ok: false, reason: why };
  const done = (id) => byId.get(id)?.status === "done" && !unreadable(byId.get(id));
  if (task.status === "blocked") {
    if (!task.blockers) return { ok: false, reason: "blocked on a non-backlog item" };
    const open = task.blockers.filter((id) => !done(id));
    if (open.length) return { ok: false, reason: `blocked by ${open.join(", ")}` };
  } else if (task.status !== "ready") {
    return { ok: false, reason: `status ${task.status}` };
  }
  const deps = task.dependsOn.filter((id) => !done(id));
  if (deps.length) return { ok: false, reason: `depends on ${deps.join(", ")}` };
  return { ok: true };
}

/**
 * Why a row's Status line cannot be trusted, or undefined. Set by parseStatusLine: more than one
 * Status line, a line that hides or moves a field (statusHidden), a character a reader cannot see
 * (statusInvisible), another line in the row a reader takes for a Status or Mode line (statusLookalikes,
 * from parseBacklog), a first word that is not the listed value the text starts with, such as
 * "bloc\u212aed" with a Kelvin sign, which lower-cases to "blocked", or any character outside tab
 * and printable ASCII on the Status line (statusPlain). A task built by hand, with no statusText,
 * is read as it is.
 */
export function unreadable(task) {
  if (task.statusLines > 1) return `${task.statusLines} Status lines`;
  if (task.statusHidden) return "Status line hides or moves a field";
  if (task.statusInvisible) return "Status has an invisible character";
  if (task.statusLookalikes) return "a line reads as a Status or Mode line but is not one";
  if (task.statusWraps) return "Status line runs onto the next line";
  if (task.modeWraps) return "Mode line runs onto the next line or is followed by a line that is not a field";
  if (task.statusText !== undefined && statusValue(task.statusText)?.split(" ")[0] !== task.status) {
    return "Status is not a listed value";
  }
  if (task.statusPlain === false) return "Status line is not plain ASCII";
  if (task.rowUnplain) return "a line of the row is not plain text";
  return undefined;
}

/** Backlog ids already being worked on, from open PR branches and titles. */
export function takenIds(openPRs) {
  const taken = new Set();
  for (const pr of openPRs) {
    for (const s of [pr.head?.ref ?? "", pr.title ?? ""]) {
      for (const m of s.matchAll(/bl-(\d{3,4})\b/gi)) taken.add(`BL-${m[1]}`);
    }
  }
  return taken;
}

export function queueFor(handle, tasks, owners, taken, claimed = new Set(), rankRows = []) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const eligible = tasks.filter(
    (t) =>
      primaryOwner(t, owners) === handle &&
      !taken.has(t.id) &&
      !claimed.has(t.id) &&
      eligibility(t, byId).ok,
  );
  return orderByRank(eligible, rankRows);
}

// ---------- rank (docs/backlog/RANK.md) ----------

export const RANK_TIERS = ["T0", "T1", "T2", "T3"];

/**
 * Parse docs/backlog/RANK.md: a markdown table with the header `| Rank | Id | Tier | Why |`.
 * Returns the rows in file order and a list of shape problems (a row that is not
 * `| <whole number> | BL-nnn | <tier> | <why> |`). The meaning checks (unique, contiguous,
 * known ids) live in rank-check.mjs. Text before the header is ignored.
 */
export function parseRank(text) {
  const rows = [];
  const errors = [];
  let inTable = false;
  (text ?? "").split("\n").forEach((line, i) => {
    if (!/^\s*\|/.test(line)) {
      inTable = false;
      return;
    }
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (/^rank$/i.test(cells[0]) && /^id$/i.test(cells[1] ?? "")) { inTable = true; return; }
    if (!inTable || cells.every((c) => /^:?-+:?$/.test(c))) return;
    const [rank, id, tier, ...why] = cells;
    if (!/^[1-9]\d*$/.test(rank ?? "") || !/^BL-\d{3,4}$/.test(id ?? "")) {
      errors.push(`RANK.md line ${i + 1}: expected "| <rank> | BL-nnn | <tier> | <why> |", got "${line.trim().slice(0, 60)}"`);
      return;
    }
    rows.push({ rank: Number(rank), id, tier: tier ?? "", why: why.join(" | ").trim(), line: i + 1 });
  });
  return { rows, errors };
}

export function loadRank(root = ROOT) {
  const p = join(root, "docs", "backlog", "RANK.md");
  return existsSync(p) ? parseRank(readFileSync(p, "utf8")) : { rows: [], errors: [], missing: true };
}

/**
 * Order tasks for dispatch: ranked tasks first, in rank order, then every other task in its
 * input (file) order. Ranking only orders; it never makes a task eligible. A rank row for an
 * id that is not in `tasks` is ignored; a repeated id keeps its lowest rank.
 */
export function orderByRank(tasks, rankRows = []) {
  if (!rankRows.length) return tasks;
  const rankOf = new Map();
  for (const r of rankRows) if (!rankOf.has(r.id) || r.rank < rankOf.get(r.id)) rankOf.set(r.id, r.rank);
  const ranked = tasks.filter((t) => rankOf.has(t.id)).sort((a, b) => rankOf.get(a.id) - rankOf.get(b.id));
  return [...ranked, ...tasks.filter((t) => !rankOf.has(t.id))];
}

// ---------- board state (hidden JSON in the board issue body) ----------

const STATE_RE = /<!-- agents-state:([A-Za-z0-9+/=]+) -->/;

export function readState(body) {
  const m = (body ?? "").match(STATE_RE);
  if (!m) return {};
  try {
    return JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
  } catch {
    return {};
  }
}

// GitHub caps an issue body near 65,536 characters. The caches below can all be
// rebuilt from GitHub, so they go first; claims, runs and standing are never dropped.
export const STATE_LIMIT = 60000;
const REBUILDABLE = ["verdicts", "reviewfp", "drift", "d041", "lanes"];
export function writeState(state) {
  const enc = (o) => `<!-- agents-state:${Buffer.from(JSON.stringify(o)).toString("base64")} -->`;
  let out = enc(state);
  if (out.length <= STATE_LIMIT) return out;
  const slim = { ...state };
  for (const k of REBUILDABLE) {
    if (!(k in slim)) continue;
    delete slim[k];
    out = enc(slim);
    if (out.length <= STATE_LIMIT) break;
  }
  if (out.length > STATE_LIMIT) console.error(`agents-state is ${out.length} characters even without caches; the board write may fail`);
  return out;
}

// ---------- GitHub via the gh CLI (REST only) ----------

export function repoSlug(roster) {
  return process.env.GITHUB_REPOSITORY || roster.repo;
}

export function gh(path, { method = "GET", body, allowFail = false } = {}) {
  const args = ["api", "-X", method, "-H", "Accept: application/vnd.github+json", path];
  if (body !== undefined) args.push("--input", "-");
  try {
    const out = execFileSync("gh", args, {
      input: body === undefined ? undefined : JSON.stringify(body),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return out.trim() ? JSON.parse(out) : null;
  } catch (err) {
    if (allowFail) return null;
    const msg = (err.stderr || err.message || "").toString().trim();
    throw new Error(`gh ${method} ${path} failed: ${msg}`);
  }
}

/** GET every page of a list endpoint (max 1,000 items). */
export function ghAll(path, { allowFail = false } = {}) {
  const out = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const res = gh(`${path}${sep}per_page=100&page=${page}`, { allowFail });
    if (!res) break;
    const items = Array.isArray(res) ? res : res.items ?? res.workflow_runs ?? res.jobs ?? [];
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

export function labelNames(item) {
  return (item.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
}

export function agentOfPR(pr) {
  const label = labelNames(pr).find((n) => n.startsWith("agent:"));
  return label ? label.slice("agent:".length) : undefined;
}

export function journalTitle(agent) {
  return `Agent journal: ${agent.title} (${agent.handle})`;
}

export function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function todayUTC(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * A founder instruction (BL-1529). Sessions and agents post from the founder's
 * account too, so the account alone proves nothing. A comment is an instruction
 * only when all of these hold:
 * - it comes from the founder's account or the repository OWNER, as a person (not a bot);
 * - its first non-blank line is exactly `<!-- founder -->`, which the founder types;
 * - no GitHub App posted it on his behalf (performed_via_github_app is empty).
 * Anything else from that account is "unverified author" (see trustLabel).
 */
export function isFounderComment(c, roster) {
  if (!isFounderAccount(c, roster?.founder)) return false;
  if (c.performed_via_github_app) return false;
  return hasFounderMarker(c.body);
}

/**
 * A founder "Request changes" review holds a PR even with an empty body: it
 * fails closed. Same person test as isFounderComment (founder login or OWNER,
 * type User, no GitHub App) but no marker. The marker gates instructions only.
 */
export function isFounderChangesRequest(r, roster) {
  return isFounderAccount(r, roster?.founder) && !r.performed_via_github_app && r.state === "CHANGES_REQUESTED";
}

export const FOUNDER_MARKER = "<!-- founder -->";
const FOUNDER_LINE_RE = /^[ \t]*<!-- founder -->[ \t]*$/;

/** True when the first non-blank line is the founder marker and nothing else. */
export function hasFounderMarker(body) {
  // No String.trim(): it strips NBSP and BOM, which must not prefix the marker.
  const first = String(body ?? "").split(/\r?\n/).find((l) => !/^[ \t]*$/.test(l));
  return first !== undefined && FOUNDER_LINE_RE.test(first);
}

function isFounderAccount(c, founder) {
  const login = c?.user?.login ?? "";
  if (!login || c.user.type !== "User") return false;
  return (!!founder && login === founder) || c.author_association === "OWNER";
}

function isAgentIdentity(c, trust) {
  if (c?.user?.type !== "Bot" || !c.user.login) return false;
  const app = c.performed_via_github_app;
  if (trust.appClientId && app?.client_id && String(app.client_id) === trust.appClientId) return true;
  return trust.bots.has(c.user.login);
}

/** "agent", "founder-account" or "outsider", from GitHub's fields, never the text. */
export function authorKind(c, trust) {
  if (isAgentIdentity(c, trust)) return "agent";
  if (isFounderAccount(c, trust.founder)) return "founder-account";
  return "outsider";
}

/**
 * How far a comment can be believed about who wrote it: "agent" (the agents App
 * or a trusted bot), "founder" (isFounderComment), "unverified author" (the
 * founder's account without the marker: the founder or any session; show the
 * label, never obey it), or "untrusted" (anyone else).
 */
export function trustLabel(c, trust) {
  const kind = authorKind(c, trust);
  if (kind === "agent") return "agent";
  if (kind === "outsider") return "untrusted";
  return isFounderComment(c, { founder: trust.founder }) ? "founder" : "unverified author";
}

/**
 * A standing duty is worth a new run only if something it reads has changed:
 * the integration branch moved, or the founder wrote to the agent since.
 */
export function standingChanged(prev, developSha, founderNoteCount) {
  if (!prev?.develop) return true;
  return prev.develop !== developSha || founderNoteCount > 0;
}

// ---------- trust: whose text counts as an agent or founder message ----------
//
// The repository is public. Anyone can comment, so a marker such as
// `<!-- red-team:<sha> -->` or `<!-- handoff ... -->` counts only when a
// trusted identity wrote it: the founder, the agents GitHub App (matched by
// its client id, or by its bot login), or a bot named in roster.trusted_bots.
// Everything else is information, never an instruction or a verdict.

export function trustContext(roster, env = process.env) {
  const bots = new Set(roster.trusted_bots ?? ["claude[bot]"]);
  for (const b of String(env.AGENTS_BOT_LOGINS ?? "").split(",")) if (b.trim()) bots.add(b.trim());
  return { founder: roster.founder, appClientId: String(env.AGENTS_APP_CLIENT_ID ?? ""), bots };
}

export function isTrusted(c, trust) {
  const login = c?.user?.login ?? "";
  if (!login) return false;
  if (login === trust.founder || c.author_association === "OWNER") return true;
  if (c.user.type !== "Bot") return false;
  const app = c.performed_via_github_app;
  if (trust.appClientId && app?.client_id && String(app.client_id) === trust.appClientId) return true;
  return trust.bots.has(login);
}

// ---------- handoffs: how agents talk to each other ----------
//
// A handoff is an issue labelled `handoff`, `from:<handle>` and one
// `to:<handle>` label per recipient. Its body starts with
//   <!-- handoff from:<handle> to:<h1>,<h2> kind:<question|request|rfc|fyi> -->
// A recipient answers with a comment that starts with
//   <!-- handoff-reply from:<handle> status:<answered|done|declined|blocked> -->
// Spec: docs/agents/AGENT-COMMS.md.

export const HANDOFF_KINDS = ["question", "request", "rfc", "fyi"];
export const REPLY_STATUSES = ["answered", "done", "declined", "blocked"];

const HANDOFF_RE = /^\s*<!--\s*handoff\s+from:([a-z0-9-]+)\s+to:([a-z0-9,-]+)\s+kind:([a-z]+)\s*-->/;
const REPLY_RE = /^\s*<!--\s*handoff-reply\s+from:([a-z0-9-]+)\s+status:([a-z]+)\s*-->/;

export function parseHandoff(body) {
  const m = (body ?? "").match(HANDOFF_RE);
  if (!m) return undefined;
  return { from: m[1], to: m[2].split(",").filter(Boolean), kind: m[3] };
}

export function parseReply(body) {
  const m = (body ?? "").match(REPLY_RE);
  return m ? { from: m[1], status: m[2] } : undefined;
}

/** Recipients of a handoff issue, from its labels, falling back to the marker. */
export function handoffTargets(issue) {
  const fromLabels = labelNames(issue).filter((n) => n.startsWith("to:")).map((n) => n.slice(3));
  return fromLabels.length ? fromLabels : parseHandoff(issue.body)?.to ?? [];
}

/**
 * Which recipients still owe a reply. A recipient owes one until it posts a
 * trusted reply newer than the latest trusted non-reply message (the issue
 * itself, or a follow-up from the sender or the founder). Untrusted comments
 * never reopen or close anything.
 */
export function pendingTargets(issue, comments, trust) {
  const targets = handoffTargets(issue);
  const trusted = comments.filter((c) => isTrusted(c, trust));
  const pending = [];
  for (const t of targets) {
    let lastOther = new Date(issue.created_at);
    let lastReply;
    for (const c of trusted) {
      const at = new Date(c.created_at);
      const r = parseReply(c.body);
      if (r && r.from === t) lastReply = { at, status: r.status };
      else if (!r) lastOther = at > lastOther ? at : lastOther; // other recipients' replies do not reopen yours
    }
    if (!lastReply || lastReply.at < lastOther) pending.push(t);
  }
  return pending;
}

/** A handoff can be closed once every recipient has replied and the last reply is `minAgeMs` old. */
export function handoffSettled(issue, comments, trust, now = new Date(), minAgeMs = 48 * 3600_000) {
  if (!isTrusted(issue, trust)) return false;
  if (pendingTargets(issue, comments, trust).length) return false;
  const replies = comments.filter((c) => isTrusted(c, trust) && parseReply(c.body));
  const latest = new Map();
  for (const c of replies) latest.set(parseReply(c.body).from, parseReply(c.body).status);
  if ([...latest.values()].includes("blocked")) return false;
  const last = replies.at(-1);
  return !!last && now - new Date(last.created_at) >= minAgeMs;
}

// ---------- steward reviews ----------

/** Minimal glob: `**` any path, `*` any run inside one segment, `?` one character. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function matchingPaths(files, globs) {
  const res = (globs ?? []).map(globToRegExp);
  return files.filter((f) => res.some((r) => r.test(f)));
}

/** True when the body's first non-blank text is this marker (a quoted marker further down never counts). */
export function startsWithMarker(body, marker) {
  return (body ?? "").trimStart().startsWith(marker);
}

export function stewardMarker(handle, sha) {
  return `<!-- steward:${handle}:${sha} -->`;
}

/** The trusted steward verdict for this head commit, or undefined. */
export function stewardVerdict(comments, handle, sha, trust) {
  const c = comments.find((x) => isTrusted(x, trust) && startsWithMarker(x.body, stewardMarker(handle, sha)));
  if (!c) return undefined;
  return (c.body.match(/Verdict:\s*([a-z ]+)/i)?.[1] ?? "").trim().toLowerCase() || "posted";
}
