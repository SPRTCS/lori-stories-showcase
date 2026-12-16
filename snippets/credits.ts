/**
 * Story credits (Lori Stories 2.0, Convex)
 *
 * What: every story costs credits, and every failure gives them back. Charging, refunding
 * and the ledger entry happen inside one Convex mutation, which is a database transaction.
 *
 * Why it is interesting: the balance is never half updated. If one kind of credit is
 * missing, nothing is charged, and the job is created in the same transaction that takes
 * the credits, so there is no paid story without a job and no job without payment.
 *
 * Excerpt. Imports point to files that are not part of this repo; user-facing labels are
 * German in the app.
 */

import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { PLANS, UNLIMITED, type CreditKind, type Credits } from "../catalog";
import { freeCycleKey } from "./util";

export const CREDIT_KINDS: CreditKind[] = ["textStories", "audioMinutes", "dbDownloads"];

export const ZERO: Credits = { textStories: 0, audioMinutes: 0, dbDownloads: 0 };

export function isZero(c: Credits): boolean {
  return CREDIT_KINDS.every((k) => c[k] === 0);
}

export async function writeLedger(
  ctx: MutationCtx,
  userId: Id<"users">,
  label: string,
  delta: Partial<Credits>,
): Promise<void> {
  const row = { ...ZERO, ...delta };
  if (isZero(row)) return;
  await ctx.db.insert("creditLedger", { userId, label, ...row });
}

export function missingCredits(user: Doc<"users">, cost: Credits): CreditKind[] {
  return CREDIT_KINDS.filter(
    (k) => cost[k] > 0 && user.subscriptionCredits[k] + user.permanentCredits[k] < cost[k],
  );
}

/**
 * Charges `cost` (subscription first, then permanent). Throws INSUFFICIENT_CREDITS
 * without charging anything if any kind is short. Call ensureCycle before.
 */
export async function charge(
  ctx: MutationCtx,
  user: Doc<"users">,
  cost: Credits,
  label: string,
): Promise<Doc<"users">> {
  const missing = missingCredits(user, cost);
  if (missing.length > 0) {
    throw new ConvexError({ code: "INSUFFICIENT_CREDITS", missing });
  }
  if (isZero(cost)) return user;
  const sub = { ...user.subscriptionCredits };
  const perm = { ...user.permanentCredits };
  for (const k of CREDIT_KINDS) {
    const fromSub = Math.min(sub[k], cost[k]);
    sub[k] -= fromSub;
    perm[k] -= cost[k] - fromSub;
  }
  await ctx.db.patch("users", user._id, { subscriptionCredits: sub, permanentCredits: perm });
  const delta: Partial<Credits> = {};
  for (const k of CREDIT_KINDS) delta[k] = -cost[k];
  await writeLedger(ctx, user._id, label, delta);
  return { ...user, subscriptionCredits: sub, permanentCredits: perm };
}

/**
 * Gives credits back. Refunds land in permanentCredits (they never expire), except for
 * kinds the current plan treats as unlimited, which go back to the subscription bucket.
 */
export async function refund(
  ctx: MutationCtx,
  userId: Id<"users">,
  amounts: Partial<Credits>,
  label: string,
): Promise<void> {
  const user = await ctx.db.get("users", userId);
  if (!user) return;
  const amt = { ...ZERO, ...amounts };
  if (isZero(amt)) return;
  const sub = { ...user.subscriptionCredits };
  const perm = { ...user.permanentCredits };
  const monthly = PLANS[user.plan].monthly;
  for (const k of CREDIT_KINDS) {
    if (amt[k] <= 0) continue;
    if (monthly[k] >= UNLIMITED) sub[k] = Math.min(UNLIMITED, sub[k] + amt[k]);
    else perm[k] += amt[k];
  }
  await ctx.db.patch("users", userId, { subscriptionCredits: sub, permanentCredits: perm });
  await writeLedger(ctx, userId, label, amt);
}
