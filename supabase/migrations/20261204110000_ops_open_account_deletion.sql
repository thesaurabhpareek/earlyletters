-- BL-551 (DATA-REQ-027, CR-40, CR-176 option 3): public.ops_open_account_deletion(p_profile, p_reason, p_ticket, p_skip_grace),
-- the service-role call that lets support open an account deletion for another person (an emailed request, an
-- under-13 or under-18 closure, a safety removal). Before this file nothing could: request_account_deletion works
-- only for the signed-in person and refuses source 'support'.
--
-- It takes the same steps as request_account_deletion (20261005000000): one deletion_requests row, status
-- 'scheduled', scheduled_for = now() + 30 days; the person's entries soft-deleted with reason 'account_deletion';
-- books where they are the only parent marked deleted; the same deletion_request_steps rows. From there the same
-- worker (purge_due, prepare_account_purge, finalize_account_deletion) does everything. There is no second purge
-- path and the grace is the same 30 days.
--
-- p_skip_grace is in the signature as BL-551 names it, and it is DELIBERATELY CLOSED: true raises
-- feature_not_supported (0A000) and records nothing. DATA-REQ-027 allows skipping the grace for under-13 data "when
-- counsel requires it", and counsel has not confirmed that. Reopening it needs a ruling in docs/agents/cto/RULINGS.md
-- that records counsel's confirmation; then a new migration replaces this function (never edit this file).
--
-- Who: service_role only (execute revoked from public, anon, authenticated). Not reachable from any client.
-- A repeat for a person with an open request, including one the person made in the app, returns that request with
-- already_open true, creates no request and no step, and writes one audit row of its own (marked repeat), so every
-- support touch is on record. A race with an in-app request that inserts first (unique index
-- deletion_requests_one_active) is caught and answered the same way, never as a raw 23505.
-- Reasons accepted: under_13, under_18_closure (CR-40), verified_request, safety_removal; anything else is 22023.
-- Audit: one ops.audit_log row (runbook under_13, safety_removal or deletion; ids and counts only) and two
-- audit_events rows (support_access, account_deletion_requested; actor_kind 'support'). No entry text, no child name,
-- no email, no free text from the caller: the ticket is a reference matching ^[A-Za-z0-9][A-Za-z0-9_.:#-]{0,79}$.
-- Not limited by the 5-a-day rate cap that protects a person's own account: support acts on verified requests.
--
-- The reason is kept in the ops.audit_log row (detail.request_id); 20261204110500 reads it so cancel_account_deletion
-- can refuse the person on under_13, under_18_closure and safety_removal (CR-176).
--
-- Ordering: after 20261127110000 (newest) and after 20261111010000 (audit_events support rows) and 20261005000000.
-- Adds one function; no table, column or new data. grants.mjs and APPLY.md carry its line.
-- Rollback: drop function public.ops_open_account_deletion(uuid, text, text, boolean); requests already opened stay
-- and are finished or cancelled like any other. Hosted apply is a founder step (D-041, CR-73); not applied anywhere.

create or replace function public.ops_open_account_deletion(p_profile uuid, p_reason text, p_ticket text, p_skip_grace boolean default false)
returns table (request_id uuid, scheduled_for timestamptz, already_open boolean)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_id uuid;
  v_when timestamptz;
  v_entries int;
  v_books int;
  v_runbook text;
  v_repeat boolean := false;
begin
  if p_skip_grace is true then
    raise exception 'skipping the grace period is not available' using errcode = '0A000';
  end if;
  if p_profile is null
     or p_reason is null or p_reason not in ('under_13', 'under_18_closure', 'verified_request', 'safety_removal')
     or p_ticket is null or p_ticket !~ '^[A-Za-z0-9][A-Za-z0-9_.:#-]{0,79}$' then
    raise exception 'support deletion request out of range' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile) then
    raise exception 'no such profile' using errcode = '22023';
  end if;

  -- One request at a time per person, so two calls cannot both pass the open-request check.
  perform pg_advisory_xact_lock(hashtextextended('ops_open_account_deletion:' || p_profile::text, 0));

  select d.id, d.scheduled_for into v_id, v_when from public.deletion_requests d
    where d.profile_id = p_profile and d.kind = 'account' and d.status in ('scheduled', 'held', 'executing');
  if not found then
    begin
      v_when := now() + interval '30 days';
      insert into public.deletion_requests (kind, profile_id, status, source, scheduled_for)
        values ('account', p_profile, 'scheduled', 'support', v_when)
        returning id into v_id;
    exception when unique_violation then
      -- The person's own request landed between the check and the insert: answer with theirs.
      select d.id, d.scheduled_for into v_id, v_when from public.deletion_requests d
        where d.profile_id = p_profile and d.kind = 'account' and d.status in ('scheduled', 'held', 'executing');
      if not found then raise; end if;
      v_repeat := true;
    end;
  else
    v_repeat := true;
  end if;

  if v_repeat then
    perform public.ops_audit_write('support', case p_reason when 'under_13' then 'under_13' when 'safety_removal' then 'safety_removal' else 'deletion' end,
      p_reason, p_ticket, p_profile, null, null, jsonb_build_object('request_id', v_id, 'repeat', true));
    insert into public.audit_events (actor_id, actor_kind, action, subject_type, subject_id, detail)
    values (null, 'support', 'support_access', 'deletion_request', v_id, jsonb_build_object('reason_code', p_reason, 'repeat', true));
    return query select v_id, v_when, true;
    return;
  end if;

  update public.entries set deleted_at = now(), deleted_reason = 'account_deletion'
    where author_id = p_profile and deleted_at is null;
  get diagnostics v_entries = row_count;

  update public.children c set deleted_at = now(), deletion_request_id = v_id
    where c.deleted_at is null
      and exists (select 1 from public.child_members m where m.child_id = c.id and m.profile_id = p_profile and m.role = 'parent')
      and not exists (select 1 from public.child_members m where m.child_id = c.id and m.role = 'parent' and m.profile_id <> p_profile);
  get diagnostics v_books = row_count;

  insert into public.deletion_request_steps (request_id, step)
    select v_id, s from unnest(array['storage_objects', 'apple_token_revoke', 'posthog',
      'email_provider', 'receipt_email', 'auth_user', 'powersync_verify']) s;
  if v_books > 0 then
    insert into public.deletion_request_steps (request_id, step) values (v_id, 'contributor_export_notice');
  end if;

  v_runbook := case p_reason when 'under_13' then 'under_13' when 'safety_removal' then 'safety_removal' else 'deletion' end;
  perform public.ops_audit_write('support', v_runbook, p_reason, p_ticket, p_profile, null, null,
    jsonb_build_object('request_id', v_id, 'entries', v_entries, 'books', v_books));
  insert into public.audit_events (actor_id, actor_kind, action, subject_type, subject_id, detail)
  values (null, 'support', 'support_access', 'deletion_request', v_id, jsonb_build_object('reason_code', p_reason));
  insert into public.audit_events (actor_id, actor_kind, action, subject_type, subject_id, detail)
  values (null, 'support', 'account_deletion_requested', 'deletion_request', v_id,
          jsonb_build_object('entries', v_entries, 'books', v_books, 'source', 'support'));

  return query select v_id, v_when, false;
end;
$$;

revoke execute on function public.ops_open_account_deletion(uuid, text, text, boolean) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ops_open_account_deletion(uuid, text, text, boolean) to service_role';
  end if;
end;
$$;
