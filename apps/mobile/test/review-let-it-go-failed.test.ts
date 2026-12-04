/// <reference types="node" />
/**
 * BL-926 (NS-09-R4a, R4b): "Let it go" confirmed, but the phone would not remove the file. Review used to ignore what
 * letItGo returns and walk away, so a failed removal was silent. Now Review stays, says the existing line once (muted,
 * wrapping at any text size) and tells VoiceOver once. Node cannot load React Native, so the screen is read as source,
 * as in review-put-back-note.test.ts; the rule it leans on (false when the file stays) runs for real. Asha only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteIfPresent, letItGo } from '../src/lib/capture/let-it-go.logic';

const screen = readFileSync(join(__dirname, '..', 'src', 'app', 'review.tsx'), 'utf8');
const at = screen.indexOf('const letGo = () => {\n    if (!draft) return;');
const handler = screen.slice(at, screen.indexOf('// Mini player', at));
const lineAt = screen.indexOf('testID="review.letGoPending"');
const line = screen.slice(screen.lastIndexOf('<Text', lineAt), screen.indexOf('</Text>', lineAt));

describe('[BL-926] a failed Let it go is not silent', () => {
  it('letItGo is false when the file will not delete, and the row stays marked', () => {
    const calls: string[] = [];
    const ok = letItGo('d1', 'file:///asha.m4a', {
      beginDiscard: () => true,
      deleteFile: () => {
        throw new Error('io');
      },
      finishDiscard: () => {
        calls.push('finish');
        return true;
      },
    });
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(deleteIfPresent({ exists: false, delete: () => undefined })).toBeUndefined();
  });

  it('the confirm reads the result inside a try, and any throw counts as not removed', () => {
    const iCall = handler.indexOf('gone = letItGo(');
    expect(handler).toMatch(/let gone = false;\s*try \{\s*gone = letItGo\(id, uri, /);
    expect(handler).toMatch(/\} catch \{\s*gone = false;/);
    expect(handler).toMatch(/if \(!gone\) \{\s*setLetGoPending\(true\);\s*return;\s*\}\s*setLetGoPending\(false\);/);
    // result read, then the failure return, then (and only then) the way out
    const iFail = handler.indexOf('if (!gone)');
    const iLeave = handler.indexOf('router.back()');
    expect(iCall).toBeGreaterThan(-1);
    expect(iCall).toBeLessThan(iFail);
    expect(iFail).toBeLessThan(iLeave);
    expect(handler.indexOf('router.replace')).toBeGreaterThan(iFail);
  });

  it('a throw from the begin or finish step is not silent either (same rule, run for real)', () => {
    for (const which of ['beginDiscard', 'finishDiscard'] as const) {
      const steps = {
        beginDiscard: () => {
          if (which === 'beginDiscard') throw new Error('db');
          return true;
        },
        deleteFile: () => undefined,
        finishDiscard: () => {
          if (which === 'finishDiscard') throw new Error('db');
          return true;
        },
      };
      expect(() => letItGo('d1', 'file:///asha.m4a', steps)).toThrow();
    }
  });

  it('the line and the told-once guard reset when the recording changes', () => {
    expect(screen).toMatch(/useEffect\(\(\) => \{\s*setLetGoPending\(false\);\s*letGoTold\.current = null;\s*\}, \[draft\?\.id\]\);/);
  });

  it('shows the existing review.letGoPending line, muted, with the app name filled, never clipped', () => {
    expect(screen).toMatch(/\{letGoPending && \(/);
    expect(line).toContain('tone="muted"');
    expect(line).toMatch(/fill\(r\.letGoPending, \{ app: brand\.name \}\)/);
    expect(line).not.toMatch(/numberOfLines|ellipsizeMode|adjustsFontSizeToFit|maxFontSizeMultiplier/);
  });

  it('tells VoiceOver once per recording on this visit', () => {
    expect(screen).toMatch(/useEffect\(\(\) => \{\s*if \(!letGoPending \|\| letGoTold\.current === draft\?\.id\) return;\s*letGoTold\.current = draft\?\.id \?\? null;\s*announce\(fill\(r\.letGoPending, \{ app: brand\.name \}\)\);/);
  });
});

describe('[NS-09-R4a] Let it go in Review with a delete that fails: the line, once for that take, on that visit', () => {
  // Comments out, so a mention in a comment neither counts nor hides a call.
  const c = screen.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const count = (s: string) => c.split(s).length - 1;

  it('[NS-09-R4a] the line shows once per take', () => {
    // One flag in this screen's own state: a new Review visit starts without the line, and nothing read back from the
    // phone (the failure count, NS-09-R15) brings it back on a later visit.
    expect(c).toMatch(/const \[letGoPending, setLetGoPending\] = useState\(false\);/);
    // One place shows it: a single line under one condition, and the words used once more only for the one announcement.
    expect(count('testID="review.letGoPending"')).toBe(1);
    expect(count('{letGoPending && (')).toBe(1);
    expect(count('fill(r.letGoPending, { app: brand.name })')).toBe(2);
    expect(count('announce(fill(r.letGoPending')).toBe(1);
    // Turned on in one place only, the failed Let it go; a second failure on the same take sets the same flag again.
    expect(count('setLetGoPending(true)')).toBe(1);
    expect(handler).toMatch(/if \(!gone\) \{\s*setLetGoPending\(true\);/);
    // For that take: another recording on this Review starts clean, line and announcement both.
    expect(c).toMatch(/useEffect\(\(\) => \{\s*setLetGoPending\(false\);\s*letGoTold\.current = null;\s*\}, \[draft\?\.id\]\);/);
  });

  it('[NS-09-R4a] a delete that throws in Review leaves the take marked: Review removes no row and no file itself', () => {
    // The same steps as Listen's Discard, whose throwing delete keeps the row marked discarding with its recording
    // (sweep.disk.test.ts [NS-09-R3]); the line then says what is true.
    expect(handler).toContain('gone = letItGo(id, uri, { beginDiscard, deleteFile: (u) => deleteIfPresent(new File(u)), finishDiscard, onFailure: noteDiscardFailure });');
    expect(count('letItGo(')).toBe(1);
    expect(count('deleteIfPresent(')).toBe(1);
    expect(c).not.toMatch(/\b(beginDiscard|finishDiscard|deleteDraft)\(|\.delete\(\)/);
  });
});
