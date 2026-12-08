import { HttpError, audit } from '@/lib/roster-server';
import { toIstDate } from '@/lib/ist';
import { cleanReason } from '@/lib/leave-controls';
import { convertLop, payrollMonthOf } from '@/lib/leave-credits';
import { fmtQ, quarter } from '@/lib/leave';
import type { Db } from '@/lib/leave-server';

/**
 * Adjustments, cash-outs and FnF payouts: a person's balance changed by hand. Each is one ledger line (nothing is edited or deleted), with the
 * reason, who made it and the payroll month it lands in. Never for yourself. A cash-out can only use available days, not days held for waiting requests.
 */
export type AdjustKind = 'adjustment' | 'cash-out' | 'fnf';
const TYPE: Record<AdjustKind, string> = { adjustment: 'Adjustment', 'cash-out': 'Cash-out', fnf: 'Paid in FnF' };
const AUDIT: Record<AdjustKind, string> = { adjustment: 'adjustment', 'cash-out': 'cash_out', fnf: 'fnf_payout' };
const HELD = ['In process', 'Pending for approval', 'Auto-rejected'];
export const MAX_ADJUST = 365;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12' → '25 Nov – 24 Dec 2026' */
export function payrollRange(key: string): string {
  const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
  return `25 ${MON[(m + 10) % 12]} – 24 ${MON[m - 1]} ${y}`;
}

/** Amounts are in quarter days. Returns an error message or null. */
export function validateAmount(kind: AdjustKind, amount: unknown, available: number): string | null {
  if (kind === 'fnf') return null;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'Enter an amount in quarter days.';
  if (Math.abs(amount / 0.25 - Math.round(amount / 0.25)) > 1e-9) return 'Amounts are in quarter days: 0.25, 0.5, 0.75…';
  if (amount === 0) return 'The amount can’t be zero.';
  if (Math.abs(amount) > MAX_ADJUST) return `The amount can’t be more than ${MAX_ADJUST} days.`;
  if (kind === 'cash-out') {
    if (amount < 0) return 'A cash-out is a positive number of days.';
    if (amount > available + 1e-9) return `Only ${fmtQ(Math.max(0, available))} is available to cash out.`;
  }
  return null;
}

export interface Person { userId: number; name: string; role: string; status: string; tlName: string | null; balance: number; held: number; available: number }
export async function peopleWithBalances(db: Db): Promise<Person[]> {
  const rows = await db.query<{ user_id: number; name: string; role: string; status: string; tl_name: string | null; balance: string; held: string }>(
    `SELECT u.user_id, u.name, u.role, u.status,
            (SELECT t.name FROM reporting_lines l JOIN users t ON t.user_id = l.tl_user_id WHERE l.user_id = u.user_id ORDER BY l.effective_from DESC LIMIT 1) AS tl_name,
            COALESCE((SELECT SUM(amount) FROM leave_ledger l WHERE l.user_id = u.user_id), 0) AS balance,
            COALESCE((SELECT SUM(d.charge) FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id WHERE r.user_id = u.user_id AND d.kind = 'leave' AND d.state <> 'cancelled' AND r.status = ANY($1::text[])), 0) AS held
       FROM users u WHERE u.platform_domain <> 'pcg' AND u.role IN ('agent','tl','quality') AND u.status IN ('active','disabled') ORDER BY u.name`, [HELD]);
  return rows.map(r => ({ userId: r.user_id, name: r.name, role: r.role, status: r.status, tlName: r.tl_name, balance: Number(r.balance), held: Number(r.held), available: quarter(Number(r.balance) - Number(r.held)) }));
}

export async function recentEntries(db: Db) {
  const rows = await db.query<{ id: string; entry_at: string; entry_type: string; name: string; amount: string; payroll_month: string | null; by_name: string | null; reason: string | null }>(
    `SELECT l.id, l.entry_at, l.entry_type, u.name, l.amount, to_char(l.payroll_month,'YYYY-MM') AS payroll_month, b.name AS by_name, COALESCE(l.reason, l.description) AS reason
       FROM leave_ledger l JOIN users u ON u.user_id = l.user_id LEFT JOIN users b ON b.user_id = l.created_by_user_id
      WHERE l.entry_type IN ('Adjustment','Cash-out','Paid in FnF') ORDER BY l.entry_at DESC, l.id DESC LIMIT 200`);
  return rows.map(r => ({ id: Number(r.id), at: r.entry_at, type: r.entry_type, person: r.name, amount: Number(r.amount), payrollMonth: r.payroll_month, by: r.by_name ?? 'System', reason: r.reason ?? '' }));
}

