"use client";

import { txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatUnits, type Hash, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { refundLiability, statusLabel, type CampaignInfo, type CampaignStatus } from "@/lib/campaign";
import { short } from "@/lib/order";
import { useCampaignContract } from "./hooks";

const pillClass: Record<CampaignStatus, string> = { active: "info", successful: "good", failed: "bad", withdrawn: "muted" };

export function StatusPill({ status }: { status: CampaignStatus }) {
  return <span className={`status-pill ${pillClass[status]}`}>{statusLabel[status]}</span>;
}

/** A transaction hash, linked to the Aevum explorer when the app is on the real testnet. */
export function TxLink({ hash, hasExplorer }: { hash: Hash; hasExplorer: boolean }) {
  if (!hasExplorer) return <span className="mono" title={hash}>{short(hash, 10, 8)}</span>;
  return (
    <a className="mono" href={txUrl(hash)} target="_blank" rel="noreferrer" title={hash}>
      {short(hash, 10, 8)}
    </a>
  );
}

export interface SessionTx {
  label: string;
  hash: Hash;
  state: "pending" | "confirmed" | "reverted";
  block?: bigint;
}

/** Every transaction sent from this page, newest first, each with its explorer link. */
export function TxList({ txs, hasExplorer }: { txs: SessionTx[]; hasExplorer: boolean }) {
  if (!txs.length) return null;
  return (
    <ul className="tx-list" aria-label="Transactions">
      {txs.map((t) => (
        <li key={t.hash}>
          <span className={`tx-state ${t.state}`}>{t.state === "pending" ? "Pending" : t.state === "confirmed" ? "Confirmed" : "Reverted"}</span>
          <span className="tx-label">
            {t.label}
            {t.block !== undefined ? ` · block ${t.block.toLocaleString("en-US")}` : ""}
          </span>
          <TxLink hash={t.hash} hasExplorer={hasExplorer} />
        </li>
      ))}
    </ul>
  );
}

/**
 * What a failed campaign still owes in refunds: the sum of pledgeOf over its backers. The
 * `pledged` field is a historical total and never goes down when backers refund.
 */
export function useLiability(c: CampaignInfo | null | undefined, enabled: boolean) {
  const { address, chainId, deployBlock } = useCampaignContract();
  const client = usePublicClient({ chainId }) as PublicClient | undefined;
  const [progress, setProgress] = useState(0);
  const q = useQuery({
    queryKey: ["campaign-liability", chainId, address, c?.id.toString()],
    enabled: Boolean(enabled && c && client && address),
    staleTime: 30_000,
    queryFn: () => refundLiability(client!, address!, c!, deployBlock, setProgress),
  });
  return { ...q, progress };
}

export function LiabilityText({ c, decimals, symbol }: { c: CampaignInfo; decimals: number; symbol: string }) {
  const l = useLiability(c, true);
  if (l.error) return <span className="fine">Couldn&apos;t read refunds: {(l.error as Error).message.split("\n")[0]}</span>;
  if (!l.data) return <span className="fine">Reading pledgeOf… {l.progress ? `${l.progress}%` : ""}</span>;
  return (
    <span>
      {formatUnits(l.data.owed, decimals)} {symbol} still owed to {l.data.waiting} of {l.data.backers} backer{l.data.backers === 1 ? "" : "s"}
    </span>
  );
}
