-- BL-551 (CR-176, CCO and CPrivO default; counsel has not read it): a person may not cancel an account deletion that
-- support opened for under_13 or under_18_closure (safety_removal is deliberately not on the list for 1.0: its runbook is a draft and counsel Q50 is open, and support cannot open one with that reason). Without this the person can undo the deletion
-- during the 30 days (cancel_account_deletion never looked at who opened the request), which would defeat a closure
-- the person did not choose. A deletion support opened for verified_request (the person asked for it) can still be
-- cancelled; so can every in-app request.
--
-- Replaces one function body, public.cancel_account_deletion(), from 20261005000000. Everything else is identical, except
-- that search_path is now pg_catalog, public, pg_temp (the pinned form the search-path tests require):
-- same lock, same 5-a-day cancellation cap (SCRAT), same restores, same audit event, same return values, same grants
-- (authenticated; revoked from public and anon, restated below because create or replace keeps them but the file
-- states them). The only new behaviour: when the open request has source 'support' and the reason recorded by
-- ops_open_account_deletion is one of the three, the call raises 42501 with the generic message "this deletion
-- cannot be cancelled here" and changes nothing. The message and code say nothing about why: not the reason, not the
-- word support, not an age. The app shows its own neutral line.
--
-- Where the reason lives: the ops.audit_log row ops_open_account_deletion wrote when it created the request
-- (target_profile, detail.request_id, no detail.repeat). That table has no grant to authenticated, so the person can
-- never read it; it is kept 12 months (ops_retention), longer than the 30-day grace. A repeat support call with a
-- different reason does not change the lock: the creating row decides.
--
-- Ordering: after 20261204110000 (it writes the audit rows read here) and 20261005000000. Not applied.
-- Rollback: a later file that re-creates cancel_account_deletion from 20261005000000, the function at line 460 of that file.
-- Hosted apply is a founder step (D-041, CR-73).

create or replace function public.cancel_account_deletion()
returns boolean language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_uid uuid := public.require_user(); v_id uuid; v_source text;
begin
  select id, source into v_id, v_source from deletion_requests
    where profile_id = v_uid and kind = 'account' and status in ('scheduled', 'held') for update;
  if not found then return false; end if;
  if v_source = 'support' and exists (
       select 1 from ops.audit_log l
        where l.target_profile = v_uid and l.detail ->> 'request_id' = v_id::text and not (l.detail ? 'repeat')
          and l.reason_code in ('under_13', 'under_18_closure')) then
    raise exception 'this deletion cannot be cancelled here' using errcode = '42501';
  end if;
  if (select count(*) from deletion_requests d
       where d.profile_id = v_uid and d.kind = 'account' and d.cancelled_at > now() - interval '24 hours') >= 5 then
    raise exception 'too many cancellations today' using errcode = 'SCRAT';
  end if;
  update deletion_requests set status = 'cancelled', cancelled_at = now() where id = v_id;
  update entries set deleted_at = null where author_id = v_uid and deleted_reason = 'account_deletion';
  update children set deleted_at = null, deletion_request_id = null where deletion_request_id = v_id;
  delete from deletion_request_steps where request_id = v_id;
  perform public.audit('account_deletion_cancelled', 'deletion_request', v_id, null);
  return true;
end;
$$;

revoke execute on function public.cancel_account_deletion() from public, anon;
grant execute on function public.cancel_account_deletion() to authenticated;
