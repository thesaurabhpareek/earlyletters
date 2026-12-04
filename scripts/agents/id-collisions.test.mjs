// node --test scripts/agents/id-collisions.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addedIds, definedIds, developIds, findCollisions, nextApplyFile, selectPrs, definesIds, report, EXEC_KINDS, KINDS, nextRulingId, unknownExecPrefixes, wholeFileReader, addedTextOf, WHOLE_LIMITS, OVERFLOW, ghText, jsonText, prReport, openPrTexts, definitionCounts, byteBudget, listAll, compareFiles, liveInputs, LIST_PAGES, COMPARE_FILES_CAP } from "./id-collisions.mjs";
import { nextIds } from "./hardening.mjs";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const SCRIPT = here("./id-collisions.mjs");
const APPLY26 = here("./id-collisions.apply26.fixture.json");
const ADR0023 = here("./id-collisions.adr0023.fixture.json");
const CDESO52 = here("./id-collisions.cdeso52.fixture.json");
const REPO = here("../../");
const load = (f) => JSON.parse(readFileSync(f, "utf8"));
const run = (fx) => findCollisions({ develop: developIds(fx.develop.files, fx.develop.adrFiles), prs: fx.prs });

test("the real APPLY.md File 26 clash: #306 and #311 both add File 26", () => {
  const r = run(load(APPLY26));
  assert.deepEqual(r.collisions, [{ kind: "APPLY", id: "26", prs: [306, 311], onDevelop: false }]);
  assert.deepEqual(r.added, [
    { pr: 306, title: load(APPLY26).prs[0].title, ids: ["File 26"] },
    { pr: 311, title: load(APPLY26).prs[1].title, ids: ["File 26"] },
  ]);
  assert.deepEqual(r.unchecked, []);
});

test("the real ADR 0023 clash: #139, #146 and #150 each add an ADR 0023", () => {
  const r = run(load(ADR0023));
  assert.deepEqual(r.collisions, [{ kind: "ADR", id: "0023", prs: [139, 146, 150], onDevelop: false }]);
});

test("next-id's APPLY number counts develop and open PRs: 26 is taken by #306, so the next is 27", () => {
  const fx = load(APPLY26);
  const develop = fx.develop.files["supabase/APPLY.md"];
  assert.equal(nextApplyFile([develop]), "26");
  const added = fx.prs[0].files[0].patch.split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n");
  assert.equal(nextApplyFile([develop, added]), "27");
  assert.equal(nextApplyFile([""]), "1");
  // Old sections are headed by a migration timestamp, not a file number.
  assert.equal(nextApplyFile(["## File 20261004000000_plus_on_device_only.sql (Plus checked on the device)"]), "1");
});

