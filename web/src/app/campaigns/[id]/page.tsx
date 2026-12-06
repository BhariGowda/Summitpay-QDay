"use client";

import { addressUrl, campaignAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { useParams } from "next/navigation";
import { formatUnits } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { useCampaign, useCampaignContract, useChainNow } from "@/components/campaign/hooks";
import { PledgePanel } from "@/components/campaign/PledgePanel";
import { SettlePanel } from "@/components/campaign/SettlePanel";
import { LiabilityText, StatusPill } from "@/components/campaign/ui";
import { countdown, deadlineText, statusOf } from "@/lib/campaign";

export default function CampaignPage() {
  const params = useParams<{ id: string }>();
  const id = /^\d{1,30}$/.test(params.id ?? "") && params.id !== "0" ? BigInt(params.id) : undefined;
  const contract = useCampaignContract();
  const { info: c, isLoading, error, refetch } = useCampaign(id);
  const now = useChainNow();
  const { address: account } = useAccount();
  const myPledge = useReadContract({
    address: contract.address,
    abi: campaignAbi,
    functionName: "pledgeOf",
    args: id !== undefined && account ? [id, account] : undefined,
    chainId: contract.chainId,
    query: { enabled: Boolean(contract.address && id !== undefined && account) },
  });
  const fmt = (v: bigint) => `${formatUnits(v, contract.decimals)} ${contract.symbol}`;
  const refresh = () => {
    void refetch();
    void myPledge.refetch();
  };

  if (id === undefined || c === null) {
    return (
      <main className="shell">
        <div className="card empty">
          There is no campaign {params.id ? `#${params.id}` : ""} on this contract. <Link href="/campaigns">See all campaigns</Link>.
        </div>
      </main>
    );
  }
  if (error) {
    return (
      <main className="shell">
        <p className="card empty">Couldn&apos;t read the campaign: {error.message.split("\n")[0]}</p>
      </main>
    );
  }
  if (isLoading || !c) {
    return (
      <main className="shell">
        <p className="card empty">Reading campaign #{id.toString()}…</p>
      </main>
    );
  }

  const status = now === null ? null : statusOf(c, now);
  const pct = c.goal > 0n ? Number((c.pledged * 1000n) / c.goal) / 10 : 0;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">
            <Link href="/campaigns" style={{ color: "inherit" }}>
              Campaigns
            </Link>{" "}
            / #{c.id.toString()}
          </p>
          <h1 style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
            Campaign #{c.id.toString()} {status && <StatusPill status={status} />}
          </h1>
          <p className="lede">
            {status === "active" && `Taking pledges for ${now !== null ? countdown(c.deadline, now) : "…"} more. The outcome is decided at the deadline.`}
            {status === "successful" && "The goal was met by the deadline. The beneficiary can withdraw everything, once."}
            {status === "withdrawn" && "The goal was met and the beneficiary has withdrawn the funds."}
            {status === "failed" && "The goal was missed. Every backer can take back exactly what they pledged."}
          </p>
        </div>
        <div className="score">
          <span className="score-num">
            {pct.toFixed(pct < 10 ? 1 : 0)}
            <small>%</small>
          </span>
          <span className="fine">of the goal pledged</span>
        </div>
      </div>

      <div className="row">
        <section className="card stack" aria-label="Terms" style={{ flex: "1 1 340px" }}>
          <h2>Terms</h2>
          <div className="progress" aria-hidden="true">
            <span className={status === "failed" ? "bad" : c.pledged >= c.goal ? "good" : ""} style={{ width: `${Math.min(pct, 100)}%` }} />
          </div>
          <dl className="kv">
            <dt>Goal</dt>
            <dd>{fmt(c.goal)}</dd>
            <dt>Pledged</dt>
            <dd>{fmt(c.pledged)}</dd>
            <dt>Deadline</dt>
            <dd>
              {deadlineText(c.deadline)}
              {now !== null && now < c.deadline ? ` · ${countdown(c.deadline, now)} left` : ""}
            </dd>
            <dt>Beneficiary</dt>
            <dd>
              {contract.hasExplorer ? (
                <a href={addressUrl(c.beneficiary)} target="_blank" rel="noreferrer">
                  {c.beneficiary}
                </a>
              ) : (
                c.beneficiary
              )}
            </dd>
            {status === "failed" && (
              <>
                <dt>Still owed</dt>
                <dd>
                  <LiabilityText c={c} decimals={contract.decimals} symbol={contract.symbol} />
                </dd>
              </>
            )}
            {status === "successful" && (
              <>
                <dt>Still owed</dt>
                <dd>{fmt(c.pledged)} to the beneficiary</dd>
              </>
            )}
            {account && (
              <>
                <dt>Your pledge</dt>
                <dd>{myPledge.data !== undefined ? fmt(myPledge.data) : "…"}</dd>
              </>
            )}
          </dl>
          {status === "failed" && (
            <p className="fine">
              &ldquo;Pledged&rdquo; is the total ever pledged and does not go down when backers refund. &ldquo;Still owed&rdquo; adds up{" "}
              <code>pledgeOf</code> for every backer.
            </p>
          )}
        </section>

        <div className="stack" style={{ flex: "1.3 1 420px" }}>
          {status === "active" && <PledgePanel c={c} now={now} onPledged={refresh} />}
          {status && status !== "active" && <SettlePanel c={c} status={status} myPledge={account ? myPledge.data : undefined} onSettled={refresh} />}
        </div>
      </div>
    </main>
  );
}
