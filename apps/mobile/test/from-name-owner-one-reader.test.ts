/**
 * BL-2329: one function reads which draft the stored From name (`signAs.draft`, BL-980) belongs to. Review's Keep
 * (`draftNameIsFor`), the paths that end a draft (repos/drafts.ts forgetDraftFromName) and the erase with a scope
 * (repos/wipe.ts fromNameStays) all ask `draftNameOwner`, so they cannot disagree on whose slot it is. Before, the erase
 * parsed the value itself, in a second way.
 *
 * The scan fails on develop before this change (wipe.ts parsed the slot with its own `{ draftId?: unknown }` cast) and
 * on any new file that parses the slot itself. Fictional family "Asha" only.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { draftNameIsFor, draftNameOwner, serializeDraftName } from '../src/lib/capture/sign-as-other.logic';

const SRC = join(__dirname, '..', 'src');
const HOME = 'lib/capture/sign-as-other.logic.ts';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}
const all = files(SRC).map((p) => ({ path: relative(SRC, p).split('\\').join('/'), src: readFileSync(p, 'utf8') }));

/** The body of a top-level `function name(` in `src`, up to the next line that closes it at column zero. */
function body(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = src.indexOf('\n}\n', start);
  expect(end, `${name} end`).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe('[BL-2329] one reader of whose draft the stored From name is', () => {
  it('no file but sign-as-other.logic.ts parses a stored value for its draftId', () => {
    const parsers = all.filter((f) => f.path !== HOME && /JSON\.parse\([^)]*\)\s*as\s*\{[^}]*\bdraftId\??\s*:/.test(f.src)).map((f) => f.path);
    expect(parsers).toEqual([]);
  });

  it('the erase with a scope, Keep and the end of a draft each ask draftNameOwner', () => {
    const wipe = all.find((f) => f.path === 'lib/db/repos/wipe.ts')!.src;
    expect(body(wipe, 'fromNameStays')).toMatch(/\bdraftNameOwner\(raw\)/);
    expect(body(wipe, 'fromNameStays')).not.toMatch(/JSON\.parse/);
    expect(wipe).toMatch(/import \{[^}]*\bdraftNameOwner\b[^}]*\} from '\.\.\/\.\.\/capture\/sign-as-other\.logic';/);
    const drafts = all.find((f) => f.path === 'lib/db/repos/drafts.ts')!.src;
    expect(drafts).toMatch(/\bdraftNameOwner\(/);
    const logic = all.find((f) => f.path === HOME)!.src;
    expect(logic).toMatch(/export const draftNameIsFor = [^\n]*draftNameOwner\(raw\) === draftId/);
  });

  it('draftNameOwner gives the id only for a readable value that names a draft, as the erase needs', () => {
    const asha = '0199a000-0000-7000-8000-000000000001';
    expect(draftNameOwner(serializeDraftName(asha, 'Nani'))).toBe(asha);
    expect(draftNameOwner(serializeDraftName(asha, ''))).toBe(asha); // whatever name it holds
    for (const raw of [undefined, null, '', 'not json', 'null', '[]', '{}', '{"name":"Nani"}', '{"draftId":5}', '{"draftId":null}']) {
      expect([raw, draftNameOwner(raw)]).toEqual([raw, null]);
    }
    expect(draftNameIsFor(serializeDraftName(asha, 'Nani'), asha)).toBe(true);
    expect(draftNameIsFor('not json', asha)).toBe(false);
  });
});
