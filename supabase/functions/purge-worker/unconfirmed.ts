/**
 * BL-581 (COMP-06), the 24-hour half, CR-189 condition 4: delete email accounts that never confirmed.
 *
 * Which accounts are due is decided in the database (ops_unconfirmed_accounts_due, 20261204120000): email provider,
 * never confirmed, never signed in, 24 hours old, and no row anywhere that points at the person. This file only
 * deletes them, through the Auth admin API so Auth removes its own rows (identities, tokens, sessions); the profile
 * goes with the user by its foreign key. Right before each delete the one id is re-checked, so a link opened in
 * between wins.
 *
 * Dry run is the default: counts and one audit row, no delete. Only UNCONFIRMED_SWEEP=delete deletes (config.ts).
 * Logs and the audit row hold counts only: no address, no id, no error text. A failed delete is counted and left
 * for tomorrow's run; the daily run is idempotent.
 */
import { overBudget, type Ctx } from './context.ts';

/** One run is bounded so a backlog drains over days instead of holding the daily task. */
export const UNCONFIRMED_BATCH = 200;

export interface SweepResult { found: number; deleted: number; held: number; failed: number; dryRun: boolean }

export async function sweepUnconfirmed(ctx: Ctx): Promise<SweepResult> {
  const dryRun = ctx.cfg.unconfirmedSweep !== 'delete';
  const now = ctx.now().toISOString();
  const due = await ctx.d.unconfirmedDue(now, UNCONFIRMED_BATCH);
  const ids = Array.isArray(due?.ids) ? due.ids : [];
  const held = Number(due?.held) || 0;
  let deleted = 0, failed = 0;
  if (!dryRun) {
    for (const id of ids) {
      if (overBudget(ctx)) break;
      try {
        const still = await ctx.d.unconfirmedDue(ctx.now().toISOString(), 1, id);
        if (!still.ids.includes(id)) continue;
        if ((await ctx.c.auth.deleteUser(id)) === 'deleted') deleted++;
      } catch (e) {
        failed++;
        ctx.log.exception('retention.failed', e, { task: 'accounts', counts: { failed: 1 } });
      }
    }
  }
  await ctx.d.unconfirmedRecord(ids.length, deleted, held, failed, dryRun);
  ctx.log.info('retention.done', {
    task: 'accounts', outcome: dryRun ? 'skipped' : 'ok', counts: { ids: ids.length, rows: deleted, held, failed },
  });
  return { found: ids.length, deleted, held, failed, dryRun };
}
