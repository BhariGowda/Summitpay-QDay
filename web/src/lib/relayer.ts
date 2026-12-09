import { NextResponse } from "next/server";
import { createPublicClient, http, isHex, type Address, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumFork, isAnvilAccount, localAnvil } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId, type Network } from "./env";

/**
 * Server-only pieces shared by the relay routes (api/relay for Checkout, api/relay/pledge for
 * Campaign). Import this from route handlers only, never from a client component.
 *
 * The limits below live in this process's memory. That's fine for `next start` on one server.
 * On serverless (Vercel, Netlify…) every instance has its own copy and loses it on a cold start:
 * move them to a shared store (Redis, Upstash, your database) before you rely on them.
 */

export const MAX_WINDOW_SECONDS = 3600n;
const DAILY_TX_LIMIT = Number(process.env.RELAYER_DAILY_TX_LIMIT ?? 500);
const IN_FLIGHT_MS = 120_000;
const LOCAL_CHAINS = new Set<number>([localAnvil.id, aevumFork.id]);
export const isDev = process.env.NODE_ENV !== "production";

// One account for the whole process, so viem's nonce manager can hand out nonces to
// concurrent requests (from either route) without two transactions colliding.
let cachedAccount: PrivateKeyAccount | null | undefined;
function relayer(): PrivateKeyAccount | undefined {
  if (cachedAccount !== undefined) return cachedAccount ?? undefined;
  const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  cachedAccount = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  return cachedAccount ?? undefined;
}

/** The relayer account for `net`, if one is set. anvil's default keys are public: on a real network, bots would empty that relayer in seconds. */
export function relayerFor(net: Network): PrivateKeyAccount | undefined {
  const account = relayer();
  if (!account) return undefined;
  if (isAnvilAccount(account.address) && !LOCAL_CHAINS.has(net.chain.id)) return undefined;
  return account;
}

/**
 * Gas one relayed transaction gets budgeted, with headroom. The relayed pledges in docs/DEMO.md used
 * 119,628 to 153,828 gas on Aevum.
 */
const RELAY_GAS = 200_000n;
/** Gasless mode is reported off once the relayer can no longer pay for this many transactions. */
const MIN_FUNDED_TXS = 3n;

export interface RelayerFunding {
  /** Relayer balance in wei, or null if the RPC couldn't be read. */
  balance: bigint | null;
  /** False once the balance can't cover MIN_FUNDED_TXS relays at the current gas price, or when it couldn't be read. */
  funded: boolean;
  /** Why funded is false: "low-balance", or "unknown" when the RPC read failed. Null when funded. */
  reason: "low-balance" | "unknown" | null;
}

/**
 * Whether the relayer can still pay for gas on `net`. The status routes use this so the app falls back
 * to Standard mode before a send fails. If the RPC can't be read, this fails closed (funded: false,
 * reason "unknown"), so the app offers Standard mode until the status can be read again. The send
 * path still catches "insufficient funds" on its own and answers 503.
 */
export async function relayerFunding(net: Network, address: Address): Promise<RelayerFunding> {
  try {
    const client = createPublicClient({ chain: net.chain, transport: http() });
    const [balance, gasPrice] = await Promise.all([client.getBalance({ address }), client.getGasPrice()]);
    const funded = balance >= gasPrice * RELAY_GAS * MIN_FUNDED_TXS;
    return { balance, funded, reason: funded ? null : "low-balance" };
  } catch {
    return { balance: null, funded: false, reason: "unknown" };
  }
}

/** The reason a status route reports when gasless is off because of the relayer's funding. */
export function fundingReason(f: RelayerFunding): "low-balance" | "status-unknown" | null {
  if (f.funded) return null;
  return f.reason === "unknown" ? "status-unknown" : "low-balance";
}

// ---- in-memory limits (see the note at the top) ----
const hits = new Map<string, number[]>();
/** Records a hit in `bucket` and says whether it went over `max` per minute. */
export function limited(bucket: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(bucket) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(bucket, recent);
  if (hits.size > 10_000) {
    for (const [k, times] of hits) if (times.every((t) => now - t >= 60_000)) hits.delete(k);
  }
  return recent.length > max;
}

let day = "";
let sentToday = 0;
export function overDailyLimit(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
  }
  return sentToday >= DAILY_TX_LIMIT;
}
export function recordSent() {
  sentToday++;
}

const inFlight = new Map<string, number>();
/** False if `key` is already being submitted. Call releaseInFlight(key) when the attempt fails. */
export function claimInFlight(key: string): boolean {
  const now = Date.now();
  for (const [k, t] of inFlight) if (now - t > IN_FLIGHT_MS) inFlight.delete(k);
  if (inFlight.has(key)) return false;
  inFlight.set(key, now);
  return true;
}
export function releaseInFlight(key: string) {
  inFlight.delete(key);
}

/**
 * The caller's IP. Clients can write any X-Forwarded-For they like, so never trust its first entry.
 * Set TRUSTED_IP_HEADER to the header your host sets itself (Vercel: x-vercel-forwarded-for,
 * Cloudflare: cf-connecting-ip). Otherwise this takes the entry your own proxy appended last.
 */
export function clientIp(req: Request): string {
  const trusted = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").at(-1)?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export const isUint = (v: unknown): v is string => typeof v === "string" && /^\d{1,78}$/.test(v);
/** A JSON request body the relay routes accept: a non-null object that is not an array. */
export const isJsonObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A chain id field: a positive safe integer, or a decimal string. */
export const isChainId = (v: unknown): v is number | string =>
  (typeof v === "number" && Number.isSafeInteger(v) && v > 0) || isUint(v);
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The configured network a request is for. No chainId means the default network. */
export function networkFor(chainId: unknown): Network | undefined {
  if (chainId === undefined || chainId === null || chainId === "") return defaultNetwork;
  return networkByChainId(Number(chainId));
}
