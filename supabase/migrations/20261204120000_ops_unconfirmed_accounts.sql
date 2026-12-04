-- BL-581 (COMP-06), the 24-hour half, ruled by CR-189 condition 4 (CDO-27): the database side of the worker that
-- removes email accounts that were never confirmed. LEGAL-REQ-001: no server account without a Terms acceptance.
--
-- Purpose. Email sign-in uses shouldCreateUser = true, so Auth creates a user the moment a code is sent. A person
-- who never opens the email leaves a user behind. This file adds the two functions the purge-worker Edge Function
-- (task daily, supabase/functions/purge-worker/unconfirmed.ts) calls; the delete itself goes through the Auth admin
-- API, never through SQL here, so Auth cleans its own tables (identities, tokens, sessions).
--   1. ops_unconfirmed_accounts_due(p_now, p_limit, p_only): the ids the worker may delete, plus how many it kept.
--      An account is due only if ALL hold: created 24 hours or more before p_now; provider is email; email never
--      confirmed, phone never confirmed, never signed in; and nothing in the database points at it. "Nothing" is read
--      from the catalog, not a list: every foreign key to public.profiles or auth.users outside the auth schema is
--      checked, so a table added later is guarded with no edit here. A profile with a display name or signs-as is kept.
--      Apple and Google accounts are never due (their provider is not email). p_only re-checks one id right before its
--      delete, so a link opened in between wins. The answer is ids and a count of kept accounts: no address, no text.
--   2. ops_unconfirmed_accounts_record(...): one audit row of counts (found, deleted, kept, failed, dry run). Counts only.
-- It also adds the runbook value 'unconfirmed_sweep' to ops.audit_log's closed list.
--
-- Ordering: after 20261124120000 (ops_cron_health) and 20261004200000 (ops.audit_log, ops_audit_write). Nothing else.
-- The worker runs in dry-run (counts and an audit row, no delete) until the function secret UNCONFIRMED_SWEEP=delete
-- is set; that is a console step (FOUNDER_QUEUE).
--
-- Own grants: execute revoked from public, anon, authenticated; service_role only (supabase/tests/grants.mjs).
-- security definer, search_path pg_catalog, public, pg_temp. No table, column or index is added.
-- Rollback (a later file): drop function public.ops_unconfirmed_accounts_record(integer,integer,integer,integer,boolean);
-- drop function public.ops_unconfirmed_accounts_due(timestamptz,integer,uuid); the audit constraint may stay wide
-- (rows already written with the new runbook value cannot be removed: the log is append-only until retention).
-- Hosted apply is a founder step (CR-73); nothing here applies to any remote project.

alter table ops.audit_log drop constraint if exists audit_log_runbook_check;
alter table ops.audit_log add constraint audit_log_runbook_check check (runbook in ('deletion', 'dsar', 'legal_process',
  'preservation', 'safety_removal', 'under_13', 'third_party_health', 'restore_replay', 'restore_drill', 'incident_scope',
  'verify_deletion', 'break_glass', 'unconfirmed_sweep'));

create or replace function public.ops_unconfirmed_accounts_due(
  p_now timestamptz default now(), p_limit integer default 100, p_only uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_guards text := 'true';
  v_sql text;
  v_ids uuid[];
  v_held integer;
begin
  -- Every table that holds a row for this person, read from the catalog.
  select coalesce(string_agg(format('not exists (select 1 from %s t where t.%I = u.id)', k.rel, k.col), ' and '), 'true')
    into v_guards
    from (
      select distinct c.conrelid::regclass::text as rel, a.attname as col
        from pg_constraint c
        join pg_class cl on cl.oid = c.conrelid
        join pg_namespace n on n.oid = cl.relnamespace
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f'
         and array_length(c.conkey, 1) = 1
         and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
         and c.conrelid <> 'public.profiles'::regclass
         and n.nspname <> 'auth'
    ) k;

  v_sql := format($q$
    with cand as (
      select u.id, u.created_at,
             (%s
              and not exists (select 1 from public.profiles p where p.id = u.id
                              and (p.display_name is not null or p.signs_as is not null))) as clean
        from auth.users u
       where u.created_at <= $1 - interval '24 hours'
         and u.email_confirmed_at is null
         and u.phone_confirmed_at is null
         and u.last_sign_in_at is null
         and coalesce(u.raw_app_meta_data ->> 'provider', '') = 'email'
         and ($3::uuid is null or u.id = $3)
    )
    select coalesce((select array_agg(s.id) from (select id from cand where clean order by created_at, id limit $2) s),
                    '{}'::uuid[]),
           (select count(*)::integer from cand where not clean)$q$, v_guards);
  execute v_sql into v_ids, v_held using v_now, v_limit, p_only;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'held', v_held);
end;
$$;

create or replace function public.ops_unconfirmed_accounts_record(
  p_found integer, p_deleted integer, p_held integer, p_failed integer, p_dry_run boolean)
returns bigint
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select public.ops_audit_write('purge-worker', 'unconfirmed_sweep', 'never_confirmed', 'BL-581', null, null, null,
    jsonb_build_object('found', greatest(coalesce(p_found, 0), 0), 'deleted', greatest(coalesce(p_deleted, 0), 0),
                       'held', greatest(coalesce(p_held, 0), 0), 'failed', greatest(coalesce(p_failed, 0), 0),
                       'dry_run', coalesce(p_dry_run, true)));
$$;

revoke all on function public.ops_unconfirmed_accounts_due(timestamptz, integer, uuid) from public, anon, authenticated;
revoke all on function public.ops_unconfirmed_accounts_record(integer, integer, integer, integer, boolean) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ops_unconfirmed_accounts_due(timestamptz, integer, uuid) to service_role;
    grant execute on function public.ops_unconfirmed_accounts_record(integer, integer, integer, integer, boolean) to service_role;
  end if;
end $$;

comment on function public.ops_unconfirmed_accounts_due(timestamptz, integer, uuid) is
  'Ids of email accounts never confirmed, 24 hours old, with nothing pointing at them, and a count of kept ones. The worker deletes them through the Auth admin API (BL-581).';
comment on function public.ops_unconfirmed_accounts_record(integer, integer, integer, integer, boolean) is
  'One audit row of counts for a never-confirmed account sweep. Counts only, no address, no id (BL-581).';
