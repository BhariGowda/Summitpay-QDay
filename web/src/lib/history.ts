import { campaignAbi, campaignProfilesAbi } from "@aevum-kit/aevum";
import { formatLog, formatUnits, getAbiItem, getAddress, numberToHex, parseEventLogs, toEventSelector, type Address, type Hash, type RpcLog } from "viem";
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

/** Block ranges tried, largest first. Aevum's public RPC accepts 1,000; anvil and others more. */
const PROBE_RANGES = [50_000n, 10_000n, 5_000n, 1_000n];
/** Most eth_getLogs calls per JSON-RPC batch (Aevum's node refuses batches over 100). */
const MAX_BATCH = 50;
/** Batches in flight at once. */
const CONCURRENCY = 6;

// ------------------------------------------------------------------ JSON-RPC over fetch

type Call = { method: string; params: unknown[] };
type Res = { result?: unknown; error?: { message?: string } };

async function post(url: string, body: unknown): Promise<unknown> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`RPC HTTP ${r.status}`);
  return r.json();
}

/** Sends `calls` as one JSON-RPC batch. If the node refuses batches, sends them one by one. */
async function rpcBatch(url: string, calls: Call[]): Promise<Res[]> {
  if (!calls.length) return [];
  const out = await post(
    url,
    calls.map((c, i) => ({ jsonrpc: "2.0", id: i, ...c })),
  ).catch(() => null);
  if (Array.isArray(out)) {
    const byId = new Map((out as (Res & { id: number })[]).map((x) => [x.id, x]));
    if (calls.every((_, i) => byId.has(i))) return calls.map((_, i) => byId.get(i)!);
  }
  return Promise.all(
    calls.map((c) => (post(url, { jsonrpc: "2.0", id: 0, ...c }) as Promise<Res>).catch((e: Error) => ({ error: { message: e.message } }))),
  );
}

function rpcError(r: Res, what: string): Error {
  return new Error(`${what}: ${r.error?.message ?? "no result"}`);
}

/** The node said the request was too big, rather than failing outright. */
const tooBig = (r: Res) => Boolean(r.error && /range|limit|too (many|large)|exceed|max/i.test(r.error.message ?? ""));

// ------------------------------------------------------------------ range probe, once per RPC

const rangeByRpc = new Map<string, Promise<bigint>>();
const STORAGE_KEY = "summitpay:getLogsRange:";