test("an id a PR adds that develop already has is a collision with develop", () => {
  const develop = developIds({ "docs/DECISIONS.md": "| D-118 | Asha's website name | Decided |\n### D-118 x\n" }, ["docs/adr/0027-x.md"]);
  const prs = [
    { number: 1, files: [{ filename: "docs/DECISIONS.md", status: "modified", patch: "@@ -1 +1,2 @@\n+| D-118 | another call | Delegated |\n+| D-120 | new | Delegated |" }] },
    { number: 2, files: [{ filename: "docs/adr/0027-other.md", status: "added" }] },
  ];
  const r = findCollisions({ develop, prs });
  assert.deepEqual(r.collisions, [
    { kind: "D", id: "D-118", prs: [1], onDevelop: true },
    { kind: "ADR", id: "0027", prs: [2], onDevelop: true },
  ]);
  assert.match(report(r), /COLLISION decision D-118: added by #1 but already on develop/);
});

test("editing an existing row, or mentioning an id, is not adding it", () => {
  const files = [
    { filename: "docs/DECISIONS.md", status: "modified", patch: "-| D-099 | old text | Decided |\n+| D-099 | old text; superseded by D-100 | Decided |" },
    { filename: "docs/BACKLOG.md", status: "modified", patch: "+Depends on BL-444 and D-111.\n+#### BL-446 New task [High]\n+| BL-447 | Deferred task | v1.1 |" },
    { filename: "scripts/docs/docs.test.mjs", status: "modified", patch: "+const id = 'D-999';" },
    { filename: "supabase/APPLY.md", status: "modified", patch: "+Apply after File 25 (`20261023060000`).\n+| 2 | `20261001000000_scribe_hardening.sql` | Applied |" },
  ];
  const { ids } = addedIds(files);
  assert.deepEqual([...ids.D], []);
  assert.deepEqual([...ids.BL].sort(), [446, 447]);
  assert.deepEqual([...ids.APPLY], [2]);
  assert.equal(definesIds("scripts/docs/docs.test.mjs"), false);
  assert.equal(definesIds("docs/backlog/future/02-family-circle.md"), true);
});

test("a renamed ADR counts only when its number changes; a missing patch is reported, not guessed", () => {
  const r = addedIds([
    { filename: "docs/adr/0024-owner-backup-v1.md", status: "renamed", previous_filename: "docs/adr/0023-owner-backup-v1.md" },
    { filename: "docs/adr/0025-sync.md", status: "renamed", previous_filename: "docs/adr/0025-sync-protocol.md" },
    { filename: "docs/adr/0026-x.md", status: "modified" },
    { filename: "supabase/APPLY.md", status: "modified" },
  ]);
  assert.deepEqual([...r.ids.ADR], [24]);
  assert.deepEqual(r.unchecked, ["supabase/APPLY.md"]);
});

test("only PRs that can land on develop are compared: into develop, or stacked on one", () => {
  const pr = (number, base, head) => ({ number, base: { ref: base }, head: { ref: head } });
  const all = [pr(1, "develop", "a"), pr(2, "a", "b"), pr(3, "b", "c"), pr(4, "main", "web"), pr(5, "old-branch", "d")];
  assert.deepEqual(selectPrs(all).map((p) => p.number), [1, 2, 3]);
});

test("the CLI reads a fixture, prints the clash and exits 1, and --json gives the same result", () => {
  let out = "";
  let code = 0;
  try {
    execFileSync(process.execPath, [SCRIPT, "--fixture", APPLY26], { encoding: "utf8" });
  } catch (err) {
    code = err.status;
    out = err.stdout;
  }
  assert.equal(code, 1);
  assert.match(out, /COLLISION APPLY\.md File 26: added by #306, #311\./);
  const json = (() => {
    try {
      execFileSync(process.execPath, [SCRIPT, "--fixture", ADR0023, "--json"], { encoding: "utf8" });
    } catch (err) {
      return JSON.parse(err.stdout);
    }
  })();
  assert.deepEqual(json.collisions.map((c) => c.id), ["0023"]);
});

test("a stacked PR does not clash with its own parent: ids an ancestor adds belong to the ancestor", () => {
  const develop = developIds({ "docs/DECISIONS.md": "### D-100 x\n" }, []);
  const add = (id) => ({ filename: "docs/DECISIONS.md", status: "modified", patch: `@@ -1 +1,2 @@\n+### ${id} new` });
  const prs = [
    { number: 164, files: [add("D-130")] },
    // #167 is stacked on #164 and compared with develop, so its diff repeats #164's D-130.
    { number: 167, parent: 164, files: [add("D-130"), add("D-131")] },
    // #168 is stacked on #167: it repeats both ancestors' ids.
    { number: 168, parent: 167, files: [add("D-130"), add("D-131"), add("D-132")] },
    // An unrelated PR that really does add D-131 still clashes with #167.
    { number: 200, files: [add("D-131")] },
  ];
  const r = findCollisions({ develop, prs });
  assert.deepEqual(r.collisions, [{ kind: "D", id: "D-131", prs: [167, 200], onDevelop: false }]);
  assert.deepEqual(r.added.map((a) => [a.pr, a.ids]), [[164, ["D-130"]], [167, ["D-131"]], [168, ["D-132"]], [200, ["D-131"]]]);
});

const RULINGS = "docs/agents/cto/RULINGS.md";
const PLAN = "docs/qa/DEVICE_TEST_PLAN.md";
const addTo = (filename, ...lines) => ({ filename, status: "modified", patch: `@@ -1 +1,${lines.length + 1} @@\n${lines.map((l) => `+${l}`).join("\n")}` });
const develop2 = () => developIds({ [RULINGS]: "### CR-47 Audit (1 Nov 2026)\n### CR-16 to CR-18 (31 Oct 2026)\n", [PLAN]: "### S1-131 App lock\n" }, []);

test("CR: two PRs adding CR-48 collide (8 Nov: #591 and #592); a third adding CR-49 twice-over does not collide with itself", () => {
  const prs = [
    { number: 591, files: [addTo(RULINGS, "### CR-48 Merge path (8 Nov 2026)")] },
    { number: 592, files: [addTo(RULINGS, "### CR-48 Merge path again"), addTo(RULINGS, "### CR-49 Other")] },
  ];
  const r = findCollisions({ develop: develop2(), prs });
  assert.deepEqual(r.collisions, [{ kind: "CR", id: "CR-48", prs: [591, 592], onDevelop: false }]);
  assert.deepEqual(r.added.map((a) => a.ids), [["CR-48"], ["CR-48", "CR-49"]]);
});

test("CR: a PR reusing a develop CR id, including one inside a range heading, collides with develop", () => {
  const prs = [{ number: 7, files: [addTo(RULINGS, "### CR-47 Reused", "### CR-17 Inside the range", "| CR-50 | table form | x |")] }];
  const r = findCollisions({ develop: develop2(), prs });
  assert.deepEqual(r.collisions.map((c) => [c.id, c.onDevelop]), [["CR-17", true], ["CR-47", true]]);
});

test("CR: mentions and the register's three-digit CR-001 rows are not definitions", () => {
  const lines = ["The CR-48 ruling says so.", "- **CR-48** and CR-49 apply", "| CR-001 | COPPA |", "### CR-001 heading", "text ### CR-48"];
  assert.equal(definedIds("CR", RULINGS, lines).size, 0);
  assert.equal(definedIds("CR", "docs/legal/compliance-register.md", ["### CR-48 x"]).size, 0);
});

test("S1: two PRs adding device row S1-132 collide (heading and table form); catalog mentions do not count", () => {
  const prs = [
    { number: 665, files: [addTo(PLAN, "### S1-132 StoreKit robustness")] },
    { number: 699, files: [addTo(PLAN, "| S1-132 | row |")] },
    { number: 700, files: [addTo("docs/qa/release-test-catalog.csv", "RT-PAY-17,Purchase,x,error,P0,both,device,local,REF,S1-132,planned,a,b"), addTo(PLAN, "Covered by S1-132 and | S1-133 mention")] },
  ];
  const r = findCollisions({ develop: develop2(), prs });
  assert.deepEqual(r.collisions, [{ kind: "S1", id: "S1-132", prs: [665, 699], onDevelop: false }]);
  assert.match(report(r), /COLLISION device row S1-132: added by #665, #699\./);
});

test("--pr N: exit 1 only when PR N is in a collision; default output is unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "idc-"));
  try {
    const fx = join(dir, "fx.json");
    writeFileSync(fx, JSON.stringify({
      develop: { files: { [RULINGS]: "### CR-47 x\n" }, adrFiles: [] },
      prs: [
        { number: 1, files: [addTo(RULINGS, "### CR-48 a")] },
        { number: 2, files: [addTo(RULINGS, "### CR-48 b")] },
        { number: 3, files: [addTo(RULINGS, "### CR-49 c")] },
      ],
    }));
    const run = (...a) => {
      try {
        return { code: 0, out: execFileSync(process.execPath, [SCRIPT, "--fixture", fx, ...a], { encoding: "utf8" }) };
      } catch (e) {
        return { code: e.status, out: e.stdout };
      }
    };
    const bad = run("--pr", "2");
    assert.equal(bad.code, 1);
    assert.match(bad.out, /COLLISION CTO ruling CR-48: added by #1, #2\./);
    const ok = run("--pr", "3");
    assert.equal(ok.code, 0);
    assert.match(ok.out, /PR #3 adds no id/);
    assert.equal(run("--pr", "99").code, 2);
    const all = run();
    assert.equal(all.code, 1);
    assert.match(all.out, /Ids added by open PRs:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// BL-2276: CR ids above 99 and the exec seats' ruling ids. CR-239 records the clash that showed the gap.
const EXEC = "docs/agents/exec/RULINGS.md";
const develop3 = () =>
  developIds(
    {
      [RULINGS]: "### CR-47 Audit\n### CR-16 to CR-18 (31 Oct 2026)\n### CR-230 Stream 4 (27 Nov 2026)\n### CR-241 x\n",
      [EXEC]: "### CPO-105 x\n### CPrivO-61 x\n### CDesO-65 x\n### CDO-33 x\n### CR-144 Standing delegation\n",
      "docs/legal/compliance-register.md": "| CR-001 | COPPA |\n### CR-002 x\n",
    },
    [],
  );

test("CR: two open PRs claiming the same three-digit CR-246 collide, and reusing develop's CR-230 collides with develop", () => {
  const prs = [
    { number: 2301, files: [addTo(RULINGS, "### CR-246 First claim (4 Dec 2026)")] },
    { number: 2302, files: [addTo(RULINGS, "### CR-246 Second claim", "### CR-230 Reused")] },
  ];
  const r = findCollisions({ develop: develop3(), prs });
  assert.deepEqual(r.collisions, [
    { kind: "CR", id: "CR-230", prs: [2302], onDevelop: true },
    { kind: "CR", id: "CR-246", prs: [2301, 2302], onDevelop: false },
  ]);
  assert.match(report(r), /COLLISION CTO ruling CR-246: added by #2301, #2302\./);
});

test("CR: a two-digit clash still works next to three-digit ids, and a three-digit range heading defines each id", () => {
  const prs = [
    { number: 1, files: [addTo(RULINGS, "### CR-48 a", "### CR-250 to CR-252 (5 Dec 2026)")] },
    { number: 2, files: [addTo(RULINGS, "### CR-48 b", "| CR-251 | table form | x |", "### CR-5 one digit, as CR-1 to CR-9 are")] },
  ];
  const r = findCollisions({ develop: develop3(), prs });
  assert.deepEqual(r.collisions.map((c) => [c.id, c.prs]), [["CR-48", [1, 2]], ["CR-251", [1, 2]]]);
  assert.deepEqual(r.added.map((a) => a.ids), [["CR-48", "CR-250", "CR-251", "CR-252"], ["CR-5", "CR-48", "CR-251"]]);
});

test("CR: the docs/legal CR-001 family never counts, in docs/legal or as a zero-padded heading in RULINGS.md", () => {
  assert.equal(developIds({ "docs/legal/compliance-register.md": "| CR-001 | COPPA |\n### CR-001 x\n### CR-230 x\n" }, []).CR.size, 0);
  assert.equal(definedIds("CR", RULINGS, ["### CR-001 x", "| CR-002 | y |", "### CR-001 to CR-003 z", "### CR-0230 w"]).size, 0);
  const prs = [
    { number: 1, files: [addTo("docs/legal/compliance-register.md", "| CR-001 | COPPA again |", "### CR-002 x")] },
    { number: 2, files: [addTo("docs/legal/compliance-register.md", "| CR-001 | COPPA |")] },
  ];
  const r = findCollisions({ develop: develop3(), prs });
  assert.deepEqual(r.collisions, []);
  assert.deepEqual(r.added, []);
});

test("exec: two open PRs claiming the same CPrivO-62 collide, and reusing develop's CPO-105 collides with develop", () => {
  const prs = [
    { number: 10, files: [addTo(EXEC, "### CPrivO-62 First claim (4 Dec 2026, CPrivO)")] },
    { number: 11, files: [addTo(EXEC, "### CPrivO-62 Second claim", "### CPO-105 Reused", "### CPO-106 New")] },
  ];
  const r = findCollisions({ develop: develop3(), prs });
  assert.deepEqual(r.collisions, [
    { kind: "CPO", id: "CPO-105", prs: [11], onDevelop: true },
    { kind: "CPrivO", id: "CPrivO-62", prs: [10, 11], onDevelop: false },
  ]);
  assert.match(report(r), /COLLISION exec ruling CPrivO-62: added by #10, #11\./);
});

test("exec: CDO-5 and CDesO-5, or CPO-5 and CPrivO-5, are different ids and never collide", () => {
  const prs = [
    { number: 20, files: [addTo(EXEC, "### CDO-5 Data", "### CPO-5 Product")] },
    { number: 21, files: [addTo(EXEC, "### CDesO-5 Design", "### CPrivO-5 Privacy")] },
  ];
  const r = findCollisions({ develop: developIds({}, []), prs });
  assert.deepEqual(r.collisions, []);
  assert.deepEqual(r.added.map((a) => a.ids), [["CPO-5", "CDO-5"], ["CPrivO-5", "CDesO-5"]]);
  assert.equal(definedIds("CDO", EXEC, ["### CDesO-5 x"]).size, 0);
  assert.equal(definedIds("CPO", EXEC, ["### CPrivO-5 x"]).size, 0);
  assert.equal(definedIds("CDesO", EXEC, ["### CDO-5 x"]).size, 0);
});

test("exec: ids count only in the exec log, as headings; mentions and other files do not define one", () => {
  assert.equal(definedIds("CPO", RULINGS, ["### CPO-1 x"]).size, 0);
  assert.equal(definedIds("CPO", EXEC, ["Per CPO-10 and CPrivO-12.", "- **CPO-10** applies", "text ### CPO-11", "### CPO-0 x", "### CPO-12-a x"]).size, 0);
  assert.deepEqual([...definedIds("CPO", EXEC, ["### CPO-59 to CPO-61 (range)"])], [59, 60, 61]);
  assert.deepEqual([...definedIds("CDesO", EXEC, ["### CDesO-52 to 54 (range)"])], [52, 53, 54]);
});

test("the real CDesO-52 to 54 clash (CR-239): #2163 and #2167 both add them; the CMO and CPrivO ids #2163 adds are free", () => {
  const r = run(load(CDESO52));
  assert.deepEqual(r.collisions, ["CDesO-52", "CDesO-53", "CDesO-54"].map((id) => ({ kind: "CDesO", id, prs: [2163, 2167], onDevelop: false })));
  assert.deepEqual(r.added[0].ids, ["CPrivO-59", "CPrivO-60", "CDesO-52", "CDesO-53", "CDesO-54", "CDesO-55", "CDesO-56", "CMO-23", "CMO-24"]);
});

test("every exec heading prefix in docs/agents/exec/RULINGS.md is a kind, and every such heading defines an id", () => {
  const text = readFileSync(join(REPO, EXEC), "utf8");
  const lines = text.split("\n");
  assert.deepEqual([...unknownExecPrefixes(EXEC, lines)], [], "add the new seat to EXEC_KINDS in id-collisions.mjs");
  const heads = lines.filter((l) => /^#{2,4} +C[A-Za-z]{0,6}O-\d/.test(l));
  assert.ok(heads.length > 250, `expected the exec log's ruling headings, found ${heads.length}`);
  for (const l of heads) {
    const prefix = /^#{2,4} +(C[A-Za-z]{0,6}O)-/.exec(l)[1];
    assert.equal(definedIds(prefix, EXEC, [l]).size, 1, `no id read from: ${l.slice(0, 60)}`);
  }
  for (const k of EXEC_KINDS) assert.ok(KINDS.includes(k));
});

test("every CR heading in docs/agents/cto/RULINGS.md, the one- and three-digit ones included, defines an id", () => {
  const lines = readFileSync(join(REPO, RULINGS), "utf8").split("\n").filter((l) => /^#{2,4} +CR-\d/.test(l));
  const ids = definedIds("CR", RULINGS, lines);
  assert.ok([...ids].filter((n) => n >= 100).length > 80, "the three-digit CR ids, CR-100 on");
  for (let n = 1; n <= 9; n++) assert.ok(ids.has(n), `CR-${n}`);
  for (const l of lines) assert.ok(definedIds("CR", RULINGS, [l]).size >= 1, `no id read from: ${l.slice(0, 60)}`);
});

test("a heading with an exec prefix the script does not know is reported, not skipped", () => {
  const r = findCollisions({ develop: developIds({}, []), prs: [{ number: 30, files: [addTo(EXEC, "### CTO-1 New seat", "### CPO-1 Known")] }] });
  assert.deepEqual(r.unknown, [{ pr: 30, file: EXEC, prefix: "CTO" }]);
  assert.match(report(r), /unknown: #30 docs\/agents\/exec\/RULINGS\.md heads a ruling CTO-n, but CTO is not in EXEC_KINDS/);
  assert.deepEqual([...unknownExecPrefixes(RULINGS, ["### CTO-1 x"])], []);
});

test("next-id's CR and exec numbers count develop and open PRs", () => {
  assert.equal(nextRulingId("CR", ["### CR-47 x\n### CR-241 y\n", "### CR-246 open PR"]), "CR-247");
  assert.equal(nextRulingId("CR", ["### CR-16 to CR-18 x"]), "CR-19");
  assert.equal(nextRulingId("CPrivO", ["### CPrivO-61 x\n### CPO-200 y\n### CDesO-90 z\n"]), "CPrivO-62");
  assert.equal(nextRulingId("CDO", ["### CDesO-65 x\n### CDO-33 y\n"]), "CDO-34");
  assert.equal(nextRulingId("CBO", [""]), "CBO-1");
  assert.throws(() => nextRulingId("BL", [""]), /not CR or an exec kind/);
});

test("a joint heading defines every id in its leading list (#2281: CDesO-66 / CPrivO-64)", () => {
  const head = "### CDesO-66 / CPrivO-64 BL-777: the VoiceOver line after Erase everything, read against the code (4 Dec 2026)";
  assert.deepEqual([...definedIds("CDesO", EXEC, [head])], [66]);
  assert.deepEqual([...definedIds("CPrivO", EXEC, [head])], [64]);
  assert.equal(definedIds("CPO", EXEC, [head]).size, 0);
  assert.equal(definedIds("CDO", EXEC, [head]).size, 0);
  // next-id counts the second seat too, so it does not hand out CPrivO-64 again.
  assert.equal(nextRulingId("CPrivO", ["### CPrivO-63 x\n", head]), "CPrivO-65");
  assert.equal(nextRulingId("CDesO", ["### CDesO-65 x\n", head]), "CDesO-67");
  // A second PR claiming CPrivO-64 is a collision with the joint heading.
  const r = findCollisions({
    develop: developIds({}, []),
    prs: [
      { number: 2281, files: [addTo(EXEC, head)] },
      { number: 40, files: [addTo(EXEC, "### CPrivO-64 Another privacy ruling")] },
    ],
  });
  assert.deepEqual(r.collisions, [{ kind: "CPrivO", id: "CPrivO-64", prs: [40, 2281], onDevelop: false }]);
  // Three seats, CR in the CTO log, and an unknown seat inside the list.
  assert.deepEqual([...definedIds("CMO", EXEC, ["### CPO-7 / CDesO-8 / CMO-9 x"])], [9]);
  assert.deepEqual([...definedIds("CR", RULINGS, ["### CR-250 / CR-251 x"])].sort((a, b) => a - b), [250, 251]);
  assert.deepEqual([...unknownExecPrefixes(EXEC, ["### CPO-7 / CTO-3 x"])], ["CTO"]);
  // Only the leading list counts: a later mention, a padded or suffixed id, or a slash without an id does not.
  assert.equal(definedIds("CPrivO", EXEC, ["### CDesO-66 note: see CPrivO-64 / CPO-1"]).size, 0);
  assert.equal(definedIds("CPrivO", EXEC, ["### CDesO-66 / CPrivO-064 x"]).size, 0);
  assert.equal(definedIds("CPrivO", EXEC, ["### CDesO-66 / CPrivO-64-a x"]).size, 0);
});

// GitHub sends no patch for a large file: #2228 changes docs/BACKLOG.md (about 2.2 MB) and its files list has
// "patch": null, so its BL-2251 to BL-2258 were never read and the clash with another open PR was missed.
const BACKLOG = "docs/BACKLOG.md";
const BASE_BACKLOG = ["# Backlog", "", "#### BL-2249 Older task [High]", "Depends on BL-2100.", "#### BL-2250 Asha's reminder copy [Low]", ""].join("\n");
const blHeads = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `#### BL-${from + i} Follow-up ${i + 1} [Medium]`).join("\n");
const HEAD_BACKLOG = `${BASE_BACKLOG}\n${blHeads(2251, 2258)}\n`;
const noPatch = { filename: BACKLOG, status: "modified", patch: null, changes: 513 };
// The compare answer the reader takes the merge base from, and its size in bytes.
const MB = (sha) => JSON.stringify({ merge_base_commit: { sha } });
const MB_BYTES = MB("0".repeat(40)).length;

test("#2228: a BACKLOG.md with no patch is read whole at the head, and its BL-2251 clashes with another PR's", () => {
  const prs = [
    { number: 2228, title: "docs: backlog follow-ups", files: [noPatch] },
    { number: 2300, title: "docs: one more task", files: [{ filename: BACKLOG, status: "modified", patch: "@@ -1 +1,2 @@\n+#### BL-2251 Another task [High]" }] },
  ];
  const develop = developIds({ [BACKLOG]: BASE_BACKLOG }, []);
  // Before: no reader, so the file is only listed as unchecked and the clash is missed.
  const before = findCollisions({ develop, prs });
  assert.deepEqual(before.collisions, []);
  assert.deepEqual(before.unchecked, [{ pr: 2228, file: BACKLOG }]);
  // After: the reader gives the file at the PR head and at its merge base.
  const asked = [];
  const readWhole = (pr, f) => (asked.push([pr.number, f.filename]), pr.number === 2228 ? { head: HEAD_BACKLOG, base: BASE_BACKLOG } : null);
  const r = findCollisions({ develop, prs, readWhole });
  assert.deepEqual(asked, [[2228, BACKLOG]]);
  assert.deepEqual(r.collisions, [{ kind: "BL", id: "BL-2251", prs: [2228, 2300], onDevelop: false }]);
  assert.deepEqual(r.unchecked, []);
  assert.deepEqual(r.whole, [{ pr: 2228, file: BACKLOG }]);
  assert.deepEqual(r.added[0].ids, ["BL-2251", "BL-2252", "BL-2253", "BL-2254", "BL-2255", "BL-2256", "BL-2257", "BL-2258"]);
  const text = report(r);
  assert.match(text, /COLLISION backlog BL-2251: added by #2228, #2300\./);
  assert.match(text, /read whole at head: #2228 docs\/BACKLOG\.md/);
  assert.doesNotMatch(text, /unchecked:/);
});

test("read whole: an id defined at the merge base and edited at the head is not added; an added file has an empty base", () => {
  const head = BASE_BACKLOG.replace("#### BL-2250 Asha's reminder copy [Low]", "#### BL-2250 Asha's reminder copy, reworded [High]") + "#### BL-2259 New [Low]\n";
  const r = addedIds([noPatch], () => ({ head, base: BASE_BACKLOG }));
  assert.deepEqual([...r.ids.BL], [2259]);
  assert.deepEqual(r.unchecked, []);
  assert.deepEqual(r.whole, [BACKLOG]);
  // A new exec seat inside a file read whole is reported too, but only when the head brings it.
  const exec = addedIds([{ filename: EXEC, status: "modified" }], () => ({ head: "### CTO-1 New seat\n### CPO-9 x\n", base: "" }));
  assert.deepEqual([...exec.ids.CPO], [9]);
  assert.deepEqual(exec.unknown, [{ file: EXEC, prefix: "CTO" }]);
});

test("read whole: a failed fetch keeps the file unchecked and adds nothing; a removed file is never fetched", () => {
  let calls = 0;
  const failing = () => (calls++, null);
  const r = addedIds([noPatch, { filename: "docs/backlog/old.md", status: "removed" }], failing);
  assert.equal(calls, 1);
  assert.deepEqual([...r.ids.BL], []);
  assert.deepEqual(r.unchecked, [BACKLOG, "docs/backlog/old.md"]);
  assert.deepEqual(r.whole, []);
  // Half a read (no base) is a failure too, never a pass.
  assert.deepEqual(addedIds([noPatch], () => ({ head: HEAD_BACKLOG, base: null })).unchecked, [BACKLOG]);
  const c = findCollisions({ develop: developIds({}, []), prs: [{ number: 2228, files: [noPatch] }], readWhole: failing });
  assert.deepEqual(c.unchecked, [{ pr: 2228, file: BACKLOG }]);
  assert.match(report(c), /unchecked: #2228 docs\/BACKLOG\.md \(GitHub sent no patch/);
});

test("the live reader asks gh for the merge base and the raw file, as argument arrays, and fails closed", () => {
  const HEAD = "a".repeat(40);
  const BASE = "b".repeat(40);
  const files = { [`${HEAD}:${BACKLOG}`]: HEAD_BACKLOG, [`${BASE}:${BACKLOG}`]: BASE_BACKLOG, [`${BASE}:docs/backlog/old name.md`]: "#### BL-2001 x\n" };
  const calls = [];
  const fetchText = (args) => {
    calls.push(args);
    assert.ok(Array.isArray(args));
    if (args[0].includes("/compare/")) return MB(BASE);
    assert.deepEqual(args.slice(0, 2), ["-H", "Accept: application/vnd.github.raw"]);
    const m = /^repos\/o\/r\/contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(args[2]);
    return files[`${m[2]}:${decodeURIComponent(m[1])}`] ?? null;
  };
  const read = wholeFileReader("o/r", fetchText);
  assert.deepEqual(read(HEAD, noPatch), { head: HEAD_BACKLOG, base: BASE_BACKLOG });
  assert.deepEqual(calls[0], [`repos/o/r/compare/develop...${HEAD}?per_page=1`]);
  assert.equal(calls[2][2], `repos/o/r/contents/docs/BACKLOG.md?ref=${BASE}`);
  // The merge base is fetched once per head.
  read(HEAD, noPatch);
  assert.equal(calls.filter((a) => a[0].includes("/compare/")).length, 1);
  // A renamed file is read at its old path at the base; an added one has an empty base.
  files[`${HEAD}:docs/backlog/new.md`] = "#### BL-2001 x\n#### BL-2002 y\n";
  assert.deepEqual(read(HEAD, { filename: "docs/backlog/new.md", status: "renamed", previous_filename: "docs/backlog/old name.md" }), { head: files[`${HEAD}:docs/backlog/new.md`], base: "#### BL-2001 x\n" });
  assert.ok(calls.some((a) => a[2] === `repos/o/r/contents/docs/backlog/old%20name.md?ref=${BASE}`));
  assert.deepEqual(read(HEAD, { filename: "docs/backlog/new.md", status: "added" }), { head: files[`${HEAD}:docs/backlog/new.md`], base: "" });
  // Any failure is null: the head file is missing, the base file is missing, or the merge base cannot be read.
  assert.equal(read(HEAD, { filename: "docs/DECISIONS.md", status: "modified" }), null);
  assert.equal(read(HEAD, { filename: "docs/backlog/new.md", status: "modified" }), null);
  assert.equal(wholeFileReader("o/r", () => null)(HEAD, noPatch), null);
  assert.equal(wholeFileReader("o/r", () => "not a sha\n")(HEAD, noPatch), null);
  assert.equal(wholeFileReader("o/r", (a) => (a[0].includes("/compare/") ? MB("main") : HEAD_BACKLOG))(HEAD, noPatch), null);
  assert.equal(read(undefined, noPatch), null);
});

test("next-id counts ids read whole at a PR head, and a file it cannot read is named, not silently skipped", () => {
  assert.equal(nextIds([BASE_BACKLOG]).BL, "BL-2251");
  // Today's path: no patch, so nothing is counted and next-id would hand out BL-2251 again.
  assert.equal(addedTextOf(noPatch, undefined), "");
  const counted = addedTextOf(noPatch, () => ({ head: HEAD_BACKLOG, base: BASE_BACKLOG }));
  assert.equal(nextIds([BASE_BACKLOG, counted]).BL, "BL-2259");
  // A patch still counts only its added lines.
  assert.equal(addedTextOf({ filename: BACKLOG, patch: "-#### BL-2300 gone\n+#### BL-2260 x" }, () => assert.fail("a patch is enough")), "#### BL-2260 x");
  const unread = [];
  assert.equal(addedTextOf(noPatch, () => null, (f) => unread.push(f.filename)), "");
  assert.deepEqual(unread, [BACKLOG]);
  let removedReads = 0;
  assert.equal(addedTextOf({ filename: BACKLOG, status: "removed" }, () => (removedReads++, { head: "#### BL-9999 x", base: "" })), "");
  assert.equal(removedReads, 0, "a removed file is not fetched");
  assert.equal(nextRulingId("CR", ["### CR-47 x\n", addedTextOf({ filename: RULINGS, status: "modified" }, () => ({ head: "### CR-47 x\n### CR-260 y\n", base: "### CR-47 x\n" }))]), "CR-261");
});

test("reading a 2.2 MB BACKLOG.md whole stays fast", () => {
  const lines = [];
  for (let i = 1, size = 0; size < 2.3e6 && i < 9000; i++) {
    const block = [`#### BL-${i} Task ${i} for the Asha family's book [Medium]`, "", `Depends on BL-${Math.max(1, i - 1)} and D-101. ${"Plain words about the task. ".repeat(8)}`, "| a | b |", ""];
    lines.push(...block);
    size += block.join("\n").length + 1;
  }
  const base = lines.join("\n");
  const head = `${base}\n${blHeads(9001, 9008)}\n`;
  assert.ok(base.length > 2.2e6);
  const t0 = performance.now();
  const r = addedIds([noPatch], () => ({ head, base }));
  const ms = performance.now() - t0;
  assert.deepEqual([...r.ids.BL], [9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008]);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)} ms`);
});

test("a hostile file read whole cannot crash the run: a huge line, 200,000 ids, a throwing reader", () => {
  // An 8 MB heading line in the exec log once overflowed the joint-heading regex's stack.
  const huge = "### " + "CPO-1 / ".repeat(1_000_000) + "CPO-2 x";
  const r = addedIds([{ filename: EXEC, status: "modified" }], () => ({ head: `### CPO-5 x\n${huge}\n`, base: "" }));
  // Only the line's first 1 KB is read for a joint list, so the CPO-2 at its far end is not; CPO-1 at its start is.
  assert.deepEqual([...r.ids.CPO].sort((a, b) => a - b), [1, 5]);
  assert.deepEqual(r.whole, [EXEC]);
  assert.equal(nextRulingId("CPO", [huge]), "CPO-2");
  // More matches than a spread argument list takes: next-id's max must not throw.
  assert.equal(nextIds(["#### BL-100 x\n".repeat(200_000) + "#### BL-2400 y\n"]).BL, "BL-2401");
  // A reader or scan that throws leaves the file unchecked, in both scripts.
  const boom = () => {
    throw new RangeError("boom");
  };
  const t = addedIds([noPatch], boom);
  assert.deepEqual(t.unchecked, [BACKLOG]);
  assert.deepEqual(t.whole, []);
  const unread = [];
  assert.equal(addedTextOf(noPatch, boom, (f) => unread.push(f.filename)), "");
  assert.deepEqual(unread, [BACKLOG]);
});

test("whole reads have a per-run budget, a checked head sha and no dot segments", () => {
  const HEAD = "c".repeat(40);
  const BASE = "d".repeat(40);
  let contentCalls = 0;
  const fetchText = (args) => {
    if (args[0].includes("/compare/")) return MB(BASE);
    contentCalls++;
    return "#### BL-2001 x\n";
  };
  const read = wholeFileReader("o/r", fetchText, { files: 2, bytes: 1024 });
  assert.ok(read(HEAD, noPatch));
  assert.ok(read(HEAD, noPatch));
  assert.equal(read(HEAD, noPatch), null, "the third file is over the file budget");
  const small = wholeFileReader("o/r", () => "x".repeat(600), { files: 10, bytes: 1000 });
  const smallBase = wholeFileReader("o/r", (a) => (a[0].includes("/compare/") ? MB(BASE) : "x".repeat(600)), { files: 10, bytes: 1000 });
  assert.equal(small(HEAD, noPatch), null, "no merge base, nothing read");
  assert.equal(smallBase(HEAD, noPatch), null, "head and base together pass the byte budget");
  assert.equal(smallBase(HEAD, noPatch), null, "and the budget stays spent");
  // The head sha must be 40 hex; a path git would refuse never reaches the API.
  contentCalls = 0;
  const fresh = wholeFileReader("o/r", fetchText);
  for (const sha of ["main", "c".repeat(39), `${HEAD}?x=1`, `../${HEAD}`]) assert.equal(fresh(sha, noPatch), null, sha);
  for (const name of ["docs/../docs/BACKLOG.md", "docs/./BACKLOG.md", "docs//BACKLOG.md", ".."]) assert.equal(fresh(HEAD, { filename: name, status: "modified" }), null, name);
  assert.equal(fresh(HEAD, { filename: "docs/backlog/new.md", status: "renamed", previous_filename: "docs/../x.md" }), null);
  assert.equal(fresh(HEAD, { filename: "docs/backlog/\ud800.md", status: "added" }), null, "a lone surrogate");
  assert.equal(contentCalls, 0);
  assert.deepEqual(WHOLE_LIMITS, { files: 20, bytes: 50 * 1024 * 1024 });
});

test("an unknown exec prefix already at the merge base is not reported again", () => {
  const r = addedIds([{ filename: EXEC, status: "modified" }], () => ({ head: "### CTO-1 old\n### CXO-2 new\n", base: "### CTO-1 old\n" }));
  assert.deepEqual(r.unknown, [{ file: EXEC, prefix: "CXO" }]);
});

test("the byte budget counts bytes, caps each call at what is left, and is spent by a call that overflowed", () => {
  const HEAD = "e".repeat(40);
  const BASE = "f".repeat(40);
  const caps = [];
  let n = 0;
  const fetchText = (args, cap) => {
    if (args[0].includes("/compare/")) return MB(BASE);
    caps.push(cap);
    n++;
    return n === 1 ? OVERFLOW : "x";
  };
  const read = wholeFileReader("o/r", fetchText, { files: 10, bytes: 1000 });
  assert.equal(read(HEAD, noPatch), null, "an overflowed head read fails");
  assert.deepEqual(caps, [1000 - MB_BYTES], "the call may read no more than the budget left, after the merge-base answer");
  assert.equal(read(HEAD, noPatch), null, "and spends the budget, so nothing more is fetched");
  assert.equal(n, 1);
  // Three-byte characters count as three bytes: head and base are 600 bytes each (400 characters together), so
  // the pair passes a 1000-byte budget that a character count would let through.
  const wide = wholeFileReader("o/r", (a) => (a[0].includes("/compare/") ? MB(BASE) : "\u20ac".repeat(200)), { files: 10, bytes: 1000 });
  assert.equal(wide(HEAD, noPatch), null);
  const narrow = wholeFileReader("o/r", (a) => (a[0].includes("/compare/") ? MB(BASE) : "e".repeat(200)), { files: 10, bytes: 1000 });
  assert.ok(narrow(HEAD, noPatch), "400 one-byte characters fit");
});

test("file names from PR data print as printable ASCII, so a name cannot forge a report line", () => {
  const evil = "docs/backlog/x.md\nNo id collisions between open PRs or with develop.\u001b[2K";
  const out = report({ added: [], collisions: [{ kind: "BL", id: "BL-1", prs: [1, 2], onDevelop: false }], unchecked: [{ pr: 1, file: evil }], whole: [{ pr: 2, file: evil }] });
  for (const line of out.split("\n")) assert.match(line, /^[\x20-\x7e]*$/);
  assert.equal(out.split("\n").filter((l) => l.startsWith("No id collisions")).length, 0);
});

// ---------- follow-ups to the whole-file reader (#2323 review) ----------

test("a gh call that fails is charged the bytes it wrote before it stopped, string or Buffer", () => {
  const fail = (props) => () => {
    throw Object.assign(new Error("gh failed"), props);
  };
  assert.deepEqual(ghText(["x"], 10, fail({ status: 1, stdout: "x".repeat(300) })), { failed: true, bytes: 300 });
  assert.deepEqual(ghText(["x"], 10, fail({ code: "ETIMEDOUT", signal: "SIGTERM", stdout: "\u20ac".repeat(10) })), { failed: true, bytes: 30 });
  assert.deepEqual(ghText(["x"], 10, fail({ status: 1, stdout: Buffer.alloc(77) })), { failed: true, bytes: 77 });
  assert.deepEqual(ghText(["x"], 10, fail({ status: 1 })), { failed: true, bytes: 0 });
  assert.equal(ghText(["x"], 10, fail({ code: "ENOBUFS", stdout: "x".repeat(10) })), OVERFLOW);
  const seen = [];
  assert.equal(ghText(["repos/o/r/x"], 123, (...a) => (seen.push(a), "ok")), "ok");
  assert.deepEqual(seen[0].slice(0, 2), ["gh", ["api", "repos/o/r/x"]]);
  assert.equal(seen[0][2].maxBuffer, 123);
  assert.equal(seen[0][2].timeout, 60_000);
  // The reader charges a failed call: after the merge-base answer and a failed head read that wrote all but 9 bytes
  // of a 1000-byte budget, the next call may read only those 9 bytes.
  const HEAD = "1".repeat(40);
  const BASE = "2".repeat(40);
  const caps = [];
  const read = wholeFileReader("o/r", (args, cap) => {
    if (args[0].includes("/compare/")) return MB(BASE);
    caps.push(cap);
    return caps.length === 1 ? { failed: true, bytes: 1000 - MB_BYTES - 9 } : "x";
  }, { files: 10, bytes: 1000 });
  assert.equal(read(HEAD, noPatch), null);
  read(HEAD, noPatch);
  assert.deepEqual(caps.slice(0, 2), [1000 - MB_BYTES, 9]);
  // A failed call that wrote the rest of the budget leaves nothing to fetch.
  let calls = 0;
  const spent = wholeFileReader("o/r", (args) => (calls++, args[0].includes("/compare/") ? MB(BASE) : { failed: true, bytes: 1000 - MB_BYTES }), { files: 10, bytes: 1000 });
  assert.equal(spent(HEAD, noPatch), null);
  assert.equal(spent(HEAD, noPatch), null);
  assert.equal(calls, 2, "one merge base and one failed head read, then nothing");
});

test("the merge-base call is charged against the byte budget and skipped once the budget is spent", () => {
  const BASE = "4".repeat(40);
  const serve = (args) => (args[0].includes("/compare/") ? MB(BASE) : "x".repeat(30));
  // The merge-base answer, then 30 bytes at head and 30 at base.
  const need = MB_BYTES + 60;
  assert.equal(wholeFileReader("o/r", serve, { files: 10, bytes: need - 1 })("3".repeat(40), noPatch), null);
  assert.ok(wholeFileReader("o/r", serve, { files: 10, bytes: need })("3".repeat(40), noPatch));
  // The whole compare answer is charged, not only the sha in it: it carries the PR's own diff.
  const bigCompare = JSON.stringify({ merge_base_commit: { sha: BASE }, files: [{ patch: "+".repeat(950) }] });
  assert.equal(wholeFileReader("o/r", (a) => (a[0].includes("/compare/") ? bigCompare : "x".repeat(30)), { files: 10, bytes: 1000 })("3".repeat(40), noPatch), null);
  // The merge-base call is capped at what is left, like any other.
  const caps = [];
  wholeFileReader("o/r", (args, cap) => (caps.push([args[0].includes("/compare/"), cap]), serve(args)), { files: 10, bytes: 500 })("3".repeat(40), noPatch);
  assert.deepEqual(caps[0], [true, 500]);
  // Once a head read overflows, a PR with another head sha makes no merge-base call at all.
  const asked = [];
  const read = wholeFileReader("o/r", (args) => (asked.push(args[0].includes("/compare/") ? "compare" : "contents"), args[0].includes("/compare/") ? MB(BASE) : OVERFLOW), { files: 10, bytes: 1000 });
  assert.equal(read("5".repeat(40), noPatch), null);
  assert.equal(read("6".repeat(40), noPatch), null);
  assert.deepEqual(asked, ["compare", "contents"]);
  // A merge-base call that overflows or fails is charged the same way.
  let n = 0;
  const over = wholeFileReader("o/r", () => (n++, OVERFLOW), { files: 10, bytes: 1000 });
  assert.equal(over("7".repeat(40), noPatch), null);
  assert.equal(over("8".repeat(40), noPatch), null);
  assert.equal(n, 1);
  n = 0;
  const failed = wholeFileReader("o/r", () => (n++, { failed: true, bytes: 1000 }), { files: 10, bytes: 1000 });
  assert.equal(failed("7".repeat(40), noPatch), null);
  assert.equal(failed("8".repeat(40), noPatch), null);
  assert.equal(n, 1);
});

test("next-id reads only the head: no merge-base or base call, so a file only at a stacked PR's head still counts", () => {
  const HEAD = "9".repeat(40);
  const calls = [];
  const fetchText = (args) => {
    calls.push(args);
    assert.ok(!args[0].includes("/compare/"), "no merge-base call");
    return args[2] === `repos/o/r/contents/docs/backlog/new.md?ref=${HEAD}` ? "#### BL-2290 x\n" : args[2].includes(`?ref=${HEAD}`) ? HEAD_BACKLOG : null;
  };
  const read = wholeFileReader("o/r", fetchText, WHOLE_LIMITS, { headOnly: true });
  assert.deepEqual(read(HEAD, noPatch), { head: HEAD_BACKLOG });
  assert.equal(calls.length, 1);
  // A stacked PR lists a file as modified against its parent branch, though develop and the merge base lack it.
  assert.deepEqual(read(HEAD, { filename: "docs/backlog/new.md", status: "modified" }), { head: "#### BL-2290 x\n" });
  assert.deepEqual(read(HEAD, { filename: "docs/backlog/new.md", status: "renamed", previous_filename: "docs/backlog/gone.md" }), { head: "#### BL-2290 x\n" });
  assert.equal(calls.length, 3, "one call per file, at the head");
  // Only head bytes are charged: a 60-byte head fits a 70-byte budget the full reader (merge base, head and base) would pass.
  const sixty = "#### BL-2291 x\n".padEnd(60, "y");
  assert.deepEqual(wholeFileReader("o/r", () => sixty, { files: 10, bytes: 70 }, { headOnly: true })(HEAD, noPatch), { head: sixty });
  // Through openPrTexts, the stacked PR's BL-2290 is counted, so next-id does not hand it out again.
  const open = openPrTexts({
    listPrs: () => [{ number: 2301, head: { sha: HEAD } }],
    listFiles: () => [{ filename: "docs/backlog/new.md", status: "modified" }],
    readHead: read,
    warn: (t) => assert.fail(t),
  });
  assert.equal(nextIds([BASE_BACKLOG, ...open.texts]).BL, "BL-2291");
});

test("--json escapes C1 controls, U+2028, U+2029 and bidi controls, and still parses to the same strings", () => {
  const nasty = "a\u0085b\u2028c\u2029d\u202ee\u2066f\u2069g\u200eh\u200fi\u061cj\u007fk\u009fl\u202am\u202bn\u202co\u202dp\u2067q\u2068r";
  const UNSAFE = /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const value = { title: nasty, plain: "caf\u00e9 \u20ac", slash: "\\\u0085", c0: "\u0001" };
  const out = jsonText(value);
  assert.doesNotMatch(out, UNSAFE);
  assert.deepEqual(JSON.parse(out), value);
  assert.ok(out.includes("\\u0085") && out.includes("\\u202e") && out.includes("\\u2028"));
  assert.ok(out.includes("caf\u00e9 \u20ac"), "other characters stay as they are");
  // With nothing to escape, the output is JSON.stringify's, byte for byte.
  const r = run(load(APPLY26));
  assert.equal(jsonText(r), JSON.stringify(r, null, 2));
  // The CLI: a PR title and file name carrying them, in the main --json output and in --pr N --json.
  const dir = mkdtempSync(join(tmpdir(), "idc-json-"));
  try {
    const fx = join(dir, "fx.json");
    const file = `docs/backlog/x\u2028y\u202e.md`;
    writeFileSync(fx, JSON.stringify({ develop: { files: {}, adrFiles: [] }, prs: [{ number: 5, title: nasty, files: [addTo(RULINGS, "### CR-60 a"), { filename: file, status: "modified" }] }] }));
    const cli = (...a) => {
      try {
        return execFileSync(process.execPath, [SCRIPT, "--fixture", fx, "--json", ...a], { encoding: "utf8" });
      } catch (e) {
        return e.stdout;
      }
    };
    const main = cli();
    assert.doesNotMatch(main, UNSAFE);
    const parsed = JSON.parse(main);
    assert.equal(parsed.added[0].title, nasty);
    assert.equal(parsed.unchecked[0].file, file);
    const one = cli("--pr", "5");
    assert.doesNotMatch(one, UNSAFE);
    assert.deepEqual(JSON.parse(one).unchecked, [file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("read whole: a second definition of an id the base already has is added, and collides with develop", () => {
  const dup = `${BASE_BACKLOG}#### BL-2250 Asha's reminder copy, defined again [Low]\n`;
  const r = addedIds([noPatch], () => ({ head: dup, base: BASE_BACKLOG }));
  assert.deepEqual([...r.ids.BL], [2250]);
  // The same added definition in a patch gives the same answer.
  assert.deepEqual([...addedIds([{ filename: BACKLOG, status: "modified", patch: "+#### BL-2250 Asha's reminder copy, defined again [Low]" }]).ids.BL], [2250]);
  const develop = developIds({ [BACKLOG]: BASE_BACKLOG }, []);
  const c = findCollisions({ develop, prs: [{ number: 2228, files: [noPatch] }], readWhole: () => ({ head: dup, base: BASE_BACKLOG }) });
  assert.deepEqual(c.collisions, [{ kind: "BL", id: "BL-2250", prs: [2228], onDevelop: true }]);
  assert.match(report(c), /COLLISION backlog BL-2250: added by #2228 but already on develop\./);
  // A duplicate the base already had is not the PR's; the count must grow.
  assert.deepEqual([...addedIds([noPatch], () => ({ head: dup, base: dup })).ids.BL], []);
  // A line counts once per id it defines: folding "### CR-16" into "### CR-16 to CR-18" adds CR-17 and CR-18, not CR-16.
  const cr = addedIds([{ filename: RULINGS, status: "modified" }], () => ({ head: "### CR-16 to CR-18 x\n", base: "### CR-16 Old\n" }));
  assert.deepEqual([...cr.ids.CR], [17, 18]);
  assert.deepEqual([...definitionCounts("CR", RULINGS, ["### CR-16 to CR-18 x", "### CR-250 / CR-251 x", "### CR-250 again"])], [[16, 1], [17, 1], [18, 1], [250, 2], [251, 1]]);
});

test("--pr N names the files that went unchecked, its own or another open PR's, instead of saying it adds no id, and exits 2", () => {
  assert.equal(prReport(3, []), "PR #3 adds no id that develop or another open PR already has.");
  // Another PR's unread file may hold the id PR 3 adds, so it is named too.
  const other = prReport(3, [{ pr: 4, file: BACKLOG }]);
  assert.doesNotMatch(other, /adds no id/);
  assert.match(other, /^PR #3: 1 file\(s\) of other open PRs went unchecked/);
  assert.match(other, /\nunchecked: #4 docs\/BACKLOG\.md/);
  const text = prReport(3, [{ pr: 3, file: BACKLOG }, { pr: 4, file: "docs/DECISIONS.md" }]);
  assert.doesNotMatch(text, /adds no id/);
  assert.match(text, /^PR #3: 1 of its file\(s\) and 1 file\(s\) of other open PRs went unchecked/);
  assert.match(text, /\nunchecked: #3 docs\/BACKLOG\.md \(GitHub sent no patch/);
  assert.match(text, /\nunchecked: #4 docs\/DECISIONS\.md/);
  const dir = mkdtempSync(join(tmpdir(), "idc-pr-"));
  try {
    const fx = join(dir, "fx.json");
    writeFileSync(fx, JSON.stringify({
      develop: { files: { [BACKLOG]: BASE_BACKLOG }, adrFiles: [] },
      prs: [
        { number: 3, files: [noPatch] },
        { number: 4, files: [noPatch], whole: { [BACKLOG]: { head: HEAD_BACKLOG, base: BASE_BACKLOG } } },
      ],
    }));
    const cli = (...a) => {
      try {
        return { code: 0, out: execFileSync(process.execPath, [SCRIPT, "--fixture", fx, ...a], { encoding: "utf8" }) };
      } catch (e) {
        return { code: e.status, out: e.stdout };
      }
    };
    const three = cli("--pr", "3");
    assert.equal(three.code, 2);
    assert.doesNotMatch(three.out, /adds no id/);
    assert.match(three.out, /unchecked: #3 docs\/BACKLOG\.md/);
    const json = cli("--pr", "3", "--json");
    assert.equal(json.code, 2);
    assert.deepEqual(JSON.parse(json.out), { pr: 3, collisions: [], unchecked: [BACKLOG] });
    // Another PR's unchecked file stops PR 4 too: PR 3's unread backlog may add the id PR 4 adds.
    const four = cli("--pr", "4");
    assert.equal(four.code, 2);
    assert.doesNotMatch(four.out, /adds no id/);
    assert.match(four.out, /unchecked: #3 docs\/BACKLOG\.md/);
    assert.deepEqual(JSON.parse(cli("--pr", "4", "--json").out), { pr: 4, collisions: [], unchecked: [], uncheckedOther: [{ pr: 3, file: BACKLOG }] });
    // The main report lists the file and, with no collision found, exits 2 rather than passing clean.
    const all = cli();
    assert.equal(all.code, 2);
    assert.match(all.out, /^No id collisions in what was read, but some files or lists went unchecked/);
    assert.match(all.out, /unchecked: #3 docs\/BACKLOG\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("next-id fails when the open PR list (or a PR's file list) cannot be read, rather than counting develop alone", () => {
  const boom = () => {
    throw new Error("gh GET /repos/o/r/pulls?state=open failed: HTTP 502");
  };
  let fileCalls = 0;
  assert.throws(() => openPrTexts({ listPrs: boom, listFiles: () => (fileCalls++, []), readHead: () => null }), /HTTP 502/);
  assert.throws(() => openPrTexts({ listPrs: () => null, listFiles: () => (fileCalls++, []), readHead: () => null }), /open PR list could not be read/);
  assert.equal(fileCalls, 0);
  assert.throws(() => openPrTexts({ listPrs: () => [{ number: 9 }], listFiles: () => null, readHead: () => null }), /files of PR #9 could not be read/);
  assert.throws(() => openPrTexts({ listPrs: () => [{ number: 9 }], listFiles: boom, readHead: () => null }), /HTTP 502/);
  // The lists are sorted the way next-id used them.
  const ok = openPrTexts({
    listPrs: () => [{ number: 1, head: { sha: "a".repeat(40) } }],
    listFiles: () => [
      { filename: "docs/adr/0031-x.md", status: "added", patch: "+# x" },
      { filename: RULINGS, status: "modified", patch: "+### CR-300 x" },
      { filename: EXEC, status: "modified", patch: "+### CPO-200 x" },
      { filename: "supabase/APPLY.md", status: "modified", patch: "+## File 90: x" },
      { filename: "scripts/x.test.mjs", status: "modified", patch: "+D-999" },
    ],
    readHead: () => assert.fail("every file has a patch"),
  });
  assert.deepEqual(ok, { texts: ["## File 90: x"], applyTexts: ["## File 90: x"], crTexts: ["### CR-300 x"], execTexts: ["### CPO-200 x"], adrFiles: ["docs/adr/0031-x.md"] });
  const warned = [];
  openPrTexts({ listPrs: () => [{ number: 2, head: { sha: "b".repeat(40) } }], listFiles: () => [{ filename: "docs/backlog/x\u001b.md", status: "modified" }], readHead: () => null, warn: (t) => warned.push(t) });
  assert.deepEqual(warned, ["next-id: warning: #2 docs/backlog/x?.md has no patch and could not be read whole at its head, so the ids it adds are not counted"]);
});

// next-id end to end, with a fake `gh` first on PATH: it serves the PR list, the files and the raw file at the head,
// and logs every call. A real gh is never run.
function nextIdWithFakeGh(script) {
  const dir = mkdtempSync(join(tmpdir(), "next-id-"));
  try {
    const log = join(dir, "calls.log");
    writeFileSync(join(dir, "gh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${script}\n`);
    chmodSync(join(dir, "gh"), 0o755);
    let res;
    try {
      res = { code: 0, out: execFileSync(process.execPath, [here("./next-id.mjs")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r" } }), err: "" };
    } catch (e) {
      res = { code: e.status, out: e.stdout, err: e.stderr };
    }
    let calls = "";
    try {
      calls = readFileSync(log, "utf8");
    } catch {}
    return { ...res, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("next-id exits 2 with a clear message when the open PR list fails, and prints no ids", () => {
  const r = nextIdWithFakeGh("echo 'HTTP 502' >&2\nexit 1");
  assert.equal(r.code, 2);
  assert.equal(r.out, "");
  assert.match(r.err, /next-id: could not read the open PRs, so no id is suggested/);
  assert.match(r.calls, /pulls\?state=open/);
});

test("next-id reads a no-patch file at the PR head only, with no merge-base call", () => {
  const sha = "a".repeat(40);
  const pr = JSON.stringify([{ number: 7, head: { sha, ref: "x" }, base: { ref: "y" } }]);
  const files = JSON.stringify([{ filename: "docs/BACKLOG.md", status: "modified" }]);
  const r = nextIdWithFakeGh(`case "$*" in
  *compare*) exit 1 ;;
  *pulls?state=open*) printf '%s' '${pr}' ;;
  */pulls/7/files*) printf '%s' '${files}' ;;
  *contents/docs/BACKLOG.md?ref=${sha}*) printf '#### BL-9990 x\\n' ;;
  *) exit 1 ;;
esac`);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).BL, "BL-9991");
  assert.doesNotMatch(r.calls, /compare/);
  assert.doesNotMatch(r.err, /warning/);
});

// ---------- next-id exit 2 on warnings, cut or over-budget lists, zero-width in --json (follow-up to #2356) ----------

const SHA7 = "a".repeat(40);
const ONE_PR = JSON.stringify([{ number: 7, head: { sha: SHA7, ref: "x" }, base: { ref: "develop" } }]);
// A full page of 100 files (none of which defines ids), as GitHub sends when a list goes on past it.
const fullPage = (from = 0) => Array.from({ length: 100 }, (_, i) => ({ filename: `src/f${from + i}.ts`, status: "modified", patch: "+x" }));

test("next-id exits 2 when a warning fired, still prints the ids, and says why", () => {
  const files = JSON.stringify([{ filename: "docs/BACKLOG.md", status: "modified" }]);
  const r = nextIdWithFakeGh(`case "$*" in
  *pulls?state=open*) printf '%s' '${ONE_PR}' ;;
  */pulls/7/files*) printf '%s' '${files}' ;;
  *) echo 'HTTP 502' >&2; exit 1 ;;
esac`);
  assert.equal(r.code, 2, r.err);
  assert.ok(JSON.parse(r.out).BL, "the ids are still printed");
  assert.match(r.err, /next-id: warning: #7 docs\/BACKLOG\.md has no patch and could not be read whole/);
  assert.match(r.err, /next-id: exit 2: 1 warning\(s\) above, so the ids printed may miss one an open PR already uses/);
});

test("next-id: a PR's file list that cannot be read stops it with exit 2; it is never taken as empty", () => {
  // The first page fails outright.
  const r = nextIdWithFakeGh(`case "$*" in
  *pulls?state=open*) printf '%s' '${ONE_PR}' ;;
  */pulls/7/files*) echo 'HTTP 502' >&2; exit 1 ;;
  *) exit 1 ;;
esac`);
  assert.equal(r.code, 2, r.err);
  assert.equal(r.out, "", "no id is printed from develop alone");
  assert.match(r.err, /next-id: could not read the open PRs, so no id is suggested/);
  assert.match(r.err, /pulls\/7\/files/);
  // A later page fails: the files read before it are not taken as the whole list either.
  const page1 = JSON.stringify(fullPage());
  const later = nextIdWithFakeGh(`case "$*" in
  *pulls?state=open*) printf '%s' '${ONE_PR}' ;;
  */pulls/7/files*page=1) printf '%s' '${page1}' ;;
  *) echo 'HTTP 502' >&2; exit 1 ;;
esac`);
  assert.equal(later.code, 2, later.err);
  assert.equal(later.out, "");
  assert.match(later.calls, /pulls\/7\/files.*page=2/);
});

test("listAll reads up to LIST_PAGES pages, and a list that fills them all, or meets a spent budget, is cut", () => {
  const pages = (n, last) => (args) => {
    const page = Number(/page=(\d+)$/.exec(args.at(-1))[1]);
    return JSON.stringify(page < n ? fullPage(page * 100) : last);
  };
  const read = (fetch) => listAll(byteBudget(fetch, 1e9), "/repos/o/r/pulls/7/files");
  // Ends on a short page: whole.
  const whole = read(pages(3, [{ filename: "a" }]));
  assert.equal(whole.items.length, 201);
  assert.equal(whole.cut, null);
  // Every page allowed is full: GitHub may hold more (a PR's list goes to 3000 files), so it is cut.
  const asked = [];
  const capped = read((args) => (asked.push(args.at(-1)), JSON.stringify(fullPage())));
  assert.equal(LIST_PAGES, 10);
  assert.equal(capped.items.length, 1000);
  assert.equal(asked.length, 10);
  assert.match(asked[0], /^\/repos\/o\/r\/pulls\/7\/files\?per_page=100&page=1$/);
  assert.match(capped.cut, /filled all 10 pages of 100/);
  // A failed call, or an answer that is not a list, throws: never empty, never whole.
  assert.throws(() => read(() => ({ failed: true, bytes: 0 })), /failed or did not answer a list/);
  assert.throws(() => read(() => null), /failed or did not answer a list/);
  assert.throws(() => read(() => '{"message":"Not Found"}'), /did not answer a list/);
  assert.throws(() => read(() => "[1,"), /did not answer a list/);
  assert.throws(() => read(pages(2, "nope")), /page 2/);
  assert.deepEqual(read(() => ""), { items: [], cut: null });
  // The budget runs out on page 2: the first page is kept and the list is cut.
  const small = listAll(byteBudget((args) => JSON.stringify(fullPage()), JSON.stringify(fullPage()).length + 10), "/x");
  assert.equal(small.items.length, 100);
  assert.match(small.cut, /byte budget ran out/);
});

test("compareFiles: a stacked PR's compare that lists 300 files may be cut; a failed compare throws", () => {
  const files = (n) => JSON.stringify({ merge_base_commit: { sha: SHA7 }, files: Array.from({ length: n }, (_, i) => ({ filename: `f${i}`, status: "modified" })) });
  const at = (text) => compareFiles(byteBudget(() => text, 1e9), "o/r", SHA7);
  assert.equal(COMPARE_FILES_CAP, 300);
  assert.equal(at(files(299)).cut, null);
  assert.equal(at(files(299)).items.length, 299);
  assert.match(at(files(300)).cut, /the compare API lists at most 300 files and sent 300/);
  assert.deepEqual(at(JSON.stringify({ merge_base_commit: {} })), { items: [], cut: null });
  assert.throws(() => at({ failed: true, bytes: 3 }), /compare\/develop\.\.\.a+ failed/);
  assert.throws(() => at("{oops"), /failed/);
  assert.throws(() => at(JSON.stringify({ files: "x" })), /sent no file list/);
  assert.match(compareFiles(byteBudget(() => OVERFLOW, 1e9), "o/r", SHA7).cut, /byte budget ran out/);
});

// A fake GitHub for liveInputs: the open PR list, each PR's file list (by pages), a compare and raw file contents.
function fakeGitHub({ prs, files = {}, compare = {}, contents = {} }) {
  const calls = [];
  const fetch = (args) => {
    const url = args.at(-1);
    calls.push(url);
    let m;
    if (/pulls\?state=open/.test(url)) return JSON.stringify(/page=1$/.test(url) ? prs : []);
    if ((m = /pulls\/(\d+)\/files\?per_page=100&page=(\d+)$/.exec(url))) {
      const all = files[m[1]] ?? [];
      return JSON.stringify(all.slice((Number(m[2]) - 1) * 100, Number(m[2]) * 100));
    }
    if ((m = /compare\/develop\.\.\.([0-9a-f]{40})(\?per_page=1)?$/.exec(url))) return compare[m[1]] ?? { failed: true, bytes: 0 };
    if ((m = /contents\/(.+)\?ref=/.exec(url))) return contents[decodeURIComponent(m[1])] ?? { failed: true, bytes: 0 };
    return { failed: true, bytes: 0 };
  };
  return { fetch, calls };
}

test("id-collisions --pr: a file list cut at GitHub's cap counts as unchecked, for a PR into develop and a stacked one", () => {
  const S2 = "b".repeat(40);
  const gh = fakeGitHub({
    prs: [
      { number: 7, title: "big", head: { sha: SHA7, ref: "big" }, base: { ref: "develop" } },
      { number: 8, title: "stacked", head: { sha: S2, ref: "on-big" }, base: { ref: "big" } },
      { number: 9, title: "small", head: { sha: "c".repeat(40), ref: "small" }, base: { ref: "develop" } },
    ],
    files: { 7: Array.from({ length: 10 }, (_, p) => fullPage(p * 100)).flat(), 9: [addTo(BACKLOG, "#### BL-9001 x")] },
    compare: { [S2]: JSON.stringify({ files: Array.from({ length: 300 }, (_, i) => ({ filename: `g${i}`, status: "modified", patch: "+x" })) }) },
  });
  const live = liveInputs({ repo: "o/r", fetchText: gh.fetch, limits: { files: 10, bytes: 1e9 } });
  assert.equal(live.openCut, null);
  assert.match(live.prs.find((p) => p.number === 7).filesCut, /filled all 10 pages/);
  assert.match(live.prs.find((p) => p.number === 8).filesCut, /at most 300 files/);
  assert.equal(live.prs.find((p) => p.number === 9).filesCut, undefined);
  assert.equal(live.prs.find((p) => p.number === 8).parent, 7);
  const r = findCollisions({ develop: developIds({}, []), prs: live.prs, readWhole: live.readWhole, openCut: live.openCut });
  assert.deepEqual(r.uncheckedLists.map((l) => l.pr), [7, 8]);
  assert.deepEqual(r.unchecked, []);
  const seven = prReport(7, r.unchecked, r.uncheckedLists);
  assert.doesNotMatch(seven, /adds no id/);
  assert.match(seven, /^PR #7: its file list and the file list of #8 went unchecked/);
  assert.match(seven, /\nunchecked: #7 file list \(it filled all 10 pages of 100 read, so GitHub may list more\)/);
  assert.match(prReport(9, r.unchecked, r.uncheckedLists), /^PR #9: the file list of #7 and the file list of #8 went unchecked/);
  assert.equal(prReport(9, [], []), "PR #9 adds no id that develop or another open PR already has.");
  assert.match(report(r), /unchecked: #8 file list \(the compare API lists at most 300 files and sent 300\)/);
  // The CLI, from a fixture carrying the same cuts: --pr N exits 2 for a cut PR, 0 for another; the main report lists it.
  const dir = mkdtempSync(join(tmpdir(), "idc-cut-"));
  try {
    const fx = join(dir, "fx.json");
    const write = (extra) => writeFileSync(fx, JSON.stringify({ develop: { files: {}, adrFiles: [] }, prs: [{ number: 7, files: [], filesCut: "it filled all 10 pages of 100 read, so GitHub may list more" }, { number: 9, files: [addTo(BACKLOG, "#### BL-9001 x")] }], ...extra }));
    const cli = (...a) => {
      try {
        return { code: 0, out: execFileSync(process.execPath, [SCRIPT, "--fixture", fx, ...a], { encoding: "utf8" }) };
      } catch (e) {
        return { code: e.status, out: e.stdout };
      }
    };
    write({});
    const seven7 = cli("--pr", "7");
    assert.equal(seven7.code, 2);
    assert.match(seven7.out, /unchecked: #7 file list/);
    const json = cli("--pr", "7", "--json");
    assert.equal(json.code, 2);
    assert.deepEqual(JSON.parse(json.out), { pr: 7, collisions: [], unchecked: [], uncheckedLists: [{ pr: 7, reason: "it filled all 10 pages of 100 read, so GitHub may list more" }] });
    // PR 7's cut file list bears on PR 9 too: an id past the cut may be the one PR 9 adds.
    const nine = cli("--pr", "9");
    assert.equal(nine.code, 2);
    assert.match(nine.out, /^PR #9: the file list of #7 went unchecked/);
    assert.deepEqual(JSON.parse(cli("--pr", "9", "--json").out), { pr: 9, collisions: [], unchecked: [], uncheckedLists: [{ pr: 7, reason: "it filled all 10 pages of 100 read, so GitHub may list more" }] });
    const all = cli();
    assert.equal(all.code, 2);
    assert.match(all.out, /unchecked: #7 file list/);
    // A cut open PR list bears on every PR: a PR past it may share an id.
    write({ openCut: "the run's byte budget ran out before it was read" });
    const cutOpen = cli("--pr", "9");
    assert.equal(cutOpen.code, 2);
    assert.match(cutOpen.out, /^PR #9: the open PR list and the file list of #7 went unchecked/);
    assert.match(cutOpen.out, /unchecked: the open PR list \(the run's byte budget ran out before it was read\), so a PR past what was read is not checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("next-id: a PR file list that fills every page it reads is warned as cut, and exits 2", () => {
  const page = JSON.stringify(fullPage());
  const r = nextIdWithFakeGh(`case "$*" in
  *pulls?state=open*) printf '%s' '${ONE_PR}' ;;
  */pulls/7/files*) printf '%s' '${page}' ;;
  *) exit 1 ;;
esac`);
  assert.equal(r.code, 2, r.err);
  assert.ok(JSON.parse(r.out).BL);
  assert.match(r.err, /next-id: warning: the file list of #7 was not read whole \(it filled all 10 pages of 100 read, so GitHub may list more\)/);
  assert.equal(r.calls.split("\n").filter((l) => l.includes("/pulls/7/files")).length, 10);
  // openPrTexts warns on a cut PR list and a cut file list, and still counts what was read.
  const warned = [];
  const open = openPrTexts({
    listPrs: () => ({ items: [{ number: 3, head: { sha: SHA7 } }], cut: "over" }),
    listFiles: () => ({ items: [addTo(BACKLOG, "#### BL-9001 x")], cut: "cap" }),
    readHead: () => null,
    warn: (t) => warned.push(t),
  });
  assert.deepEqual(open.texts, ["#### BL-9001 x"]);
  assert.deepEqual(warned, [
    "next-id: warning: the open PR list was not read whole (over), so the ids of a PR past it are not counted",
    "next-id: warning: the file list of #3 was not read whole (cap), so the ids of a file past it are not counted",
  ]);
  assert.throws(() => openPrTexts({ listPrs: () => ({ items: null }), listFiles: () => [], readHead: () => null }), /open PR list could not be read/);
});

test("the PR list and the file lists draw on the same byte budget as the whole-file reads", () => {
  const prs = [
    { number: 7, head: { sha: SHA7, ref: "x" }, base: { ref: "develop" } },
    { number: 9, head: { sha: "c".repeat(40), ref: "y" }, base: { ref: "develop" } },
  ];
  const files7 = [noPatch];
  const BASE = "e".repeat(40);
  const gh = () => fakeGitHub({ prs, files: { 7: files7, 9: [addTo(BACKLOG, "#### BL-9001 x")] }, compare: { [SHA7]: MB(BASE) }, contents: { [BACKLOG]: HEAD_BACKLOG } });
  // What every call costs with a budget large enough for all of it.
  const roomy = gh();
  const spent = [];
  const counting = (args, cap) => {
    const t = roomy.fetch(args, cap);
    spent.push(typeof t === "string" ? Buffer.byteLength(t) : 0);
    return t;
  };
  const full = liveInputs({ repo: "o/r", fetchText: counting, limits: { files: 10, bytes: 1e9 } });
  const fullRun = findCollisions({ develop: developIds({}, []), prs: full.prs, readWhole: full.readWhole });
  assert.deepEqual(fullRun.unchecked, []);
  assert.deepEqual(fullRun.uncheckedLists, []);
  const need = spent.reduce((a, b) => a + b, 0);
  const listBytes = Buffer.byteLength(JSON.stringify(prs)) + Buffer.byteLength(JSON.stringify(files7)) + Buffer.byteLength(JSON.stringify([addTo(BACKLOG, "#### BL-9001 x")]));
  assert.ok(listBytes > 0 && need > listBytes);
  // One byte short of everything: the lists were charged, so the last whole-file read no longer fits.
  const short = liveInputs({ repo: "o/r", fetchText: gh().fetch, limits: { files: 10, bytes: need - 1 } });
  const shortRun = findCollisions({ develop: developIds({}, []), prs: short.prs, readWhole: short.readWhole });
  assert.deepEqual(shortRun.uncheckedLists, []);
  assert.deepEqual(shortRun.unchecked, [{ pr: 7, file: BACKLOG }]);
  // The budget runs out inside PR 7's file list: PR 9's list is not fetched and counts as unchecked too.
  const tight = gh();
  const prBytes = Buffer.byteLength(JSON.stringify(prs));
  const cut = liveInputs({ repo: "o/r", fetchText: tight.fetch, limits: { files: 10, bytes: prBytes + 5 } });
  assert.match(cut.prs[0].filesCut, /byte budget ran out/);
  assert.match(cut.prs[1].filesCut, /byte budget ran out/);
  assert.deepEqual(cut.prs[1].files, []);
  assert.equal(tight.calls.filter((c) => c.includes("/pulls/9/files")).length, 0, "no call once the budget is spent");
  // A PR list bigger than the whole budget: cut, and no file list is fetched.
  const tiny = gh();
  const none = liveInputs({ repo: "o/r", fetchText: tiny.fetch, limits: { files: 10, bytes: prBytes - 1 } });
  assert.match(none.openCut, /byte budget ran out/);
  assert.deepEqual(none.prs, []);
  // The shared budget object: a list's bytes leave less for a read.
  const b = byteBudget(() => "x".repeat(600), 1000);
  assert.deepEqual(b.call(["a"]), { text: "x".repeat(600) });
  assert.equal(b.spent(), 600);
  assert.equal(wholeFileReader("o/r", () => assert.fail("the shared budget's fetch is used"), WHOLE_LIMITS, { headOnly: true, budget: b })(SHA7, noPatch), null);
  assert.deepEqual(b.call(["c"]), { spent: true });
});

test("next-id: a file list that leaves too little of the budget makes the whole-file read unchecked, and exits 2", () => {
  // The file list is padded with whitespace to just under the 50 MB budget, so the read of BACKLOG.md at the head
  // passes it. Counted alone, or with a budget of its own, it would fit.
  const pad = WHOLE_LIMITS.bytes - 600;
  const files = JSON.stringify([{ filename: "docs/BACKLOG.md", status: "modified" }]);
  const r = nextIdWithFakeGh(`case "$*" in
  *pulls?state=open*) printf '%s' '${ONE_PR}' ;;
  */pulls/7/files*) head -c ${pad} /dev/zero | tr '\\000' ' '; printf '%s' '${files}' ;;
  *contents/docs/BACKLOG.md?ref=${SHA7}*) printf '#### BL-9990 x\\n'; head -c 2000 /dev/zero | tr '\\000' ' '; printf '\\n' ;;
  *) exit 1 ;;
esac`);
  assert.equal(r.code, 2, r.err);
  assert.match(r.err, /warning: #7 docs\/BACKLOG\.md has no patch and could not be read whole/);
  assert.notEqual(JSON.parse(r.out).BL, "BL-9991");
  assert.match(r.calls, /contents\/docs\/BACKLOG\.md/);
});

test("--json escapes zero-width and other default-ignorable characters, and still parses to the same strings", () => {
  const zw = "a\u200bb\u200cc\u200dd\u2060e\ufefff\u180eg\u00adh\u034fi\ufe0fj\u3164k\u{e0041}l\u{1d173}m";
  const value = { title: zw, file: `docs/backlog/x\u200b.md` };
  const out = jsonText(value);
  assert.doesNotMatch(out, /\p{Default_Ignorable_Code_Point}/u);
  for (const esc of ["\\u200b", "\\u200c", "\\u200d", "\\u2060", "\\ufeff", "\\u180e", "\\u00ad", "\\u034f", "\\ufe0f", "\\u3164", "\\udb40\\udc41", "\\ud834\\udd73"]) assert.ok(out.includes(esc), esc);
  assert.deepEqual(JSON.parse(out), value);
  // An emoji, accented letters and CJK stay as they are.
  const plain = { t: "caf\u00e9 \u4e2d \u{1f600}" };
  assert.equal(jsonText(plain), JSON.stringify(plain, null, 2));
  // The CLI's main --json output.
  const dir = mkdtempSync(join(tmpdir(), "idc-zw-"));
  try {
    const fx = join(dir, "fx.json");
    writeFileSync(fx, JSON.stringify({ develop: { files: {}, adrFiles: [] }, prs: [{ number: 5, title: zw, files: [addTo(RULINGS, "### CR-60 a")] }] }));
    const main = execFileSync(process.execPath, [SCRIPT, "--fixture", fx, "--json"], { encoding: "utf8" });
    assert.doesNotMatch(main, /\p{Default_Ignorable_Code_Point}/u);
    assert.equal(JSON.parse(main).added[0].title, zw);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("id-collisions --pr: a large decoy PR that spends the shared budget cannot hide a later PR's collision", () => {
  const sha = (c) => c.repeat(40);
  const gh = fakeGitHub({
    prs: [
      { number: 20, title: "attacker", head: { sha: sha("a"), ref: "a" }, base: { ref: "develop" } },
      { number: 30, title: "decoy", head: { sha: sha("b"), ref: "b" }, base: { ref: "develop" } },
      { number: 10, title: "victim", head: { sha: sha("c"), ref: "c" }, base: { ref: "develop" } },
    ],
    files: {
      20: [addTo(BACKLOG, "#### BL-9001 x")],
      30: Array.from({ length: 50 }, (_, i) => ({ filename: `big${i}.txt`, status: "modified", patch: "+" + "x".repeat(20000) })),
      10: [addTo(BACKLOG, "#### BL-9001 y")],
    },
  });
  // A budget that the decoy's file list spends before the victim's list is read.
  const live = liveInputs({ repo: "o/r", fetchText: gh.fetch, limits: { files: 10, bytes: 200000 } });
  const r = findCollisions({ develop: developIds({}, []), prs: live.prs, readWhole: live.readWhole, openCut: live.openCut });
  assert.deepEqual(r.collisions, []);
  assert.ok(r.uncheckedLists.some((l) => l.pr === 10), JSON.stringify(r.uncheckedLists));
  // The attacker's own list was read whole, yet --pr 20 must not pass: the victim's unread list may hold BL-9001.
  assert.ok(!r.uncheckedLists.some((l) => l.pr === 20));
  const text = prReport(20, r.unchecked, r.uncheckedLists);
  assert.doesNotMatch(text, /adds no id/);
  assert.match(text, /the file list of #10/);
  assert.match(report(r), /^No id collisions in what was read, but some files or lists went unchecked/);
  // With room for every list, the collision is found.
  const roomy = liveInputs({ repo: "o/r", fetchText: gh.fetch, limits: { files: 10, bytes: 1e9 } });
  const all = findCollisions({ develop: developIds({}, []), prs: roomy.prs, readWhole: roomy.readWhole, openCut: roomy.openCut });
  assert.equal(all.collisions.length, 1);
  assert.deepEqual([...all.collisions[0].prs].sort((x, y) => x - y), [10, 20]);
});
