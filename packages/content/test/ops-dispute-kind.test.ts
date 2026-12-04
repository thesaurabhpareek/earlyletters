/**
 * FU-15b: a custody or family dispute is logged as kind `dispute_or_third_party`, and when someone in it is in danger
 * the pointer to help goes first and its date is logged in `acknowledged` on that same row, never as a `safety` row.
 *
 * The rule lives in docs/ops/runbooks/data-requests-by-email.md (section 0, the dispute row; section 11, "A third
 * party in danger"). Macro M14 in docs/support/macros.md and section 1 of docs/ops/runbooks/safety-removal.md are
 * where the founder reads which kind to log, so this pins that both name the same kind and neither names `safety` or
 * `other` for a dispute. Failure mode it guards: a dispute logged as `safety` is put on the 45-day clock, and the card
 * would then prompt a "what was done" reply or an extension notice to someone who is not the holder (IAM-R09).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseMacros, readMacrosFile } from './support/macros-file';

const SAFETY_REMOVAL = fileURLToPath(new URL('../../../docs/ops/runbooks/safety-removal.md', import.meta.url));
const DATA_REQUESTS = fileURLToPath(new URL('../../../docs/ops/runbooks/data-requests-by-email.md', import.meta.url));

let m14Then: string;
let recordSection: string;
let dataRequests: string;

/** The kinds a line tells the founder to log, read from backticked names after "kind". */
function loggedKinds(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\bkind\b((?:[^.;`]*`[a-z_0-9]+`)+)/g)) {
    for (const k of m[1].matchAll(/`([a-z_0-9]+)`/g)) out.push(k[1]);
  }
  return out;
}

beforeAll(() => {
  const macro = parseMacros(readMacrosFile()).get('policy.familyDispute');
  if (!macro) throw new Error('docs/support/macros.md has no macro policy.familyDispute (M14)');
  m14Then = macro.notes.Then ?? '';
  const runbook = readFileSync(SAFETY_REMOVAL, 'utf8');
  recordSection = runbook.split(/^## /m).find((s) => s.startsWith('1. Record it')) ?? '';
  dataRequests = readFileSync(DATA_REQUESTS, 'utf8');
});

describe('[FU-15b] custody and family disputes log as dispute_or_third_party rows', () => {
  it('[FU-15b] the source of truth logs a custody or family dispute as dispute_or_third_party (data-requests-by-email.md section 0)', () => {
    const row = dataRequests.split('\n').find((l) => l.startsWith('|') && /custody or family dispute \(kind/.test(l));
    expect(row, 'section 0 has no custody or family dispute row').toBeTruthy();
    expect(loggedKinds(row!)[0]).toBe('dispute_or_third_party');
  });

  it('[FU-15b] macro M14 logs kind dispute_or_third_party, and never safety or other', () => {
    expect(loggedKinds(m14Then)).toEqual(['dispute_or_third_party']);
  });

  it('[FU-15b] safety-removal.md section 1 logs kind dispute_or_third_party, and never safety or other', () => {
    expect(recordSection).not.toBe('');
    const logLine = recordSection.split('\n').find((l) => /Request log row/.test(l)) ?? '';
    expect(loggedKinds(logLine)).toEqual(['dispute_or_third_party']);
  });

  it('[FU-15b] when someone is in danger, the pointer to help is logged in acknowledged on the dispute row, not as a safety row', () => {
    for (const [where, text] of [['macros.md M14', m14Then], ['safety-removal.md section 1', recordSection]] as const) {
      expect(text, where).toMatch(/`acknowledged` on that row/);
      expect(text, where).toMatch(/not on a separate `safety` row/);
      expect(text, where).toMatch(/A third party in danger/);
      expect(text, where).toMatch(/IAM-R09/);
    }
  });
});
