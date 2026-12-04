/**
 * Edges of the response envelope (ADR 0017) and the byte helpers that
 * standards.test.ts and integrity.test.ts do not reach (BL-2316): the success
 * shape, a request id without WebCrypto, the remaining HTTP statuses, the
 * 22 class, the fallback from an unhelpful SQLSTATE to the error code, and
 * the digest comparison the pack engine trusts. Each test names its rule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import {
  ApiFailureSchema,
  classifyErrorCode,
  classifyHttpStatus,
  classifySqlstate,
  digestsEqual,
  newRequestId,
  REQUEST_ID_RE,
  success,
  type ApiErrorCode,
} from '../src';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('[ADR-0017] the success envelope', () => {
  it('is ok, the data as given and the request id, nothing else', () => {
    const id = newRequestId();
    const data = { child: 'Asha', letters: 3 };
    const s = success(data, id);
    expect(s).toEqual({ ok: true, data, requestId: id });
    expect(Object.keys(s).sort()).toEqual(['data', 'ok', 'requestId']);
    // A success is never readable as a failure.
    expect(v.safeParse(ApiFailureSchema, s).success).toBe(false);
  });
});

describe('[TDD 06 5.3] request ids', () => {
  it('are still 12 lowercase hex where the runtime has no WebCrypto', () => {
    vi.stubGlobal('crypto', undefined);
    const ids = new Set(Array.from({ length: 20 }, () => newRequestId()));
    for (const id of ids) expect(id).toMatch(REQUEST_ID_RE);
    // Random, not derived from anything: twenty ids are not all the same.
    expect(ids.size).toBeGreaterThan(1);
  });
});

describe('[ADR-0017] HTTP statuses without a SQLSTATE', () => {
  it.each([
    [400, 'bad_request', 'reject'],
    [422, 'bad_request', 'reject'],
    [403, 'forbidden', 'reject'],
    [408, 'timeout', 'retry'],
    [409, 'conflict', 'reject'],
    [410, 'gone', 'reject'],
    [413, 'payload_too_large', 'reject'],
    [426, 'upgrade_required', 'tell_user'],
    [500, 'unavailable', 'retry'],
    [599, 'unavailable', 'retry'],
  ] as const)('%i is %s (%s)', (status, code, action) => {
    expect(classifyHttpStatus(status)).toEqual({ code, action, retryable: action === 'retry' });
  });

  it('anything unlisted is internal and permanent, so an odd status never loops', () => {
    for (const status of [200, 302, 418, 600, -1]) expect(classifyHttpStatus(status)).toEqual({ code: 'internal', action: 'reject', retryable: false });
  });
});

describe('[ADR-0017] SQLSTATE classes', () => {
  it('a data exception (class 22) without its own rule is a permanent bad request', () => {
    expect(classifySqlstate('22P02')).toEqual({ code: 'bad_request', action: 'reject', retryable: false });
    expect(classifySqlstate('22001')).toEqual({ code: 'bad_request', action: 'reject', retryable: false });
  });
});

describe('[ADR-0017] classifyErrorCode falls back to the code when the SQLSTATE says nothing', () => {
  it('an unknown-class SQLSTATE does not hide a retryable code', () => {
    expect(classifyErrorCode({ code: 'unavailable', sqlstate: 'F0000' })).toEqual({ code: 'unavailable', action: 'retry', retryable: true });
    expect(classifyErrorCode({ code: 'unauthorized', sqlstate: 'F0000' })).toEqual({ code: 'unauthorized', action: 'reauth', retryable: true });
  });

  it('a code this build does not know is permanent, never retried', () => {
    expect(classifyErrorCode({ code: 'from_the_future' as ApiErrorCode })).toEqual({ code: 'from_the_future', action: 'reject', retryable: false });
  });
});

describe('[ADR-0016] digestsEqual, the pack file check', () => {
  const a = 'ab'.repeat(32);

  it('is true only for the same digest', () => {
    expect(digestsEqual(a, a)).toBe(true);
    expect(digestsEqual(a, `${'ab'.repeat(31)}ac`)).toBe(false);
    expect(digestsEqual(a, `ac${'ab'.repeat(31)}`)).toBe(false);
  });

  it('is false for a different length or a non-string, never a throw', () => {
    expect(digestsEqual(a, a.slice(0, 62))).toBe(false);
    expect(digestsEqual('', a)).toBe(false);
    expect(digestsEqual(a, undefined as never)).toBe(false);
    expect(digestsEqual(null as never, a)).toBe(false);
  });

  it('compares exactly: an uppercase digest is not the lowercase one', () => {
    expect(digestsEqual(a, a.toUpperCase())).toBe(false);
  });
});