export interface AdjustInput { kind: unknown; userId: unknown; amount: unknown; reason: unknown; requestId: unknown }
export interface AdjustResult { amount: number; balanceAfter: number; payrollMonth: string; duplicate: boolean; name: string }

export async function saveAdjustment(tx: Db, actor: { userId: number; name: string }, i: AdjustInput): Promise<AdjustResult> {
  const kind = i.kind as AdjustKind;
  if (!['adjustment', 'cash-out', 'fnf'].includes(String(kind))) throw new HttpError(400, 'Pick adjustment, cash-out or Paid in FnF.');
  const userId = typeof i.userId === 'number' && Number.isSafeInteger(i.userId) && i.userId > 0 ? i.userId : null;
  if (userId === null) throw new HttpError(400, 'Pick a person.');
  if (userId === actor.userId) throw new HttpError(403, 'Nobody can change their own balance.');
  const reason = cleanReason(i.reason);
  const requestId = typeof i.requestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(i.requestId) ? i.requestId : null;
  await tx.query(`SELECT pg_advisory_xact_lock(727001)`); // one balance change at a time, in order with decisions
  const u = await tx.query<{ name: string; role: string; status: string; platform_domain: string }>(`SELECT name, role, status, platform_domain FROM users WHERE user_id = $1 FOR UPDATE`, [userId]);
  if (!u[0] || u[0].platform_domain === 'pcg' || !['agent', 'tl', 'quality'].includes(u[0].role)) throw new HttpError(404, 'Person not found.');
  if (kind === 'fnf' ? u[0].status !== 'disabled' : u[0].status !== 'active') throw new HttpError(409, kind === 'fnf' ? 'Paid in FnF is for people whose login has stopped.' : `${u[0].name} has left, so their balance can’t be changed here. Use Paid in FnF.`);
  const p = (await peopleWithBalances(tx)).find(x => x.userId === userId)!;
  let amount: number;
  if (kind === 'fnf') {
    if (p.held > 0) throw new HttpError(409, `${p.name} has ${fmtQ(p.held)} days held for waiting requests. Cancel or decide them first.`);
    if (p.balance <= 0) throw new HttpError(409, p.balance < 0 ? `${p.name}’s balance is ${fmtQ(p.balance)}. A negative balance at exit is left as it is and recovered in FnF. There’s nothing to record here.` : `${p.name} has no balance to pay out.`);
    amount = -p.balance;
  } else {
    const err = validateAmount(kind, i.amount, p.available); if (err) throw new HttpError(400, err);
    amount = kind === 'cash-out' ? -(i.amount as number) : (i.amount as number);
  }
  const today = toIstDate(new Date());
  const pm = payrollMonthOf(today);
  const desc = kind === 'fnf' ? `Paid in FnF by ${actor.name}: remaining balance paid at exit. ${reason}` : `${TYPE[kind]} by ${actor.name}: ${reason}`;
  const ins = await tx.query(
    `INSERT INTO leave_ledger (user_id, entry_type, amount, description, reason, payroll_month, created_by_user_id, credit_key) VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8)
     ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING RETURNING id`,
    [userId, TYPE[kind], amount, desc, reason, `${pm}-01`, actor.userId, requestId ? `entry:${requestId}` : null]);
  if (!ins.length) return { amount, balanceAfter: quarter(p.balance), payrollMonth: pm, duplicate: true, name: p.name };
  const after = quarter(p.balance + amount);
  await audit(actor.userId, AUDIT[kind], userId, { amount, reason, balanceBefore: p.balance, balanceAfter: after, payrollMonth: pm }, tx);
  return { amount, balanceAfter: after, payrollMonth: pm, duplicate: false, name: p.name };
}

/** New balance arrived from a plus adjustment: LOP that can turn into leave does. Run after the entry is saved. */
export const afterAdjustment = (userId: number, amount: number) => (amount > 0 ? convertLop([userId], { by: 'change', userId }) : Promise.resolve(null));
