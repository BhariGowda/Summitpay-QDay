import { campaignAbi, getLogsChunked } from "@aevum-kit/aevum";
import { getAbiItem, isAddress, keccak256, parseUnits, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

/** What `Campaign.getCampaign(id)` returns, plus the id. */
export interface CampaignInfo {
  id: bigint;
  beneficiary: Address;
  deadline: bigint;
  withdrawn: boolean;
  goal: bigint;
  /** Total ever pledged. Refunds do NOT reduce it: read pledgeOf for what is still owed. */
  pledged: bigint;
}

export type CampaignStatus = "active" | "successful" | "failed" | "withdrawn";

/**
 * Same rules as the contract: pledges while `now < deadline`; from the deadline on, the campaign
 * succeeded if and only if `pledged >= goal`. `now` should be chain time (latest block timestamp).
 */
export function statusOf(c: CampaignInfo, now: bigint): CampaignStatus {
  if (c.withdrawn) return "withdrawn";
  if (now < c.deadline) return "active";
  return c.pledged >= c.goal ? "successful" : "failed";
}

export const statusLabel: Record<CampaignStatus, string> = {
  active: "Active",
  successful: "Successful",
  failed: "Failed",
  withdrawn: "Withdrawn",
};

/** "2d 3h", "4m 05s", or "ended". */
export function countdown(deadline: bigint, now: bigint): string {
  if (now >= deadline) return "ended";
  let s = Number(deadline - now);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function deadlineText(deadline: bigint): string {
  const d = new Date(Number(deadline) * 1000);
  return `${d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} (${d.toISOString().slice(0, 16).replace("T", " ")} UTC)`;
}

/** A positive token amount with at most `decimals` places, or an error in words. */
export function parseAmount(input: string, decimals: number): { value?: bigint; error?: string } {
  const v = input.trim();
  if (!v) return { error: "Enter an amount." };
  if (!/^\d+(\.\d+)?$/.test(v)) return { error: "Use digits and an optional decimal point, like 1.5." };
  if ((v.split(".")[1] ?? "").length > decimals) return { error: `tUSD8 has ${decimals} decimals. Use at most ${decimals} digits after the point.` };
  const value = parseUnits(v, decimals);
  if (value === 0n) return { error: "Must be more than zero." };
  return { value };
}

export interface CreateInput {
  goal: string;
  /** Unix seconds. */
  deadline: bigint | null;
  beneficiary: string;
}

export interface CreateCheck {
  goal?: string;
  deadline?: string;
  beneficiary?: string;
  parsed?: { goal: bigint; deadline: bigint; beneficiary: Address };
}

/** A deadline closer than this could be in the past by the time the transaction lands. */
export const MIN_LEAD_SECONDS = 60n;

/**
 * The checks `createCampaign` makes, run before the wallet opens:
 *  goal == 0 -> ZeroGoal; beneficiary == 0 -> ZeroAddress;
 *  deadline <= now or deadline > now + MAX_DURATION -> InvalidDeadline.
 * The app also asks for a deadline at least a minute out, so it is still in the future when mined.
 */
export function checkCreate(input: CreateInput, now: bigint, maxDuration: bigint, decimals: number): CreateCheck {
  const out: CreateCheck = {};
  const goal = parseAmount(input.goal, decimals);
  if (goal.error) out.goal = goal.error === "Must be more than zero." ? "The goal must be more than zero (the contract rejects it with ZeroGoal)." : goal.error;

  const b = input.beneficiary.trim();
  if (!isAddress(b)) out.beneficiary = "Enter a full 0x address (40 hex characters).";
  else if (b.toLowerCase() === zeroAddress) out.beneficiary = "The zero address can't receive funds (the contract rejects it with ZeroAddress).";

  const d = input.deadline;
  if (d === null) out.deadline = "Pick a deadline.";
  else if (d <= now) out.deadline = "The deadline must be in the future (InvalidDeadline).";
  else if (d < now + MIN_LEAD_SECONDS) out.deadline = "Give it at least a minute, so it is still in the future when the transaction lands.";
  else if (d > now + maxDuration) out.deadline = `The deadline can be at most ${Number(maxDuration) / 86400} days away (InvalidDeadline).`;

  if (!out.goal && !out.beneficiary && !out.deadline && goal.value !== undefined && d !== null) {
    out.parsed = { goal: goal.value, deadline: d, beneficiary: b as Address };
  }
  return out;
}

/** A fresh random salt for one gasless pledge. The contract turns it into the EIP-3009 nonce. */
export function newSalt(): Hex {
  return keccak256(toHex(crypto.getRandomValues(new Uint8Array(32))));
}

// ------------------------------------------------------------- refund liability of a failed campaign

/** Smallest block in [lo, hi] for which `test` is true, assuming it is monotone. hi + 1 if none. */
export async function firstBlock(lo: bigint, hi: bigint, test: (b: bigint) => Promise<boolean>): Promise<bigint> {
  let a = lo;
  let z = hi + 1n;
  while (a < z) {
    const mid = (a + z) / 2n;
    if (await test(mid)) z = mid;
    else a = mid + 1n;
  }
  return a;
}

export interface Liability {
  /** Sum of pledgeOf(id, backer) over every backer: what refunds still owe. */
  owed: bigint;
  backers: number;
  /** Backers who still have something to refund. */
  waiting: number;
  fromBlock: bigint;
  toBlock: bigint;
}

/**
 * What a campaign still owes its backers, from `pledgeOf`, not from `pledged` (which refunds never
 * reduce). Backers come from Pledged events. To keep the event scan short on Aevum (1,000 blocks per
 * eth_getLogs), it only covers the campaign's pledge window: from the first block where
 * campaignCount >= id (archive eth_call) to the first block at or after the deadline.
 */
export async function refundLiability(
  client: PublicClient,
  campaign: Address,
  c: CampaignInfo,
  deployBlock: bigint,
  onProgress?: (pct: number) => void,
): Promise<Liability> {
  const head = await client.getBlockNumber();
  let from = deployBlock;
  try {
    from = await firstBlock(deployBlock, head, async (b) => {
      const count = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount", blockNumber: b });
      return count >= c.id;
    });
  } catch {
    // No archive state on this RPC: scan from the deploy block instead. Slower, same answer.
  }
  const to = await firstBlock(from, head, async (b) => (await client.getBlock({ blockNumber: b })).timestamp >= c.deadline);
  const logs = await getLogsChunked(client, {
    address: campaign,
    event: getAbiItem({ abi: campaignAbi, name: "Pledged" }),
    args: { id: c.id },
    fromBlock: from,
    toBlock: to > head ? head : to,
    onProgress: (done, total) => onProgress?.(total ? Number((done * 100n) / total) : 100),
  });
  const backers = [...new Set(logs.map((l) => l.args.backer).filter((b): b is Address => Boolean(b)))];
  const owedEach = await Promise.all(
    backers.map((b) => client.readContract({ address: campaign, abi: campaignAbi, functionName: "pledgeOf", args: [c.id, b] })),
  );
  return {
    owed: owedEach.reduce((s, v) => s + v, 0n),
    backers: backers.length,
    waiting: owedEach.filter((v) => v > 0n).length,
    fromBlock: from,
    toBlock: to,
  };
}
