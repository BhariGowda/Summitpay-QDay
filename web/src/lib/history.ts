import { campaignAbi, campaignProfilesAbi, MAX_LOG_RANGE } from "@aevum-kit/aevum";
import { formatLog, formatUnits, getAbiItem, getAddress, numberToHex, parseEventLogs, toEventSelector, type Address, type Hash, type PublicClient, type RpcLog } from "viem";
import { firstBlock } from "./campaign";
import { short } from "./order";

export type HistoryKind = "created" | "pledged" | "gasless" | "withdrawn" | "refunded" | "profile";

export interface HistoryItem {
  kind: HistoryKind;
  label: string;
  hash: Hash;
  block: bigint;
  logIndex: number;
}

const abi = [...campaignAbi, ...campaignProfilesAbi];
const EVENTS = ["CampaignCreated", "Pledged", "Withdrawn", "Refunded", "ProfileSet"] as const;
const TOPICS = EVENTS.map((name) => toEventSelector(getAbiItem({ abi, name })));

/**
 * Every on-chain transaction that touched campaign `id`: its creation, each pledge (gasless ones
 * marked, with the relayer), the withdrawal, each refund, and every profile update. Read from
 * events, newest first. In each of these events the campaign id is the first indexed topic, so one
 * eth_getLogs filter per block range covers both contracts.
 *
 * The scan starts at the block the campaign was created in (found by bisecting campaignCount on an
 * archive RPC; without one it starts at the deploy block) and runs to the head in 1,000-block
 * requests, Aevum's limit, a few at a time.
 */
export async function campaignHistory(
  client: PublicClient,
  opts: {
    campaign: Address;
    profiles?: Address;
    id: bigint;
    deployBlock: bigint;
    decimals: number;
    symbol: string;
    onProgress?: (pct: number) => void;
  },
): Promise<HistoryItem[]> {
  const { campaign, profiles, id, deployBlock, decimals, symbol, onProgress } = opts;
  const head = await client.getBlockNumber();
  let from = deployBlock;
  try {
    from = await firstBlock(deployBlock, head, async (b) => {
      const count = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount", blockNumber: b });
      return count >= id;
    });
  } catch {
    // No archive state on this RPC: scan from the deploy block instead. Slower, same answer.
  }

  const ranges: [bigint, bigint][] = [];
  for (let a = from; a <= head; a += MAX_LOG_RANGE) ranges.push([a, a + MAX_LOG_RANGE - 1n > head ? head : a + MAX_LOG_RANGE - 1n]);
  const addresses = profiles ? [campaign, profiles] : [campaign];
  const topics = [TOPICS, numberToHex(id, { size: 32 })];
  const raw: RpcLog[] = [];
  let done = 0;
  const CONCURRENCY = 3;
  for (let i = 0; i < ranges.length; i += CONCURRENCY) {
    const batch = await Promise.all(
      ranges.slice(i, i + CONCURRENCY).map(([a, b]) =>
        client.request({
          method: "eth_getLogs",
          params: [{ address: addresses, topics, fromBlock: numberToHex(a), toBlock: numberToHex(b) }],
        }) as Promise<RpcLog[]>,
      ),
    );
    batch.forEach((logs) => raw.push(...logs));
    done += batch.length;
    onProgress?.(Math.round((done * 100) / Math.max(ranges.length, 1)));
  }

  const camp = getAddress(campaign);
  const prof = profiles ? getAddress(profiles) : undefined;
  const logs = parseEventLogs({ abi, logs: raw.map((l) => formatLog(l)) });
  const amt = (v: bigint) => `${formatUnits(v, decimals)} ${symbol}`;
  const items: HistoryItem[] = [];
  for (const log of logs) {
    const at = getAddress(log.address);
    if (log.blockNumber === null || log.transactionHash === null || log.logIndex === null) continue;
    const base = { hash: log.transactionHash, block: log.blockNumber, logIndex: log.logIndex };
    // Only trust each event from the contract that defines it.
    if (log.eventName === "ProfileSet") {
      if (at !== prof || log.args.id !== id) continue;
      items.push({ ...base, kind: "profile", label: `Profile set by the beneficiary ${short(log.args.beneficiary)}` });
      continue;
    }
    if (at !== camp) continue;
    switch (log.eventName) {
      case "CampaignCreated":
        if (log.args.id !== id) continue;
        items.push({ ...base, kind: "created", label: `Campaign created by ${short(log.args.creator)}: goal ${amt(log.args.goal)}` });
        break;
      case "Pledged": {
        if (log.args.id !== id) continue;
        // A pledge sent by someone other than the backer went through pledgeWithAuthorization.
        const tx = await client.getTransaction({ hash: log.transactionHash });
        const backer = getAddress(log.args.backer);
        const relayed = getAddress(tx.from) !== backer;
        items.push({
          ...base,
          kind: relayed ? "gasless" : "pledged",
          label: relayed
            ? `Gasless pledge of ${amt(log.args.amount)} from ${short(backer)}, relayed by ${short(getAddress(tx.from))}`
            : `Pledge of ${amt(log.args.amount)} from ${short(backer)}`,
        });
        break;
      }
      case "Withdrawn":
        if (log.args.id !== id) continue;
        items.push({ ...base, kind: "withdrawn", label: `Beneficiary withdrew ${amt(log.args.amount)}` });
        break;
      case "Refunded":
        if (log.args.id !== id) continue;
        items.push({ ...base, kind: "refunded", label: `Refund of ${amt(log.args.amount)} to ${short(log.args.backer)}` });
        break;
    }
  }
  return items.sort((x, y) => (x.block === y.block ? y.logIndex - x.logIndex : x.block > y.block ? -1 : 1));
}
