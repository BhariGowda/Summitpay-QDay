"use client";

import { authorizationWindow, campaignAbi, checkoutTypedData, erc20Abi } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { formatUnits, type Hash } from "viem";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { readContract, signTypedData, simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { CheckIcon } from "@/components/Icons";
import { newSalt, parseAmount, type CampaignInfo } from "@/lib/campaign";
import { explain } from "@/lib/errors";
import { useCampaignContract } from "./hooks";
import { TxLink, TxList, type SessionTx } from "./ui";

type Mode = "gasless" | "standard";
type Phase = "idle" | "working" | "done" | "error";

/** Don't sign or send a pledge this close to the deadline: it could land after it and revert. */
const DEADLINE_MARGIN = 30n;

interface RelayStatus {
  enabled: boolean;
  /** Why gasless is off: no relayer on this server, the relayer is too low on gas, or its status couldn't be read. */
  reason?: "not-configured" | "low-balance" | "status-unknown" | null;
  relayer: string | null;
  minPledge: string | null;
}

export function PledgePanel({ c, now, onPledged }: { c: CampaignInfo; now: bigint | null; onPledged: () => void }) {
  const config = useConfig();
  const contract = useCampaignContract();
  const { address: account, isConnected, chainId: walletChain } = useAccount();
  const onChain = isConnected && walletChain === contract.chainId;

  const [mode, setMode] = useState<Mode>("gasless");
  const [amountText, setAmountText] = useState("");
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txs, setTxs] = useState<SessionTx[]>([]);
  const [stepTx, setStepTx] = useState<Record<number, Hash | "skipped">>({});

  const relay = useQuery({
    queryKey: ["pledge-relay-status", contract.chainId],
    queryFn: async () => (await fetch(`/api/relay/pledge?chainId=${contract.chainId}`)).json() as Promise<RelayStatus>,
  });
  const gaslessAvailable = relay.data?.enabled ?? false;
  // Fall back to Standard once the status is known to be off, or couldn't be fetched at all.
  const effectiveMode: Mode = !gaslessAvailable && !relay.isPending ? "standard" : mode;
  const minPledge = relay.data?.minPledge ? BigInt(relay.data.minPledge) : 0n;

  const balance = useReadContract({
    address: contract.token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: account ? [account] : undefined,
    chainId: contract.chainId,
    query: { enabled: onChain && Boolean(contract.token) },
  });

  const parsed = parseAmount(amountText, contract.decimals);
  const amount = parsed.value;
  const amountError = (() => {
    if (!amountText) return null;
    if (parsed.error) return parsed.error;
    if (amount !== undefined && balance.data !== undefined && amount > balance.data) return `You hold ${formatUnits(balance.data, contract.decimals)} ${contract.symbol}.`;
    if (amount !== undefined && effectiveMode === "gasless" && amount < minPledge)
      return `The relayer only sends pledges of at least ${formatUnits(minPledge, contract.decimals)} ${contract.symbol}. Use Standard mode for less.`;
    return null;
  })();
  const busy = phase === "working";
  const fmt = (v: bigint) => `${formatUnits(v, contract.decimals)} ${contract.symbol}`;

  function track(label: string, hash: Hash) {
    setTxs((t) => [{ label, hash, state: "pending" }, ...t]);
  }
  async function confirm(hash: Hash) {
    const receipt = await waitForTransactionReceipt(config, { hash, chainId: contract.chainId });
    const ok = receipt.status === "success";
    setTxs((t) => t.map((x) => (x.hash === hash ? { ...x, state: ok ? "confirmed" : "reverted", block: receipt.blockNumber } : x)));
    if (!ok) throw new Error("The transaction reverted on chain.");
    return receipt;
  }

  function assertOpen() {
    if (now !== null && now + DEADLINE_MARGIN >= c.deadline) throw new Error("This campaign closes in under 30 seconds. A pledge sent now could land after the deadline.");
  }

  async function pledgeGasless(value: bigint) {
    if (!account || !contract.address || !contract.token) return;
    assertOpen();
    // 1. Sign. The nonce comes from the contract and binds the signature to this contract, chain,
    //    campaign, backer and amount. The salt makes each pledge's nonce unique.
    const salt = newSalt();
    const nonce = await readContract(config, {
      address: contract.address,
      abi: campaignAbi,
      functionName: "authorizationNonce",
      args: [c.id, account, value, salt],
      chainId: contract.chainId,
    });
    const { validAfter, validBefore } = authorizationWindow(600);
    // ReceiveWithAuthorization with `to` = Campaign: only Campaign can redeem it on the token.
    const signature = await signTypedData(config, {
      account,
      ...checkoutTypedData(contract.chainId, contract.token, { from: account, to: contract.address, value, validAfter, validBefore, nonce }),
    });
    setStep(1);
    // 2. The relayer re-checks everything on chain, simulates, then submits (api/relay/pledge).
    const res = await fetch("/api/relay/pledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chainId: contract.chainId,
        id: c.id.toString(),
        from: account,
        amount: value.toString(),
        validAfter: validAfter.toString(),
        validBefore: validBefore.toString(),
        salt,
        signature,
      }),
    });
    const data = (await res.json()) as { hash?: Hash; error?: string };
    if (!res.ok || !data.hash) throw new Error(data.error ?? "The relayer didn't accept the pledge.");
    setStepTx((s) => ({ ...s, 1: data.hash! }));
    track(`Gasless pledge of ${fmt(value)} (relayer pays gas)`, data.hash);
    setStep(2);
    await confirm(data.hash);
  }

  async function pledgeStandard(value: bigint) {
    if (!account || !contract.address || !contract.token) return;
    assertOpen();
    // 1. Approve exactly this amount, never unlimited. Skip it if the allowance already covers it.
    const allowance = await readContract(config, {
      address: contract.token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, contract.address],
      chainId: contract.chainId,
    });
    if (allowance < value) {
      const approveHash = await writeContract(config, { address: contract.token, abi: erc20Abi, functionName: "approve", args: [contract.address, value], chainId: contract.chainId });
      setStepTx((s) => ({ ...s, 0: approveHash }));
      track(`Approve ${fmt(value)} to Campaign`, approveHash);
      await confirm(approveHash);
    } else {
      setStepTx((s) => ({ ...s, 0: "skipped" }));
    }
    setStep(1);
    // 2. Pledge. Simulate first so a revert shows its reason before the wallet asks for gas.
    const { request } = await simulateContract(config, {
      account,
      address: contract.address,
      abi: campaignAbi,
      functionName: "pledge",
      args: [c.id, value],
      chainId: contract.chainId,
    });
    const hash = await writeContract(config, request);
    setStepTx((s) => ({ ...s, 1: hash }));
    track(`Pledge ${fmt(value)} to campaign #${c.id}`, hash);
    setStep(2);
    await confirm(hash);
  }

  async function onPledge() {
    if (amount === undefined || amountError) return;
    setError(null);
    setPhase("working");
    setStep(0);
    setStepTx({});
    try {
      if (effectiveMode === "gasless") await pledgeGasless(amount);
      else await pledgeStandard(amount);
      setStep(3);
      setPhase("done");
      setAmountText("");
      void balance.refetch();
      onPledged();
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  const steps =
    effectiveMode === "gasless"
      ? [
          { title: "Sign ReceiveWithAuthorization", who: "EIP-3009 · your wallet signs, no gas, no transaction" },
          { title: "Relayer submits the pledge", who: "Campaign.pledgeWithAuthorization · the relayer pays gas" },
          { title: "Confirmed on Aevum", who: "The Pledged event credits your address" },
        ]
      : [
          { title: `Approve ${contract.symbol}`, who: "approve(Campaign, exact amount) · you pay gas" },
          { title: "Pledge", who: "Campaign.pledge(id, amount) · you pay gas" },
          { title: "Confirmed on Aevum", who: "The Pledged event credits your address" },
        ];

  const cta = (() => {
    if (!isConnected) return "Connect a wallet to pledge";
    if (!onChain) return "Switch network to pledge";
    if (busy) return ["Check your wallet…", effectiveMode === "gasless" ? "Waiting for the relayer…" : "Check your wallet…", "Confirming…"][step] ?? "Working…";
    const what = amount !== undefined && !amountError ? fmt(amount) : contract.symbol;
    return effectiveMode === "gasless" ? `Sign & pledge ${what}` : `Approve & pledge ${what}`;
  })();

  return (
    <section className="card stack" aria-label="Pledge">
      <div className="check-top" style={{ alignItems: "baseline" }}>
        <h2>Pledge</h2>
        <span className="fine">Your balance: {balance.data !== undefined ? fmt(balance.data) : "—"}</span>
      </div>

      <div className="modes" role="radiogroup" aria-label="Pledge mode">
        {(
          [
            {
              id: "gasless",
              title: "Gasless",
              tag: "EIP-3009",
              desc: gaslessAvailable
                ? "Sign once. A relayer submits it. You need no tQDAY."
                : relay.isLoading
                  ? "Checking the relayer…"
                  : relay.data?.reason === "low-balance"
                    ? "Off for now: the relayer is low on tQDAY. Standard mode still works."
                    : relay.data?.reason === "status-unknown"
                      ? "Gasless is unavailable right now (relayer status unknown). Standard mode still works."
                      : relay.isError
                        ? "Off: the relayer status couldn't be checked. Standard mode still works."
                        : "Off: no relayer is configured on this server.",
            },
            { id: "standard", title: "Standard", tag: "approve + pledge", desc: "Two wallet transactions. You pay gas in tQDAY." },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            className="mode"
            aria-checked={effectiveMode === m.id}
            disabled={busy || (m.id === "gasless" && !gaslessAvailable)}
            onClick={() => {
              setMode(m.id);
              setPhase("idle");
              setStep(0);
              setStepTx({});
              setError(null);
            }}
          >
            <span className="mode-top">
              {m.title}
              <span className="tag">{m.tag}</span>
            </span>
            <span className="mode-desc">{m.desc}</span>
          </button>
        ))}
      </div>

      <div className="form">
        <label>
          Amount ({contract.symbol})
          <input
            className="field"
            inputMode="decimal"
            placeholder="e.g. 1.5"
            value={amountText}
            disabled={busy}
            onChange={(e) => setAmountText(e.target.value)}
            aria-invalid={Boolean(amountError)}
          />
          {amountError && <span className="field-error">{amountError}</span>}
        </label>
      </div>

      <ol className="steps">
        {steps.map((s, i) => {
          const done = step > i;
          const active = busy && step === i;
          const tx = stepTx[i];
          return (
            <li key={s.title} className={`step ${done ? "done" : active ? "active" : ""}`}>
              <div className="step-dot">{done ? <CheckIcon /> : i + 1}</div>
              <div className="step-body">
                <div className="step-top">
                  <span className="step-title">{s.title}</span>
                  <span className="step-state">{done ? "Done" : active ? "In progress…" : "Waiting"}</span>
                </div>
                <p className="step-who">
                  {s.who}
                  {tx === "skipped" && " · skipped, your allowance already covers it"}
                  {tx && tx !== "skipped" && (
                    <>
                      {" · tx "}
                      <TxLink hash={tx} hasExplorer={contract.hasExplorer} />
                    </>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      {balance.data === 0n && (
        <div className="notice warn" role="status">
          <strong>No {contract.symbol} in this wallet</strong>
          <span>
            See the <Link href="/setup">Setup</Link> page for how to get test tokens.
          </span>
        </div>
      )}
      {error && (
        <div className="notice bad" role="alert">
          <strong>Pledge didn&apos;t go through</strong>
          <span>{error}</span>
        </div>
      )}
      {phase === "done" && (
        <div className="notice good" role="status">
          <strong>Pledged. It counts toward the goal and is refundable if the goal is missed.</strong>
        </div>
      )}

      <button type="button" className="btn big block" disabled={!onChain || busy || amount === undefined || Boolean(amountError)} onClick={onPledge}>
        {cta}
      </button>
      <p className="fine">
        {effectiveMode === "gasless"
          ? "The signature is valid for 10 minutes, for this exact amount, and only for this campaign on this contract and chain."
          : "The approval is for the exact amount, never unlimited."}
      </p>
      <TxList txs={txs} hasExplorer={contract.hasExplorer} />
    </section>
  );
}
