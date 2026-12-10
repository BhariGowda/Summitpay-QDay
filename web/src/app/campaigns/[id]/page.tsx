"use client";

import { addressUrl, campaignAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { useCampaign, useCampaignContract, useChainNow, useProfile } from "@/components/campaign/hooks";
import { PledgePanel } from "@/components/campaign/PledgePanel";
import { CampaignHistory, ProfileCard, ProfileForm, ProfileText } from "@/components/campaign/Profile";
import { SettlePanel } from "@/components/campaign/SettlePanel";
import { LiabilityText, StatusPill } from "@/components/campaign/ui";
import { Altitude, MountainArt } from "@/components/campaign/art";
import { TrustPanel } from "@/components/Trust";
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
  // Profile is optional metadata from CampaignProfiles. Campaign stays the source of truth for
  // every term and amount on this page; a missing or failing profile only hides the About details.
  const prof = useProfile(id);
  const [editing, setEditing] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const fmt = (v: bigint) => `${formatUnits(v, contract.decimals)} ${contract.symbol}`;
  const refresh = () => {
    void refetch();
    void myPledge.refetch();
    setHistoryKey((k) => k + 1);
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
  const profile = prof.profile;
  const isBeneficiary = Boolean(account && account.toLowerCase() === c.beneficiary.toLowerCase());
  const pct = c.goal > 0n ? Number((c.pledged * 1000n) / c.goal) / 10 : 0;

  return (
    <main className="shell">
      <section className="detail-hero" aria-labelledby="campaign-title">
        <div className="detail-cover" aria-hidden="true">
          <MountainArt seed={c.id.toString()} anchorTop />
        </div>
        <div className="detail-head">
          <p className="eyebrow">
            <Link href="/campaigns" style={{ color: "inherit" }}>
              Campaigns
            </Link>{" "}
            / #{c.id.toString()}
          </p>
          <h1 id="campaign-title" className="detail-title">
            {profile ? <ProfileText value={profile.title} /> : `Campaign #${c.id.toString()}`}
          </h1>
          <div className="detail-badges">
            {status && <StatusPill status={status} />}
            {status === "active" && (
              <span className="badge-gasless" title="Accepts gasless EIP-3009 pledges">
                Gasless
              </span>
            )}
          </div>
          {profile?.organizer && (
            <p className="profile-by">
              by <ProfileText value={profile.organizer} /> <span className="fine">(as stated by the beneficiary)</span>
            </p>
          )}
          <p className="lede">
            {status === "active" && `Taking pledges for ${now !== null ? countdown(c.deadline, now) : "…"} more. The outcome is decided at the deadline.`}
            {status === "successful" && "The goal was met by the deadline. The beneficiary can withdraw everything, once."}
            {status === "withdrawn" && "The goal was met and the beneficiary has withdrawn the funds."}
            {status === "failed" && "The goal was missed. Every backer can take back exactly what they pledged."}
          </p>
        </div>
      </section>

      <div className="detail-grid">
        <div className="detail-main">
          <section className="card stack altitude-card" aria-label="Terms">
            <h2>The climb</h2>
            <Altitude pledged={c.pledged} goal={c.goal} status={status} pct={pct} amount={fmt} size="lg" />
            <dl className="kv">
              <dt>Goal</dt>
              <dd>{fmt(c.goal)}</dd>
              <dt>Pledged</dt>
              <dd>
                {fmt(c.pledged)} ({pct.toFixed(pct < 10 ? 1 : 0)}%)
              </dd>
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

          <div className="detail-about stack">
            <ProfileCard profile={prof.profile} enabled={prof.enabled} error={prof.error} />
            {prof.enabled && isBeneficiary && (
              <section className="card stack" aria-label="Edit profile">
                {editing ? (
                  <ProfileForm
                    c={c}
                    initial={profile ? { title: profile.title, organizer: profile.organizer, bio: profile.bio, link: profile.link } : undefined}
                    intro={<h2>{profile ? "Edit profile" : "Add a profile"}</h2>}
                    submitLabel="Save profile"
                    onSaved={() => {
                      void prof.refetch();
                      setHistoryKey((k) => k + 1);
                    }}
                    onCancel={() => setEditing(false)}
                    cancelLabel="Close"
                  />
                ) : (
                  <>
                    <p style={{ color: "var(--text-muted)" }}>You are this campaign&apos;s beneficiary. You can {profile ? "edit" : "add"} its profile at any time.</p>
                    <button type="button" className="btn secondary" onClick={() => setEditing(true)}>
                      {profile ? "Edit profile" : "Add a profile"}
                    </button>
                  </>
                )}
              </section>
            )}
          </div>

          <div className="detail-history">
            <CampaignHistory c={c} refreshKey={historyKey} />
          </div>
        </div>

        <aside className="detail-side" aria-label="Pledge and trust">
          <div className="detail-action stack">
            {status === "active" && <PledgePanel c={c} now={now} onPledged={refresh} />}
            {status && status !== "active" && <SettlePanel c={c} status={status} myPledge={account ? myPledge.data : undefined} onSettled={refresh} />}
          </div>
          <div className="detail-trust">
            <TrustPanel compact />
          </div>
        </aside>
      </div>
    </main>
  );
}
