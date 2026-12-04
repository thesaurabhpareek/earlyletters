/**
 * Edges of the server-feature contracts that server-contracts.test.ts does
 * not reach (BL-2316): every invite SQLSTATE the family map names, the
 * status report's free-period rule, its fingerprint and outbox merge, the
 * salt check, the sync batch size for two- and four-byte UTF-8, and the
 * field-group check `sync_push` repeats. Each test names the rule it holds.
 * Fixtures use the fictional Asha family only.
 */
import { describe, expect, it } from 'vitest';
import {
  byteaHex,
  enqueueStatusReport,
  FIELD_GROUPS,
  inviteErrorKindFor,
  isFieldGroupList,
  jsonbTextBytes,
  parseStatusReport,
  pushBatchBytes,
  statusFingerprint,
  subRefReference,
  type StatusReport,
} from '../server';

const ASHA_ENTRY = '0192e000-0000-7000-8000-00000000e001';
const OP = '0192e000-0000-7000-8000-0000000000f1';

describe('[WP-F11-04] invite errors: every SQLSTATE the server raises has its own kind', () => {
  it('[F11-REQ-026] maps each named SQLSTATE to the kind S04 shows copy for, never by message', () => {
    expect(inviteErrorKindFor('SCPAR')).toBe('not_parent');
    expect(inviteErrorKindFor('SCDEL')).toBe('book_deleted');
    expect(inviteErrorKindFor('SCKIL')).toBe('paused');
    // SCCID on the device-made create: the id was used with other hashes; the app makes a new invite.
    expect(inviteErrorKindFor('SCCID')).toBe('id_taken');
    // A missing invite (P0002) reads like an unusable one, so a probe learns nothing more.
    expect(inviteErrorKindFor('P0002')).toBe('not_found');
  });

  it('[F11-REQ-026] not signed in and an anonymous session both read as signed_out', () => {
    expect(inviteErrorKindFor('28000')).toBe('signed_out');
    expect(inviteErrorKindFor('SCANO')).toBe('signed_out');
  });

  it('[F11-REQ-026] no SQLSTATE at all is unknown, whatever the detail says', () => {
    expect(inviteErrorKindFor(null, 'expired')).toBe('unknown');
    expect(inviteErrorKindFor(undefined)).toBe('unknown');
  });

  it('[F11 D5] byteaHex refuses anything but 64 lowercase hex, so a malformed hash never reaches PostgREST', () => {
    expect(() => byteaHex('A'.repeat(64))).toThrow('expected 64 lowercase hex');
    expect(() => byteaHex('a'.repeat(63))).toThrow();
    expect(() => byteaHex(`\\x${'a'.repeat(64)}`)).toThrow();
  });
});

const report: StatusReport = {
  schema_version: 1,
  sub_ref: 'a'.repeat(64),
  environment: 'production',
  plan: 'annual',
  trial_end: '2026-10-22T19:00:00.000Z',
  renewal_date: '2026-10-22T19:00:00.000Z',
  cancelled: false,
  free_period_days: 7,
  subscribed_since: '2026-10-15',
  reported_at: '2026-10-15T19:00:00.000Z',
  consent: { product_id: 'plus.annual', offer_type: 'introductory', terms_shown: '1.4.0', shown_at: '2026-10-15T18:59:00.000Z' },
};

