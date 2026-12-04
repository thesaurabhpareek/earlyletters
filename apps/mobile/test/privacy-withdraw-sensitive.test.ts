/// <reference types="node" />
/**
 * [NS-42-R17] withdrawing stops sync and keeps the letters on the phone (BL-1040 on BL-1044; FR-CMP-16, D-128, CL-081).
 * The Me, Privacy row opens a sheet while sync is On; "Stop syncing" makes one call to `withdraw_sensitive_data`, the
 * server records the withdrawal and deletes nothing, the phone re-reads the gate and sync goes Off. Red on the old code:
 * `withdrawSensitiveData`, `canWithdrawSync`, `buildWithdrawArgs` and the provider's `withdrawSync` do not exist there,
 * and the row had no way to open anything. Fixture: the fictional Asha family's parent, signed in.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSENT_LOCALE, consentShownText, en } from '@scribe/content';
import { HEADER_IDEMPOTENCY_KEY } from '@scribe/api';
import { canWithdrawSync, withdrawServerLine } from '../src/components/settings/privacy.logic';
import { buildWithdrawArgs, type ConsentEnv } from '../src/lib/auth/consent-record';
import { authReducer, consentSteps, canSync, type AuthState, type SyncGate } from '../src/lib/auth/machine.logic';
import { sha256Hex } from '../src/lib/sha256';

vi.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '17.4' } }));
vi.mock('expo-application', () => ({ nativeBuildVersion: '42' }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
let minted = 0;
vi.mock('../src/lib/supabase/client', () => ({
  idempotencyKey: () => `0199a5b0-0000-7000-8000-${String(++minted).padStart(12, '0')}`,
}));

const { withdrawSensitiveData } = await import('../src/lib/auth/consent');
type SupabaseClient = Parameters<typeof withdrawSensitiveData>[0];

const APP = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(APP, rel), 'utf8');
const ASHA_PARENT = '0199a5b0-0000-7000-8000-00000000a5a1';
const ENV: ConsentEnv = { sha256: sha256Hex, appBuild: '42', appVersion: '1.0.0', osVersion: '17.4', platform: 'ios' };

type Args = Record<string, unknown>;
function fakeServer() {
  const sent: { name: string; key: string; args: Args }[] = [];
  const s = { failNext: false, loseNext: false };
  const sb = {
    rpc(name: string, args: Args = {}) {
      return {
        setHeader(header: string, key: string) {
          expect(header).toBe(HEADER_IDEMPOTENCY_KEY);
          sent.push({ name, key, args });
          if (s.failNext) {
            s.failNext = false;
            return Promise.resolve({ data: null, error: { message: 'boom', details: '', hint: '', code: 'SCCON' }, status: 400 });
          }
          return Promise.resolve({ data: [{ act_id: 'act-1', withdrawn: true }], error: null, status: 200 });
        },
      };
    },
  };
  return { sent, server: s, sb: sb as unknown as SupabaseClient };
}

describe('[NS-42-R17] the row opens the sheet only while sync is On', () => {
  it('on: yes. off, unknown (not read), signed out: no', () => {
    expect(canWithdrawSync('on')).toBe(true);
    for (const s of ['off', 'unknown', 'signed_out'] as const) expect(canWithdrawSync(s)).toBe(false);
  });
  it('the server line names Delete account only where the build has it (D-129)', () => {
    expect(withdrawServerLine(true)).toBe('serverKept');
    expect(withdrawServerLine(false)).toBe('serverKeptNoDelete');
    expect(en.settings.privacy.withdraw.serverKept).toMatch(/delete your account/);
    expect(en.settings.privacy.withdraw.serverKeptNoDelete).not.toMatch(/delete/);
  });
  it('the Privacy page wires the row through canWithdrawSync and mounts the sheet', () => {
    const page = read('src/app/settings/privacy.tsx');
    expect(page).toMatch(/canWithdrawSync\(sensitive\.status\)/);
    expect(page).toMatch(/<WithdrawSensitiveSheet/);
    expect(page).toMatch(/onPress=\{rowOpen\}/);
  });
});

describe('[NS-42-R17] the call: one RPC, the server picks version, action and method', () => {
  it('sends exactly the build facts, language, time and the hash of the words shown, and nothing else', () => {
    const shown = consentShownText('sensitive-withdraw');
    const args = buildWithdrawArgs({ shownText: shown, locale: CONSENT_LOCALE, clientRecordedAt: '2026-12-04T10:00:00.000Z' }, ENV);
    expect(Object.keys(args).sort()).toEqual(
      ['p_app_build', 'p_app_version', 'p_client_recorded_at', 'p_locale', 'p_os_major', 'p_platform', 'p_rendered_sha256'],
    );
    expect(args.p_rendered_sha256).toBe(`\\x${sha256Hex(shown)}`);
    expect(args.p_os_major).toBe(17);
    expect(shown).not.toMatch(/Asha/);
  });
  it('every argument the phone sends is a parameter of the server function (migration 20261204100000)', () => {
    const sql = readFileSync(join(APP, '..', '..', 'supabase', 'migrations', '20261204100000_withdraw_sensitive_data.sql'), 'utf8');
    const head = sql.slice(sql.indexOf('create or replace function public.withdraw_sensitive_data('), sql.indexOf(') returns table'));
    const params = [...head.matchAll(/\bp_[a-z_0-9]+/g)].map((m) => m[0]).sort();
    const args = buildWithdrawArgs({ shownText: 'x', locale: 'en', clientRecordedAt: 't' }, ENV);
    expect(Object.keys(args).sort()).toEqual(params);
  });
  it('the shown words are hashed in the manifest id and name the control the sheet really has', () => {
    const w = en.settings.privacy.withdraw;
    for (const line of [w.title, w.stops, w.phoneKept, w.serverKept, w.serverKeptNoDelete, w.turnOnLater]) expect(consentShownText('sensitive-withdraw')).toContain(line);
  });
});

describe('[NS-42-R17] withdrawSensitiveData: one key per withdrawal, retried as the same request', () => {
  beforeEach(() => {
    minted = 0;
  });
  it('calls withdraw_sensitive_data, never record_policy_act, with the idempotency header', async () => {
    const { sb, sent } = fakeServer();
    await withdrawSensitiveData(sb, ASHA_PARENT);
    expect(sent).toHaveLength(1);
    expect(sent[0].name).toBe('withdraw_sensitive_data');
    expect(sent[0].args).not.toHaveProperty('p_action');
    expect(sent[0].args).not.toHaveProperty('p_document');
    expect(sent[0].args.p_locale).toBe(CONSENT_LOCALE);
  });
  it('a failed call throws, and the retry resends the same key and time (one row on the server)', async () => {
    const { sb, sent, server } = fakeServer();
    server.failNext = true;
    await expect(withdrawSensitiveData(sb, ASHA_PARENT)).rejects.toMatchObject({ code: 'SCCON' });
    await withdrawSensitiveData(sb, ASHA_PARENT);
    expect(sent).toHaveLength(2);
    expect(sent[1].key).toBe(sent[0].key);
    expect(sent[1].args.p_client_recorded_at).toBe(sent[0].args.p_client_recorded_at);
  });
  it('after a confirmed withdrawal the next one is a new request with a new key', async () => {
    const { sb, sent } = fakeServer();
    await withdrawSensitiveData(sb, ASHA_PARENT);
    await withdrawSensitiveData(sb, ASHA_PARENT);
    expect(sent[1].key).not.toBe(sent[0].key);
  });
});

describe('[NS-42-R17] after the withdrawal sync is Off, nothing asks again, and the phone deletes nothing', () => {
  const FULL: SyncGate = { termsCurrent: true, ageAttested: true, sensitiveData: true, contentAllowed: true };
  const WITHDRAWN: SyncGate = { ...FULL, sensitiveData: false, contentAllowed: false };
  const on: AuthState = authReducer(authReducer({ status: 'restoring' }, { type: 'RESTORED', userId: ASHA_PARENT }), { type: 'GATE_LOADED', gate: FULL, sensitiveDeclined: false });

  it('the gate read after a withdrawal (my_policy_state says withdraw) leaves the person ready with sync off and no consent step', () => {
    expect(canSync(on)).toBe(true);
    const after = authReducer(on, { type: 'GATE_LOADED', gate: WITHDRAWN, sensitiveDeclined: true });
    expect(after).toEqual({ status: 'ready', userId: ASHA_PARENT, sync: 'off' });
    expect(canSync(after)).toBe(false);
    expect(consentSteps(WITHDRAWN, true)).toEqual([]);
  });
  it('the provider and the call touch no local copy: no wipe, erase, purge, delete or local-store import in either', () => {
    const consent = read('src/lib/auth/consent.ts');
    const fn = consent.slice(consent.indexOf('export async function withdrawSensitiveData'), consent.indexOf('export function isConsentMissing'));
    const provider = read('src/lib/auth/session-provider.tsx');
    const wd = provider.slice(provider.indexOf('async withdrawSync()'), provider.indexOf('refreshGate: checkGate'));
    for (const body of [fn, wd]) {
      expect(body.length).toBeGreaterThan(200);
      expect(body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(/wipe|erase|purge|delete|remove|\.from\(|db\./i);
    }
    expect(wd).toMatch(/checkGate\(\)/);
  });
  it('the sheet offers Save a copy and Keep syncing, and does not name the Delete account route (D-129)', () => {
    const sheet = read('src/components/settings/withdraw-sensitive-sheet.tsx').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sheet).toMatch(/\/settings\/export/);
    expect(sheet).not.toMatch(/delete-account/);
    expect(sheet).toMatch(/auth\.withdrawSync\(\)/);
  });
});
