-- BL-1044 (DA-3): withdraw_sensitive_data(), the server half of "stop syncing" (D-128, CR-201 D-18, CL-081).
--
-- Purpose. A parent who turns sensitive-data consent off needs one server call that records the withdrawal
-- as a policy act and nothing else. Before this file the only route was a client calling record_policy_act
-- with a document version it had to look up, an action and a method it had to get right; a wrong version or
-- method left no valid withdrawal on record, and nothing named "withdraw" existed for the phone to call.
-- After it, the phone calls withdraw_sensitive_data(app_version, platform, ...) and the server picks the
-- version the person accepted, the fixed method 'settings_toggle' and the fixed surface.
--
-- What it does, and only this: appends one policy_acceptances row (document 'sensitive-data', action
-- 'withdraw', against the version the person last accepted) through record_policy_act, so every guard of that
-- function applies (a signed-in full account, no anonymous session, allowlisted context, the 60 an hour and
-- 200 a day ceilings, the idempotency key). From that row on, content_gate_state(...).sensitive_data is false:
-- sync_pull and sync_books answer the closed page (20261123100000), and every content write raises SCCON
-- (require_content_consent), so the phone pauses its outbox and keeps its local copy.
--
-- What it never does. It deletes nothing and queues nothing for deletion: no entries, held drafts,
-- recordings, books or account rows are read for change, and no deletion_requests row is made. Deleting what
-- is on our servers stays the person's separate act (request_account_deletion). Under the accepted mode
-- (CL-081): writes stop on withdrawal, nothing is deleted by the withdrawal itself. The rejected variant in
-- docs/tdd/05-privacy-compliance.md 7.2 (a p_delete argument and a purge date) is not built.
--
-- Answer: one row (act_id uuid, withdrawn boolean). withdrawn = true when this call recorded the withdrawal.
-- withdrawn = false, with the id of the person's latest sensitive-data act, when there was nothing to
-- withdraw (never accepted, declined, or already withdrawn); no row is written then, so a second tap and a
-- replay are quiet. Two calls at once for one person are serialised by a per-person advisory lock, so one
-- withdrawal row, never two. A person who never answered sensitive-data gets act_id null.
--
-- Same SECURITY DEFINER pattern as the other consent functions: pinned search_path, require_user() first
-- (an anonymous session is SCANO), execute for authenticated only, nothing for anon, PUBLIC or service_role.
-- The function takes no profile id: it only ever acts for auth.uid().
--
-- Ordering: after 20261108000000_consent_record_fields.sql (the 13-argument record_policy_act it calls) and
-- 20261123100000_sync_pull_consent_gate.sql (the closed pull). Touches no table and no other function.
-- Rollback: drop function public.withdraw_sensitive_data(text, text, text, timestamptz, bytea, text, integer);
-- Withdrawal rows already written stay (policy_acceptances is append-only, and they are the record).

create or replace function public.withdraw_sensitive_data(
  p_app_version text,
  p_platform text,
  p_locale text default null,
  p_client_recorded_at timestamptz default null,
  p_rendered_sha256 bytea default null,
  p_app_build text default null,
  p_os_major integer default null
) returns table (act_id uuid, withdrawn boolean)
language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_uid uuid := public.require_user();
  v_last record;
  v_id uuid;
begin
  -- One withdrawal per person at a time: a double tap or a retry racing its first call waits here, then
  -- sees the withdraw row and answers withdrawn = false.
  perform pg_advisory_xact_lock(hashtextextended('withdraw_sensitive_data:' || v_uid::text, 0));

  select a.id, a.version, a.action into v_last
    from public.policy_acceptances a
   where a.profile_id = v_uid and a.document = 'sensitive-data'
     and a.action in ('accept', 'decline', 'withdraw')
   order by a.accepted_at desc, a.id desc
   limit 1;

  -- Nothing to withdraw: never answered, declined, or already withdrawn. No row, no error.
  if v_last.id is null or v_last.action <> 'accept' then
    return query select v_last.id, false;
    return;
  end if;

  v_id := public.record_policy_act('sensitive-data', v_last.version, 'withdraw', 'settings_toggle',
                                   'settings.privacy.sensitive', p_app_version, p_platform, p_locale,
                                   p_client_recorded_at, p_rendered_sha256, '{}'::jsonb, p_app_build, p_os_major);
  return query select v_id, true;
end;
$$;

comment on function public.withdraw_sensitive_data(text, text, text, timestamptz, bytea, text, integer) is
  'Records the caller''s withdrawal of sensitive-data consent as a policy act (settings_toggle). Deletes nothing. BL-1044, CL-081.';

revoke execute on function public.withdraw_sensitive_data(text, text, text, timestamptz, bytea, text, integer) from public, anon;
grant execute on function public.withdraw_sensitive_data(text, text, text, timestamptz, bytea, text, integer) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke execute on function public.withdraw_sensitive_data(text, text, text, timestamptz, bytea, text, integer) from service_role';
  end if;
end;
$$;
