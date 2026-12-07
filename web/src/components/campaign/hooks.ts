"use client";

import { campaignAbi, campaignProfilesAbi, erc20Abi } from "@aevum-kit/aevum";
import { useSyncExternalStore } from "react";
import type { Address } from "viem";
import { useBlock, useReadContract, useReadContracts } from "wagmi";
import type { CampaignInfo } from "@/lib/campaign";
import { toProfile, type CampaignProfile } from "@/lib/profile";
import { useNetwork } from "@/lib/network";

// ---- a one-second clock shared by every countdown on the page ----
let clock = typeof window === "undefined" ? 0 : Math.floor(Date.now() / 1000);
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    timer = setInterval(() => {
      clock = Math.floor(Date.now() / 1000);
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * Chain time in seconds, ticking every second. The contract compares deadlines with
 * block.timestamp, so this follows the latest block's timestamp (re-read every 15 s) and the
 * browser clock in between. Null while rendering on the server.
 */
export function useChainNow(): bigint | null {
  const { net } = useNetwork();
  const local = useSyncExternalStore(subscribe, () => clock, () => 0);
  const block = useBlock({ chainId: net.chain.id, query: { refetchInterval: 15_000 } });
  if (!local) return null;
  if (!block.data || !block.dataUpdatedAt) return BigInt(local);
  const skew = Number(block.data.timestamp) - Math.floor(block.dataUpdatedAt / 1000);
  return BigInt(local + skew);
}

/** The Campaign contract on the app's network, its token and its limits. */
export function useCampaignContract() {
  const { net } = useNetwork();
  const address = net.campaign;
  const chainId = net.chain.id;
  const base = useReadContracts({
    contracts: address
      ? [
          { address, abi: campaignAbi, functionName: "token", chainId },
          { address, abi: campaignAbi, functionName: "MAX_DURATION", chainId },
        ]
      : [],
    query: { enabled: Boolean(address), staleTime: Infinity },
  });
  const token = base.data?.[0]?.result as Address | undefined;
  const maxDuration = (base.data?.[1]?.result as bigint | undefined) ?? 365n * 86400n;
  const meta = useReadContracts({
    contracts: token
      ? [
          { address: token, abi: erc20Abi, functionName: "decimals", chainId },
          { address: token, abi: erc20Abi, functionName: "symbol", chainId },
        ]
      : [],
    query: { enabled: Boolean(token), staleTime: Infinity },
  });
  return {
    address,
    chainId,
    deployBlock: net.campaignDeployBlock ?? 0n,
    hasExplorer: net.hasExplorer,
    token,
    decimals: (meta.data?.[0]?.result as number | undefined) ?? 6,
    symbol: (meta.data?.[1]?.result as string | undefined) ?? "tUSD8",
    maxDuration,
    isLoading: base.isLoading || meta.isLoading,
    error: base.error ?? meta.error,
  };
}

/** Every campaign (ids 1..campaignCount), newest first. */
export function useCampaigns() {
  const { address, chainId } = useCampaignContract();
  const count = useReadContract({ address, abi: campaignAbi, functionName: "campaignCount", chainId, query: { enabled: Boolean(address) } });
  const n = count.data ?? 0n;
  const ids = Array.from({ length: Number(n) }, (_, i) => n - BigInt(i));
  const list = useReadContracts({
    contracts: ids.map((id) => ({ address, abi: campaignAbi, functionName: "getCampaign", args: [id], chainId }) as const),
    query: { enabled: Boolean(address) && ids.length > 0 },
  });
  const campaigns: CampaignInfo[] = [];
  list.data?.forEach((r, i) => {
    if (r.status === "success" && r.result) campaigns.push({ id: ids[i], ...(r.result as Omit<CampaignInfo, "id">) });
  });
  return {
    campaigns,
    count: count.data,
    isLoading: count.isLoading || list.isLoading,
    error: count.error ?? list.error,
    refetch: async () => {
      await count.refetch();
      await list.refetch();
    },
  };
}

/** One campaign, or null if the id was never created. */
export function useCampaign(id: bigint | undefined) {
  const { address, chainId } = useCampaignContract();
  const q = useReadContract({
    address,
    abi: campaignAbi,
    functionName: "getCampaign",
    args: id !== undefined ? [id] : undefined,
    chainId,
    query: { enabled: Boolean(address) && id !== undefined },
  });
  const info: CampaignInfo | null | undefined =
    q.data === undefined || id === undefined ? undefined : q.data.beneficiary === "0x0000000000000000000000000000000000000000" ? null : { id, ...q.data };
  return { info, isLoading: q.isLoading, error: q.error, refetch: q.refetch };
}

/**
 * Profiles (CampaignProfiles.sol) for these campaign ids, keyed by id. A missing entry means
 * "no profile", "not loaded yet" or "couldn't read it": profiles are optional metadata, so a
 * failed read never blocks the campaign itself from showing.
 */
export function useProfiles(ids: bigint[]) {
  const { net } = useNetwork();
  const address = net.campaignProfiles;
  const chainId = net.chain.id;
  const q = useReadContracts({
    contracts: ids.map((id) => ({ address, abi: campaignProfilesAbi, functionName: "getProfile", args: [id], chainId }) as const),
    query: { enabled: Boolean(address) && ids.length > 0 },
  });
  const byId = new Map<string, CampaignProfile>();
  q.data?.forEach((r, i) => {
    const p = r.status === "success" ? toProfile(r.result as CampaignProfile) : null;
    if (p) byId.set(ids[i].toString(), p);
  });
  return { byId, enabled: Boolean(address), isLoading: q.isLoading, error: q.error, refetch: q.refetch };
}

/** One campaign's profile: a profile, null (none set), or undefined (loading, unavailable or unreadable). */
export function useProfile(id: bigint | undefined) {
  const { net } = useNetwork();
  const address = net.campaignProfiles;
  const q = useReadContract({
    address,
    abi: campaignProfilesAbi,
    functionName: "getProfile",
    args: id !== undefined ? [id] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(address) && id !== undefined },
  });
  const profile: CampaignProfile | null | undefined = q.data === undefined ? undefined : toProfile(q.data as CampaignProfile);
  return { profile, address, enabled: Boolean(address), isLoading: q.isLoading, error: q.error, refetch: q.refetch };
}
