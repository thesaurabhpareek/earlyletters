/**
 * [BL-425] Disabled buttons say why (LEGAL-REQ-051, J01-01, J01-05, J15-03): Continue, Sign my letters and
 * Export everything. Each waiting button shows its reason as visible text and gives the same reason as its
 * accessibility hint, so VoiceOver hears why the button is dimmed. Source pins, because react-native-web drops
 * accessibilityHint from rendered markup (see test/component/book-header-calm.test.tsx).
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const app = (f: string) => readFileSync(join(__dirname, '..', 'src', 'app', f), 'utf8');

describe('[BL-425] disabled buttons say why', () => {
  it('first run: Continue (the child step) and Sign my letters (the signsAs step) take the step reason as visible text and as the hint', () => {
    const s = app('onboarding.tsx');
    expect(s).toMatch(/const block = step === 'child' \? childBlock : step === 'signsAs' \? signsAsBlock : null;/);
    expect(s).toMatch(/const disabled = block !== null;/);
    expect(s).toMatch(/\{block \? <ReasonLine text=\{block\}/);
    expect(s).toMatch(/<Button size="lg" fullWidth disabled=\{disabled\} label=\{cta\} accessibilityHint=\{block \?\? undefined\}/);
    // Sign my letters is the signsAs step's button.
    expect(s).toMatch(/signsAs: o\.signsAs\.cta/);
  });

  it('Export everything: while the book is empty, the waiting line shows and the button hint is the same line', () => {
    const s = app('settings/export.tsx');
    expect(s).toMatch(/const empty = exportEmpty\(summary\);/);
    expect(s).toMatch(/const emptyNote = empty \? \(\s*<Text variant="subhead" testID="export\.empty">\s*\{s\.emptyNote\}/);
    const start = s.slice(s.indexOf('testID="export.start"') - 220, s.indexOf('testID="export.start"'));
    expect(start).toMatch(/disabled=\{empty\}/);
    expect(start).toMatch(/accessibilityHint=\{empty \? s\.emptyNote : undefined\}/);
  });
});