describe('[D-080] status report edges', () => {
  it('[F14 6.6] a free period ends no later than one day after the period it sits in (the same rule as status_report_store)', () => {
    const renewal = Date.parse(report.renewal_date!);
    expect(parseStatusReport({ ...report, trial_end: new Date(renewal + 86_400_000).toISOString() }).ok).toBe(true);
    expect(parseStatusReport({ ...report, trial_end: new Date(renewal + 86_400_001).toISOString() }).ok).toBe(false);
    // Either end missing means there is nothing to compare: a cancelled plan past its end, or no free period.
    expect(parseStatusReport({ ...report, trial_end: '2027-12-01T00:00:00.000Z', renewal_date: null }).ok).toBe(true);
    expect(parseStatusReport({ ...report, trial_end: null }).ok).toBe(true);
  });

  it('[D-080] the fingerprint joins the status fields in the order status_report_store joins them, "-" for none', () => {
    expect(statusFingerprint(report)).toBe('production|annual|2026-10-22T19:00:00.000Z|2026-10-22T19:00:00.000Z|0|7|2026-10-15');
    const bare = { ...report, trial_end: null, renewal_date: null, cancelled: true, free_period_days: undefined, subscribed_since: undefined };
    expect(statusFingerprint(bare)).toBe('production|annual|-|-|1|-|-');
    // A null optional field and an absent one are the same status.
    expect(statusFingerprint({ ...bare, free_period_days: null, subscribed_since: null })).toBe(statusFingerprint(bare));
    // The free period's end comes before the renewal date: with two different times, swapping them changes the string.
    const trialOnly = { ...report, trial_end: '2026-10-22T19:00:00.000Z', renewal_date: null };
    expect(statusFingerprint(trialOnly)).toBe('production|annual|2026-10-22T19:00:00.000Z|-|0|7|2026-10-15');
    const renewalOnly = { ...report, trial_end: null, renewal_date: '2026-10-22T19:00:00.000Z' };
    expect(statusFingerprint(renewalOnly)).toBe('production|annual|-|2026-10-22T19:00:00.000Z|0|7|2026-10-15');
  });

  it('[D-080] reported_at and the consent facts are not status: changing them alone never changes the fingerprint', () => {
    const fp = statusFingerprint(report);
    const laterObservation: StatusReport = { ...report, reported_at: '2026-11-01T08:00:00.000Z' };
    const withoutConsent: StatusReport = { ...report, consent: undefined };
    expect(statusFingerprint(laterObservation)).toBe(fp);
    expect(statusFingerprint(withoutConsent)).toBe(fp);
    const changes: Partial<StatusReport>[] = [
      { environment: 'sandbox' },
      { plan: 'monthly' },
      { trial_end: null },
      { renewal_date: '2027-10-22T19:00:00.000Z' },
      { cancelled: true },
      { free_period_days: 30 },
      { subscribed_since: '2026-10-16' },
    ];
    for (const c of changes) expect(statusFingerprint({ ...report, ...c }), JSON.stringify(c)).not.toBe(fp);
  });

  it('[F14-REQ-043] consent first carried by a later report is kept when the queued one had none', () => {
    let n = 0;
    const key = () => `0192e000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    const q0 = enqueueStatusReport([], { ...report, consent: undefined }, key);
    const q1 = enqueueStatusReport(q0, { ...report, reported_at: '2026-10-15T19:05:00.000Z' }, key);
    expect(q1).toHaveLength(1);
    expect(q1[0].report.consent).toEqual(report.consent);
    expect(q1[0].idempotency_key).not.toBe(q0[0].idempotency_key);
  });

  it('[F14-REQ-043, D-081] the first consent queued is kept when a later report carries a different one', () => {
    let n = 0;
    const key = () => `0192e000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    const later: StatusReport = {
      ...report,
      reported_at: '2026-10-16T08:00:00.000Z',
      consent: { ...report.consent!, terms_shown: '1.5.0', shown_at: '2026-10-16T07:59:00.000Z' },
    };
    const q0 = enqueueStatusReport([], report, key);
    const q1 = enqueueStatusReport(q0, later, key);
    expect(q1[0].report.reported_at).toBe(later.reported_at);
    expect(q1[0].report.consent).toEqual(report.consent);
  });

  it('[F14-REQ-043] with no consent on either report, the merged body carries none', () => {
    let n = 0;
    const key = () => `0192e000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    const q0 = enqueueStatusReport([], { ...report, consent: undefined }, key);
    const q1 = enqueueStatusReport(q0, { ...report, cancelled: true, reported_at: '2026-10-16T08:00:00.000Z', consent: undefined }, key);
    expect(q1[0].report.cancelled).toBe(true);
    expect(q1[0].report.consent).toBeUndefined();
    expect(parseStatusReport(q1[0].report).ok).toBe(true);
  });

  it('[F14-REQ-043] merging one purchase leaves every other queued entry as it was, key included', () => {
    let n = 0;
    const key = () => `0192e000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    const other: StatusReport = { ...report, sub_ref: 'b'.repeat(64), plan: 'monthly', consent: undefined };
    const q0 = enqueueStatusReport(enqueueStatusReport([], other, key), report, key);
    const q1 = enqueueStatusReport(q0, { ...report, cancelled: true, reported_at: '2026-10-16T08:00:00.000Z' }, key);
    expect(q1).toHaveLength(2);
    expect(q1[0]).toBe(q0[0]);
    expect(q1[1].report.cancelled).toBe(true);
    expect(q1[1].idempotency_key).not.toBe(q0[1].idempotency_key);
  });

  it('[F14-REQ-014] sub_ref is made only from a well-formed salt: anything else throws, never hashes', async () => {
    await expect(subRefReference('A'.repeat(42), '2000000123456789')).rejects.toThrow('invalid_salt');
    await expect(subRefReference(`${'A'.repeat(42)}=`, '2000000123456789')).rejects.toThrow('invalid_salt');
    await expect(subRefReference(`${'A'.repeat(42)}+`, '2000000123456789')).rejects.toThrow('invalid_salt');
  });
});

describe('[F16-REQ-002] the push batch size counts UTF-8 bytes as Postgres prints jsonb', () => {
  it('counts a two-byte and a four-byte character, and false, as octet_length(p_ops::jsonb::text) does', () => {
    // A four-byte character written as an escape (U+1D49C, a script capital A), one UTF-16 surrogate pair.
    const ops = [{ op: OP, type: 'entry.upsert', id: ASHA_ENTRY, changed: ['in_book'], base: null, data: { final_text: 'Asha said café \u{1D49C}', in_book: false } }];
    // 222: measured with PGlite 0.5.8 (`select octet_length($1::jsonb::text)`) on 4 Dec 2026.
    expect(pushBatchBytes(ops as never)).toBe(222);
    expect(jsonbTextBytes('café')).toBe(7);
    expect(jsonbTextBytes('\u{1D49C}')).toBe(6);
    expect(jsonbTextBytes(false)).toBe(5);
    expect(jsonbTextBytes(true)).toBe(4);
  });
});

describe('[F16 6.2 A] field groups an op names', () => {
  it('accepts a list of known groups, as sync_push does (changed <@ the groups, so an empty list too)', () => {
    expect(isFieldGroupList([...FIELD_GROUPS])).toBe(true);
    expect(isFieldGroupList(['text', 'in_book'])).toBe(true);
    expect(isFieldGroupList([])).toBe(true);
  });

  it('refuses a non-array, an unknown group or a non-string member (sync_push refuses those with 22023)', () => {
    // undefined is refused here too, though sync_push reads a missing `changed` as every group: callers send the list.
    expect(isFieldGroupList(undefined)).toBe(false);
    for (const bad of [null, 'text', { 0: 'text' }, ['text', 'Text'], ['author_edits'], [1], [null]]) {
      expect(isFieldGroupList(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
