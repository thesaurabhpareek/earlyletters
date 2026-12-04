-- BL-551 (CR-40, DATA-REQ-027): public.ops_open_account_deletion(p_profile, p_reason, p_ticket, p_skip_grace).
-- Support opens an account deletion for another person: a verified request by email (Route 1 of
-- docs/ops/runbooks/data-requests-by-email.md) or an under-13 or under-18 closure (docs/ops/runbooks/underage-account.md
-- section 4). Until now request_account_deletion worked only for the signed-in person and refused 'support'.
--
-- What it does, in the same steps as request_account_deletion (20261005000000):
--   1. checks the arguments (closed reason list, ticket shape; skipping the 30-day wait only for under_13),
--   2. finds an open request for the person (scheduled, held or executing) and returns it: nothing new is written
--      to the request, the entries or the books (a repeat call is safe),
--   3. otherwise inserts one deletion_requests row with source 'support' and scheduled_for = now() + 30 days
--      (now() when p_skip_grace is true),
--   4. tombstones the person's own letters (deleted_reason 'account_deletion', so cancel_account_deletion restores
--      them) and the books where they are the only parent; never another author's letters, never a book with
--      another parent (no cascade across authors, DB-R20),
--   5. inserts the same deletion_request_steps rows (and contributor_export_notice when a book is tombstoned).
-- Every call, including a repeat, writes one ops.audit_log row (runbook 'under_13' for an under-13, else 'deletion';
-- the reason code and ticket; the person's id) and one public.audit_events row: action 'support_access'. A new request
-- also writes 'account_deletion_requested' with actor_kind 'support'. Details hold enums, booleans and counts only:
-- no letter text, no audio, no child name, no email.
--
-- A person with no profile (never signed up, or already deleted) raises P0002 and writes nothing. A closed
-- (completed) request leaves no profile behind, so it is the same answer. A cancelled request does not block a new one.
-- A legal hold is not checked here: purge_due moves a due request to 'held', as for a request made in the app.
--
-- Access: service_role only. security definer (it must write audit tables and tombstone rows that service_role has no
-- table grant on), search_path pg_catalog, public, pg_temp. Own grants below; line added to supabase/tests/grants.mjs.
-- Adds one function; changes and drops nothing. Rollback: drop function public.ops_open_account_deletion(uuid, text, text, boolean);
-- Hosted apply is a founder step (CR-73, D-041); nothing here applies to any remote project.

create or replace function public.ops_open_account_deletion(p_profile uuid, p_reason text, p_ticket text, p_skip_grace boolean default false)
returns table (request_id uuid, scheduled_for timestamptz, already_open boolean)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_id uuid;
  v_when timestamptz;
  v_open boolean := false;
  v_entries int := 0;
  v_books int := 0;
  v_runbook text;
begin
  if p_profile is null or p_skip_grace is null
     or p_reason is null or p_reason not in ('account_holder_email', 'under_13', 'under_18_closure', 'safety_removal')
     or p_ticket is null or p_ticket !~ '^[A-Za-z0-9][A-Za-z0-9_.:#-]{0,79}$' then
    raise exception 'support deletion request out of range' using errcode = '22023';
  end if;
  if p_skip_grace and p_reason <> 'under_13' then
    raise exception 'the 30-day wait is skipped only for an under-13' using errcode = '22023';
  end if;
  v_runbook := case when p_reason = 'under_13' then 'under_13' else 'deletion' end;

  -- One lock per person, so two support calls (or one racing the person's own tap) cannot both open a request.
  perform pg_advisory_xact_lock(hashtextextended('open_account_deletion:' || p_profile::text, 0));
  if not exists (select 1 from public.profiles p where p.id = p_profile) then
    raise exception 'no such account' using errcode = 'P0002';
  end if;

  select d.id, d.scheduled_for into v_id, v_when from public.deletion_requests d
    where d.profile_id = p_profile and d.kind = 'account' and d.status in ('scheduled', 'held', 'executing');
  if found then
    v_open := true;
    -- An under-13 whose own request is still in its wait: bring the date forward. Never moves it later,
    -- never touches a held or executing request.
    if p_skip_grace and v_when > now()
       and exists (select 1 from public.deletion_requests d where d.id = v_id and d.status = 'scheduled') then
      update public.deletion_requests d set scheduled_for = now() where d.id = v_id returning d.scheduled_for into v_when;
    end if;
  else
    v_when := case when p_skip_grace then now() else now() + interval '30 days' end;
    insert into public.deletion_requests (kind, profile_id, status, source, scheduled_for, had_active_subscription)
      values ('account', p_profile, 'scheduled', 'support', v_when, null)
      returning id into v_id;

    update public.entries e set deleted_at = now(), deleted_reason = 'account_deletion'
      where e.author_id = p_profile and e.deleted_at is null;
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

    insert into public.audit_events (actor_id, actor_kind, action, subject_type, subject_id, child_id, detail)
      values (null, 'support', 'account_deletion_requested', 'deletion_request', v_id, null,
              jsonb_build_object('entries', v_entries, 'books', v_books, 'source', 'support', 'skip_grace', p_skip_grace));
  end if;

  perform public.ops_audit_write('support', v_runbook, p_reason, p_ticket, p_profile, null, null,
    jsonb_build_object('action', 'open_account_deletion', 'repeat', v_open, 'skip_grace', p_skip_grace,
                       'entries', v_entries, 'books', v_books));
  insert into public.audit_events (actor_id, actor_kind, action, subject_type, subject_id, child_id, detail)
    values (null, 'support', 'support_access', 'deletion_request', v_id, null,
            jsonb_build_object('reason_code', p_reason, 'repeat', v_open));

  return query select v_id, v_when, v_open;
end;
$$;

revoke all on function public.ops_open_account_deletion(uuid, text, text, boolean) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ops_open_account_deletion(uuid, text, text, boolean) to service_role;
  end if;
end $$;

comment on function public.ops_open_account_deletion(uuid, text, text, boolean) is
  'Support opens an account deletion for another person (source support, same steps as request_account_deletion, audited, idempotent on an open request). Service role only (BL-551, DATA-REQ-027).';
