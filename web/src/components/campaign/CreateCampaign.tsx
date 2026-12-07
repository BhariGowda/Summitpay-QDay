"use client";

import { campaignAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { formatUnits, parseEventLogs, type Address } from "viem";
import { useAccount, useConfig } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { checkCreate, deadlineText } from "@/lib/campaign";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { useCampaignContract, useChainNow } from "./hooks";
import { ProfileForm } from "./Profile";
import { TxList, type SessionTx } from "./ui";

const PRESETS = [
  { label: "10 min", seconds: 600 },
  { label: "1 hour", seconds: 3600 },
  { label: "1 day", seconds: 86400 },
  { label: "7 days", seconds: 7 * 86400 },
];

/** "YYYY-MM-DDTHH:mm" in local time, the format <input type="datetime-local"> wants. */
function toLocalInput(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fromLocalInput(v: string): bigint | null {
  if (!v) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? BigInt(Math.floor(ms / 1000)) : null;
}

export function CreateCampaign({ onCreated }: { onCreated: () => void }) {
  const config = useConfig();
  const { address: account, isConnected, chainId: walletChain } = useAccount();
  const contract = useCampaignContract();
  const now = useChainNow();
  const [goal, setGoal] = useState("");
  const [deadline, setDeadline] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txs, setTxs] = useState<SessionTx[]>([]);
  const [created, setCreated] = useState<{ id: bigint; beneficiary: Address } | null>(null);
  // The optional profile step after a creation: offered until skipped.
  const [profileStep, setProfileStep] = useState<"open" | "skipped">("open");
  const { net } = useNetwork();
  const createdId = created?.id ?? null;

  const onChain = isConnected && walletChain === contract.chainId;
  const check = checkCreate({ goal, deadline: fromLocalInput(deadline), beneficiary }, now ?? 0n, contract.maxDuration, contract.decimals);
  const show = (field: "goal" | "deadline" | "beneficiary", value: string) => (tried || value ? check[field] : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (!check.parsed || !contract.address || !account) return;
    setBusy(true);
    try {
      const { goal: g, deadline: d, beneficiary: b } = check.parsed;
      // Simulate first: a revert shows up here with its custom error, before the wallet asks for gas.
      const { request } = await simulateContract(config, {
        account,
        address: contract.address,
        abi: campaignAbi,
        functionName: "createCampaign",
        args: [g, d, b],
        chainId: contract.chainId,
      });
      const hash = await writeContract(config, request);
      const label = `Create campaign: goal ${formatUnits(g, contract.decimals)} ${contract.symbol}`;
      setTxs((t) => [{ label, hash, state: "pending" }, ...t]);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: contract.chainId });
      const ok = receipt.status === "success";
      setTxs((t) => t.map((x) => (x.hash === hash ? { ...x, state: ok ? "confirmed" : "reverted", block: receipt.blockNumber } : x)));
      if (!ok) throw new Error("The transaction reverted on chain.");
      // Read the id from the event, never predict it: another creation can land first.
      const [ev] = parseEventLogs({ abi: campaignAbi, eventName: "CampaignCreated", logs: receipt.logs });
      setCreated(ev?.args.id !== undefined && ev.args.beneficiary ? { id: ev.args.id, beneficiary: ev.args.beneficiary } : null);
      setProfileStep("open");
      setGoal("");
      setDeadline("");
      setTried(false);
      onCreated();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  const cta = !isConnected ? "Connect a wallet to create" : !onChain ? "Switch network to create" : busy ? "Check your wallet…" : "Create campaign";

  return (
    <section className="card stack" aria-label="Create a campaign">
      <div>
        <h2>Start a campaign</h2>
        <p className="sub">Terms are fixed once created. There is no cancel.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <label>
          Goal ({contract.symbol})
          <input
            className="field"
            inputMode="decimal"
            placeholder="e.g. 25"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            aria-invalid={Boolean(show("goal", goal))}
          />
          {show("goal", goal) && <span className="field-error">{show("goal", goal)}</span>}
        </label>

        <label>
          Deadline <span className="hint">your local time. Pledges close at this moment, then the outcome is final.</span>
          <input
            className="field"
            type="datetime-local"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            aria-invalid={Boolean(show("deadline", deadline))}
          />
          <span className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn small secondary"
                disabled={!now}
                onClick={() => now && setDeadline(toLocalInput(Number(now) + p.seconds + 60))}
              >
                +{p.label}
              </button>
            ))}
          </span>
          {show("deadline", deadline) && <span className="field-error">{show("deadline", deadline)}</span>}
          {!check.deadline && check.parsed && <span className="hint">{deadlineText(check.parsed.deadline)}</span>}
        </label>

        <label>
          Beneficiary <span className="hint">the only address that can withdraw if the goal is met</span>
          <input
            className="field"
            placeholder="0x…"
            spellCheck={false}
            value={beneficiary}
            onChange={(e) => setBeneficiary(e.target.value)}
            aria-invalid={Boolean(show("beneficiary", beneficiary))}
          />
          {account && beneficiary.toLowerCase() !== account.toLowerCase() && (
            <span>
              <button type="button" className="btn small ghost" onClick={() => setBeneficiary(account)}>
                Use my address
              </button>
            </span>
          )}
          {show("beneficiary", beneficiary) && <span className="field-error">{show("beneficiary", beneficiary)}</span>}
        </label>

        {error && (
          <div className="notice bad" role="alert">
            <strong>Campaign not created</strong>
            <span>{error}</span>
          </div>
        )}
        {createdId !== null && (
          <div className="notice good" role="status">
            <div className="row-between">
              <strong>Campaign #{createdId.toString()} is live</strong>
              <Link href={`/campaigns/${createdId}`}>Open it</Link>
            </div>
          </div>
        )}
        {created && profileStep === "skipped" && (
          <p className="fine">
            No profile added. The beneficiary can add one later from <Link href={`/campaigns/${created.id}`}>the campaign page</Link>.
          </p>
        )}

        <button type="submit" className="btn block" disabled={!onChain || busy || !contract.address}>
          {cta}
        </button>
      </form>
      <TxList txs={txs} hasExplorer={contract.hasExplorer} />
      {/* Optional, separate step. The campaign already exists whatever happens here. */}
      {created &&
        profileStep === "open" &&
        net.campaignProfiles &&
        account &&
        account.toLowerCase() === created.beneficiary.toLowerCase() && (
          <div className="card stack" style={{ background: "var(--surface-2)" }}>
            <ProfileForm
              key={created.id.toString()}
              c={created}
              intro={
                <div>
                  <h2>Add a profile (optional)</h2>
                  <p className="sub">
                    Give campaign #{created.id.toString()} a title, organizer, bio and link. This is a separate transaction and can be skipped; the
                    campaign is already created.
                  </p>
                </div>
              }
              submitLabel="Save profile"
              onSaved={onCreated}
              onCancel={() => setProfileStep("skipped")}
              cancelLabel="Skip"
            />
          </div>
        )}
    </section>
  );
}