/** The range probed earlier in this tab, so a reload does not probe again. */
function storedRange(url: string): bigint | undefined {
  try {
    const v = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(STORAGE_KEY + url);
    return v && PROBE_RANGES.some((n) => n.toString() === v) ? BigInt(v) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The head block and the largest getLogs range the RPC accepts, in one round trip. The probe
 * ranges start at `from` (the deploy block), so they need no head and run in the same batch.
 * The range is remembered for the session (and in sessionStorage, so a reload skips the probe).
 */
async function headAndRange(url: string, address: Address, from: bigint): Promise<{ head: bigint; step: bigint }> {
  const stored = storedRange(url);
  if (stored !== undefined && !rangeByRpc.has(url)) rangeByRpc.set(url, Promise.resolve(stored));
  const known = rangeByRpc.get(url);
  const calls: Call[] = [{ method: "eth_blockNumber", params: [] }];
  if (!known) {
    for (const n of PROBE_RANGES) {
      calls.push({ method: "eth_getLogs", params: [{ address, topics: [TOPICS], fromBlock: numberToHex(from), toBlock: numberToHex(from + n - 1n) }] });
    }
  }
  const res = await rpcBatch(url, calls);
  if (res[0].result === undefined) throw rpcError(res[0], "eth_blockNumber");
  const head = BigInt(res[0].result as string);
  if (known) return { head, step: await known };
  const ok = PROBE_RANGES.findIndex((_, i) => res[i + 1].result !== undefined);
  // Nothing passed: start at the smallest and let oversized chunks split on error.
  const step = ok === -1 ? PROBE_RANGES[PROBE_RANGES.length - 1] : PROBE_RANGES[ok];
  rangeByRpc.set(url, Promise.resolve(step));
  try {
    sessionStorage.setItem(STORAGE_KEY + url, step.toString());
  } catch {
    // No storage (private mode, server): the in-memory copy still covers this page's lifetime.
  }
  return { head, step };
}

// ------------------------------------------------------------------ chunked, batched scan

async function scanLogs(
  url: string,
  filter: { address: Address[]; topics: unknown[] },
  from: bigint,
  to: bigint,
  step: bigint,
  onProgress?: (pct: number) => void,
): Promise<RpcLog[]> {
  if (to < from) return [];
  const queue: [bigint, bigint][] = [];
  for (let a = from; a <= to; a += step) queue.push([a, a + step - 1n > to ? to : a + step - 1n]);
  const total = to - from + 1n;
  // Spread the chunks over the workers so the whole scan is one round of batches when it fits.
  const batch = Math.min(MAX_BATCH, Math.max(1, Math.ceil(queue.length / CONCURRENCY)));
  let done = 0n;
  const logs: RpcLog[] = [];

  async function worker() {
    while (queue.length) {
      const ranges = queue.splice(0, batch);
      const res = await rpcBatch(
        url,
        ranges.map(([a, b]) => ({ method: "eth_getLogs", params: [{ ...filter, fromBlock: numberToHex(a), toBlock: numberToHex(b) }] })),
      );
      res.forEach((r, i) => {
        const [a, b] = ranges[i];
        if (Array.isArray(r.result)) {
          logs.push(...(r.result as RpcLog[]));
          done += b - a + 1n;
        } else if (tooBig(r) && b > a) {
          // Fall back to a smaller range for this chunk only.
          const mid = a + (b - a) / 2n;
          queue.push([a, mid], [mid + 1n, b]);
        } else {
          throw rpcError(r, `eth_getLogs ${a}-${b}`);
        }
      });
      onProgress?.(Number((done * 100n) / total));
    }
  }
  // Workers pick up chunks split by earlier batches, so loop until the queue stays empty.
  while (queue.length) await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return logs;
}

// ------------------------------------------------------------------ campaign history

interface CacheEntry {
  items: HistoryItem[];
  scannedTo: bigint;
}
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<HistoryItem[]>>();

export interface HistoryOptions {
  /** JSON-RPC endpoint, the same one the app reads the chain through. */
  rpcUrl: string;
  campaign: Address;
  profiles?: Address;
  id: bigint;
  /** Campaign's deploy block. The scan never starts earlier. */
  deployBlock: bigint;
  decimals: number;
  symbol: string;
  /** Re-read from the last scanned block to the head instead of returning the cached result. */
  refresh?: boolean;
  onProgress?: (pct: number) => void;
}

/**
 * Every on-chain transaction that touched campaign `id`: its creation, each pledge (gasless ones
 * marked, with the relayer), the withdrawal, each refund, and every profile update. Read from
 * events, newest first. In each of these events the campaign id is the first indexed topic, so one
 * eth_getLogs filter (both contracts, five event signatures, that id) covers them all.
 *
 * The scan runs from Campaign's deploy block to the head, in the largest block range the RPC
 * accepts (probed once), as JSON-RPC batches with a few in flight. Results are kept in memory for
 * the session: a revisit returns at once, and `refresh` only scans the blocks since the last scan.
 */
const cacheKey = (o: Pick<HistoryOptions, "rpcUrl" | "campaign" | "profiles" | "id">) =>
  [o.rpcUrl, o.campaign, o.profiles ?? "", o.id].join("|").toLowerCase();

/** The cached history, if this session already scanned it. Lets a revisit render without waiting. */
export function peekHistory(o: Pick<HistoryOptions, "rpcUrl" | "campaign" | "profiles" | "id">): HistoryItem[] | undefined {
  return cache.get(cacheKey(o))?.items;
}

export async function campaignHistory(opts: HistoryOptions): Promise<HistoryItem[]> {
  const key = cacheKey(opts);
  const cached = cache.get(key);
  if (cached && !opts.refresh) return cached.items;
  const running = inFlight.get(key);
  if (running) return running;
  const p = scanCampaign(key, opts, cached).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

async function scanCampaign(key: string, o: HistoryOptions, prev: CacheEntry | undefined): Promise<HistoryItem[]> {
  const { rpcUrl, campaign, profiles, id, deployBlock, decimals, symbol, onProgress } = o;
  const { head, step } = await headAndRange(rpcUrl, campaign, deployBlock);
  const from = prev && prev.scannedTo + 1n > deployBlock ? prev.scannedTo + 1n : deployBlock;
  const raw = await scanLogs(
    rpcUrl,
    { address: profiles ? [campaign, profiles] : [campaign], topics: [TOPICS, numberToHex(id, { size: 32 })] },
    from,
    head,
    step,
    onProgress,
  );
  const fresh = await toItems(rpcUrl, raw, { campaign, profiles, id, decimals, symbol });
  const seen = new Set((prev?.items ?? []).map((t) => `${t.hash}-${t.logIndex}`));
  const items = [...(prev?.items ?? []), ...fresh.filter((t) => !seen.has(`${t.hash}-${t.logIndex}`))].sort((x, y) =>
    x.block === y.block ? y.logIndex - x.logIndex : x.block > y.block ? -1 : 1,
  );
  cache.set(key, { items, scannedTo: head });
  onProgress?.(100);
  return items;
}

async function toItems(
  rpcUrl: string,
  raw: RpcLog[],
  o: { campaign: Address; profiles?: Address; id: bigint; decimals: number; symbol: string },
): Promise<HistoryItem[]> {
  const camp = getAddress(o.campaign);
  const prof = o.profiles ? getAddress(o.profiles) : undefined;
  const logs = parseEventLogs({ abi, logs: raw.map((l) => formatLog(l)) });
  const amt = (v: bigint) => `${formatUnits(v, o.decimals)} ${o.symbol}`;

  // Who sent each pledge transaction, in one batch: a pledge sent by someone other than the
  // backer went through pledgeWithAuthorization.
  const pledgeTxs = [...new Set(logs.filter((l) => l.eventName === "Pledged" && l.transactionHash).map((l) => l.transactionHash!))];
  const txRes = await rpcBatch(
    rpcUrl,
    pledgeTxs.map((h) => ({ method: "eth_getTransactionByHash", params: [h] })),
  );
  const senderOf = new Map<string, Address>();
  txRes.forEach((r, i) => {
    const from = (r.result as { from?: string } | null)?.from;
    if (!from) throw rpcError(r, `eth_getTransactionByHash ${pledgeTxs[i]}`);
    senderOf.set(pledgeTxs[i], getAddress(from));
  });

  const items: HistoryItem[] = [];
  for (const log of logs) {
    if (log.blockNumber === null || log.transactionHash === null || log.logIndex === null) continue;
    const at = getAddress(log.address);
    const base = { hash: log.transactionHash, block: log.blockNumber, logIndex: log.logIndex };
    // Only trust each event from the contract that defines it, and only for this id.
    if (log.eventName === "ProfileSet") {
      if (at !== prof || log.args.id !== o.id) continue;
      items.push({ ...base, kind: "profile", label: `Profile set by the beneficiary ${short(log.args.beneficiary)}` });
      continue;
    }
    if (at !== camp) continue;
    switch (log.eventName) {
      case "CampaignCreated":
        if (log.args.id !== o.id) continue;
        items.push({ ...base, kind: "created", label: `Campaign created by ${short(log.args.creator)}: goal ${amt(log.args.goal)}` });
        break;
      case "Pledged": {
        if (log.args.id !== o.id) continue;
        const backer = getAddress(log.args.backer);
        const sender = senderOf.get(log.transactionHash)!;
        const relayed = sender !== backer;
        items.push({
          ...base,
          kind: relayed ? "gasless" : "pledged",
          label: relayed
            ? `Gasless pledge of ${amt(log.args.amount)} from ${short(backer)}, relayed by ${short(sender)}`
            : `Pledge of ${amt(log.args.amount)} from ${short(backer)}`,
        });
        break;
      }
      case "Withdrawn":
        if (log.args.id !== o.id) continue;
        items.push({ ...base, kind: "withdrawn", label: `Beneficiary withdrew ${amt(log.args.amount)}` });
        break;
      case "Refunded":
        if (log.args.id !== o.id) continue;
        items.push({ ...base, kind: "refunded", label: `Refund of ${amt(log.args.amount)} to ${short(log.args.backer)}` });
        break;
    }
  }
  return items;
}
