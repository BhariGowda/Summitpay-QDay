"use client";

import { campaignAbi } from "@aevum-kit/aevum";
import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useConfig } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import type { CampaignInfo, CampaignStatus } from "@/lib/campaign";
import { explain } from "@/lib/errors";
import { useCampaignContract } from "./hooks";
import { TxList, type SessionTx } from "./ui";

/**
 * Withdraw (beneficiary of a successful campaign) or refund (backer of a failed one). Each button
 * only appears when the contract would accept the call from the connected wallet.
 */
export function SettlePanel({
  c,
  status,
  myPledge,
  onSettled,
}: {
  c: CampaignInfo;
  status: CampaignStatus;
  myPledge: bigint | undefined;
  onSettled: () => void;
}) {
  const config = useConfig();
  const contract = useCampaignContract();
  const { address: account, isConnected, chainId: walletChain } = useAccount();
  const onChain = isConnected && walletChain === contract.chainId;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txs, setTxs] = useState<SessionTx[]>([]);
  const fmt = (v: bigint) => `${formatUnits(v, contract.decimals)} ${contract.symbol}`;

  const isBeneficiary = Boolean(account && account.toLowerCase() === c.beneficiary.toLowerCase());
  const canWithdraw = onChain && status === "successful" && isBeneficiary;
  const canRefund = onChain && status === "failed" && (myPledge ?? 0n) > 0n;

  async function send(fn: "withdraw" | "refund", label: string) {
    if (!account || !contract.address) return;
    setBusy(true);
    setError(null);
    try {
      const { request } = await simulateContract(config, {
        account,
        address: contract.address,
        abi: campaignAbi,
        functionName: fn,
        args: [c.id],
        chainId: contract.chainId,
      });
      const hash = await writeContract(config, request);
      setTxs((t) => [{ label, hash, state: "pending" }, ...t]);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: contract.chainId });
      const ok = receipt.status === "success";
      setTxs((t) => t.map((x) => (x.hash === hash ? { ...x, state: ok ? "confirmed" : "reverted", block: receipt.blockNumber } : x)));
      if (!ok) throw new Error("The transaction reverted on chain.");
      onSettled();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  const note = (() => {
    if (status === "withdrawn") return `The beneficiary withdrew ${fmt(c.pledged)}. This campaign is closed.`;
    if (status === "successful") {
      if (!isConnected) return "Goal met. Connect the beneficiary's wallet to withdraw.";
      if (!isBeneficiary) return "Goal met. Only the beneficiary can withdraw, and there are no refunds.";
      return null;
    }
    if (!isConnected) return "Goal missed. Connect a backer's wallet to take a refund.";
    if (myPledge === undefined) return "Reading your pledge…";
    if (myPledge === 0n) return "Goal missed. This wallet has nothing to refund here: it never pledged, or already took its refund.";
    return null;
  })();

  return (
    <section className="card stack" aria-label="Settle">
      <h2>{status === "failed" ? "Refund" : "Withdraw"}</h2>
      {note && <p style={{ color: "var(--text-muted)" }}>{note}</p>}
      {canWithdraw && (
        <button type="button" className="btn big block" disabled={busy} onClick={() => send("withdraw", `Withdraw ${fmt(c.pledged)} from campaign #${c.id}`)}>
          {busy ? "Check your wallet…" : `Withdraw ${fmt(c.pledged)}`}
        </button>
      )}
      {canRefund && myPledge !== undefined && (
        <button type="button" className="btn big block" disabled={busy} onClick={() => send("refund", `Refund ${fmt(myPledge)} from campaign #${c.id}`)}>
          {busy ? "Check your wallet…" : `Refund my ${fmt(myPledge)}`}
        </button>
      )}
      {isConnected && !onChain && (status === "successful" || status === "failed") && <p className="fine">Switch your wallet to this network to settle.</p>}
      {error && (
        <div className="notice bad" role="alert">
          <strong>Didn&apos;t go through</strong>
          <span>{error}</span>
        </div>
      )}
      <TxList txs={txs} hasExplorer={contract.hasExplorer} />
    </section>
  );
}
