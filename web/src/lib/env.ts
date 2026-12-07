import { isAddress, type Address, type Chain } from "viem";
import { aevumFork, aevumTestnet, localAnvil } from "@aevum-kit/aevum";
import { campaignDeployment, campaignProfilesDeployment } from "./campaign-deployment";

export type NetworkKey = "aevum" | "fork" | "local";

export interface Network {
  key: NetworkKey;
  /** Short name for the network switcher. */
  label: string;
  chain: Chain;
  /** Your Checkout on this network, if you deployed one. */
  checkout?: Address;
  /** Only scan events from this block onward on the Activity page. */
  deployBlock?: bigint;
  /** The Campaign contract on this network. */
  campaign?: Address;
  /** Block Campaign was deployed in. Event scans never start earlier. */
  campaignDeployBlock?: bigint;
  /** CampaignProfiles for that Campaign: optional metadata. Unset means no profiles are shown. */
  campaignProfiles?: Address;
  /** Explorer links only make sense on the real testnet. */
  hasExplorer: boolean;
}

const address = (v: string | undefined): Address | undefined => (v && isAddress(v.trim()) ? (v.trim() as Address) : undefined);
const block = (v: string | undefined): bigint | undefined => (v && /^\d+$/.test(v.trim()) ? BigInt(v.trim()) : undefined);

// NEXT_PUBLIC_* values must be written out in full so Next.js can inline them into the browser bundle.
const all: Record<NetworkKey, Network> = {
  aevum: {
    key: "aevum",
    label: "Aevum testnet",
    chain: aevumTestnet,
    checkout: address(process.env.NEXT_PUBLIC_CHECKOUT_AEVUM),
    deployBlock: block(process.env.NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM),
    campaign: campaignDeployment.address,
    campaignDeployBlock: campaignDeployment.deployBlock,
    campaignProfiles: campaignProfilesDeployment?.address,
    hasExplorer: true,
  },
  fork: {
    key: "fork",
    label: "Local fork",
    chain: aevumFork,
    checkout: address(process.env.NEXT_PUBLIC_CHECKOUT_FORK),
    deployBlock: block(process.env.NEXT_PUBLIC_DEPLOY_BLOCK_FORK),
    // A fork copies Aevum's state, so the testnet Campaign is already there at the same address.
    campaign: address(process.env.NEXT_PUBLIC_CAMPAIGN_FORK) ?? campaignDeployment.address,
    campaignDeployBlock: address(process.env.NEXT_PUBLIC_CAMPAIGN_FORK) ? undefined : campaignDeployment.deployBlock,
    // Same for CampaignProfiles, but only while the fork uses the testnet Campaign it points at.
    campaignProfiles:
      address(process.env.NEXT_PUBLIC_CAMPAIGN_PROFILES_FORK) ??
      (address(process.env.NEXT_PUBLIC_CAMPAIGN_FORK) ? undefined : campaignProfilesDeployment?.address),
    hasExplorer: false,
  },
  local: {
    key: "local",
    label: "Local anvil",
    chain: localAnvil,
    checkout: address(process.env.NEXT_PUBLIC_CHECKOUT_LOCAL),
    deployBlock: undefined,
    campaign: address(process.env.NEXT_PUBLIC_CAMPAIGN_LOCAL),
    campaignProfiles: address(process.env.NEXT_PUBLIC_CAMPAIGN_PROFILES_LOCAL),
    hasExplorer: false,
  },
};

const requested = (process.env.NEXT_PUBLIC_NETWORKS ?? "aevum")
  .split(",")
  .map((k) => k.trim())
  .filter((k): k is NetworkKey => k in all);

/** The networks the app offers, in the order of NEXT_PUBLIC_NETWORKS. The first one is the default. */
export const networks: [Network, ...Network[]] = (() => {
  const keys = [...new Set(requested)];
  const list = (keys.length ? keys : (["aevum"] as NetworkKey[])).map((k) => all[k]);
  return list as [Network, ...Network[]];
})();

export const defaultNetwork = networks[0];

export function networkByChainId(chainId: number | undefined): Network | undefined {
  return networks.find((n) => n.chain.id === chainId);
}

export function networkByKey(key: string | null | undefined): Network | undefined {
  return networks.find((n) => n.key === key);
}

export const walletConnectProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID || undefined;

/** Where the "Source" links and the clone command on the Docs page point. Override it for a fork or a preview deploy. */
export const repoUrl = (process.env.NEXT_PUBLIC_REPO_URL?.trim() || "https://github.com/BhariGowda/Summitpay-QDay").replace(/\.git$|\/+$/g, "");
