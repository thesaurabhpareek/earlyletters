-- BL-362 (remainder, server half; docs/emails/SECURITY.md 3.7 "Account deletion", threat A1): asking to
-- delete an account needs a sign-in in the last 10 minutes, in a session that still exists.
--
-- Before this file request_account_deletion trusted any live access token: an unlocked phone in another
-- person's hands, or a stolen token, was enough to start the deletion of the account, its letters and the
-- books it alone keeps. It now refuses unless public.backup_recent_sign_in() is true: the newest amr
-- timestamp in the caller's JWT is at most 600 seconds old AND the token's session_id is a live row in
-- auth.sessions for this person (not signed out, not past not_after). That is the rule "Delete the backup"
-- has used since 20261023000000 (section 1); this file calls the same function, so there is one copy of
-- the rule. A refreshed token keeps the amr of the sign-in that made its session, so a refresh cannot make
-- an old session look fresh (the backup file's comment and supabase/tests/audio_backup*.test.mjs; not
-- verified against a hosted project, see the PR).
--
-- The refusal is SQLSTATE SCSTP with detail step_up_required, the code and detail backup_delete_all
-- raises, so the app's existing "sign in again, then retry" vocabulary applies (apps/mobile
-- lib/backup/contract.ts). The message carries no value.
--
-- Where the check sits: first, right after require_user() (which still answers 28000 and SCANO before
-- it), before the source check, before the read that returns an open request, before the rate-limit
-- count and before any change (SECURITY.md: "before any change"). A stale session therefore learns
-- nothing from this call and is never counted against the 5-a-day limit. Returning an open request to a
-- stale session would reveal little (the person can already read their own deletion_requests row through
-- its select policy), but one rule with no exceptions is easier to hold, and the repeat-after-a-lost-answer
-- case is still served within the 10 minutes that follow the sign-in.
--
-- Unchanged on purpose:
--   cancel_account_deletion is not gated: undoing a deletion must stay easy (30-day undo).
--   Service-role and ops paths never call this function: service_role holds no EXECUTE on it
--   (supabase/tests/grants.mjs SERVICE_ROLE_FUNCTIONS), require_user() refuses a call with no person, and
--   the purge worker's functions (ops_deletion_work, record_deletion_step, prepare_account_purge,
--   finalize_account_deletion and the rest) only read and update requests that already exist. No other
--   function inserts an account deletion request, so none of them is affected.
--   Everything else in the body is 20261005000000's (section 3) line for line: the source check, the
--   repeat-returns-open branch, the SCRAT limit, the steps, the audit row. Same signature, security
--   definer and grants (restated below, unchanged: authenticated only). The search_path is the one the
--   function has had since 20261015000000 section 7 re-pinned it (pg_catalog, public, pg_temp); the text
--   in 20261005000000 still reads `public, pg_catalog`, but a create or replace with that text would undo
--   the re-pin (supabase/tests/pg_temp_search_path.test.mjs and v1_gate_search_path.test.mjs).
--
-- Apply after 20261005000000_family_cap_language_idempotency.sql (the body this replaces) and
-- 20261023000000_backup_server.sql (backup_recent_sign_in, backup_session_live), never before either.
-- Apply on the hosted project only once an app build that answers SCSTP on Delete account by asking for a
-- fresh sign-in is on TestFlight; an older build gets a plain failure on Delete account, with nothing lost.
-- ROLLBACK: a later file that re-creates public.request_account_deletion from section 3 of
-- 20261005000000 (line 408). No data changes, so nothing else needs undoing. Hosted apply is a founder
-- step (CR-73); nothing here applies to any remote project.

create or replace function public.request_account_deletion(p_source text, p_had_active_subscription boolean default null)
returns table (request_id uuid, scheduled_for timestamptz)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_uid uuid := public.require_user();
  v_id uuid;
  v_when timestamptz;
  v_entries int;
  v_books int;
begin
  -- BL-362: a sign-in in the last 10 minutes, in a live session, before anything is read or changed.
  if not public.backup_recent_sign_in() then
    raise exception 'sign in again to delete this account' using errcode = 'SCSTP', detail = 'step_up_required';
  end if;
  if p_source is null or p_source not in ('ios', 'android', 'web') then
    raise exception 'source must be ios, android or web' using errcode = '22023';
  end if;
  select d.id, d.scheduled_for into v_id, v_when from deletion_requests d
    where d.profile_id = v_uid and d.kind = 'account' and d.status in ('scheduled', 'held', 'executing');
  if found then return query select v_id, v_when; return; end if;

  if (select count(*) from deletion_requests d
       where d.profile_id = v_uid and d.kind = 'account' and d.requested_at > now() - interval '24 hours') >= 5 then
    raise exception 'too many deletion requests today' using errcode = 'SCRAT';
  end if;

  v_when := now() + interval '30 days';
  insert into deletion_requests (kind, profile_id, status, source, scheduled_for, had_active_subscription)
    values ('account', v_uid, 'scheduled', p_source, v_when, p_had_active_subscription)
    returning id into v_id;

  update entries set deleted_at = now(), deleted_reason = 'account_deletion'
    where author_id = v_uid and deleted_at is null;
  get diagnostics v_entries = row_count;

  update children c set deleted_at = now(), deletion_request_id = v_id
    where c.deleted_at is null
      and exists (select 1 from child_members m where m.child_id = c.id and m.profile_id = v_uid and m.role = 'parent')
      and not exists (select 1 from child_members m where m.child_id = c.id and m.role = 'parent' and m.profile_id <> v_uid);
  get diagnostics v_books = row_count;

  insert into deletion_request_steps (request_id, step)
    select v_id, s from unnest(array['storage_objects', 'apple_token_revoke', 'posthog',
      'email_provider', 'receipt_email', 'auth_user', 'powersync_verify']) s;
  if v_books > 0 then
    insert into deletion_request_steps (request_id, step) values (v_id, 'contributor_export_notice');
  end if;

  perform public.audit('account_deletion_requested', 'deletion_request', v_id, null,
    jsonb_build_object('entries', v_entries, 'books', v_books, 'source', p_source));
  return query select v_id, v_when;
end;
$$;

-- Grants as before (20261002020000): the person themself only.
revoke execute on function public.request_account_deletion(text, boolean) from public, anon;
grant execute on function public.request_account_deletion(text, boolean) to authenticated;
