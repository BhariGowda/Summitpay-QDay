"use client";

import { addressUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import { formatUnits } from "viem";
import { CreateCampaign } from "@/components/campaign/CreateCampaign";
import { useCampaignContract, useCampaigns, useChainNow, useProfiles } from "@/components/campaign/hooks";
import { ProfileText } from "@/components/campaign/Profile";
import { LiabilityText, StatusPill } from "@/components/campaign/ui";
import { countdown, deadlineText, statusOf, type CampaignInfo } from "@/lib/campaign";
import { useNetwork } from "@/lib/network";
import type { CampaignProfile } from "@/lib/profile";
import { short } from "@/lib/order";

function Row({
  c,
  profile,
  now,
  decimals,
  symbol,
}: {
  c: CampaignInfo;
  profile: CampaignProfile | undefined;
  now: bigint | null;
  decimals: number;
  symbol: string;
}) {
  const status = now === null ? null : statusOf(c, now);
  const pct = c.goal > 0n ? Number((c.pledged * 1000n) / c.goal) / 10 : 0;
  const amt = (v: bigint) => `${formatUnits(v, decimals)} ${symbol}`;
  return (
    <Link href={`/campaigns/${c.id}`} className="campaign-row">
      <div className="stack" style={{ gap: 8 }}>
        <div className="campaign-row-top">
          <h3>
            {profile ? (
              <>
                <ProfileText value={profile.title} /> <span className="fine">#{c.id.toString()}</span>
              </>
            ) : (
              `Campaign #${c.id.toString()}`
            )}
          </h3>
          {status && <StatusPill status={status} />}
        </div>
        {profile?.organizer && (
          <div className="campaign-row-top">
            <span className="profile-org">
              by <ProfileText value={profile.organizer} />
            </span>
          </div>
        )}
        <div className="campaign-row-meta">
          <span>
            Goal <strong>{amt(c.goal)}</strong>
          </span>
          <span>
            Pledged <strong>{amt(c.pledged)}</strong> ({pct.toFixed(pct < 10 ? 1 : 0)}%)
          </span>
          <span>
            Beneficiary <strong className="mono">{short(c.beneficiary)}</strong>
          </span>
        </div>
        {status === "failed" && (
          <div className="campaign-row-meta">
            <span>
              Refunds: <LiabilityText c={c} decimals={decimals} symbol={symbol} />
            </span>
          </div>
        )}
        {status === "successful" && <div className="campaign-row-meta">{amt(c.pledged)} waiting for the beneficiary to withdraw</div>}
        {status === "withdrawn" && <div className="campaign-row-meta">{amt(c.pledged)} paid out to the beneficiary</div>}
      </div>
      <div className="campaign-row-side">
        <span>{now === null ? "…" : now < c.deadline ? `${countdown(c.deadline, now)} left` : "Ended"}</span>
        <span className="fine" title={deadlineText(c.deadline)}>
          {new Date(Number(c.deadline) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      <div className="progress" aria-hidden="true">
        <span className={status === "failed" ? "bad" : c.pledged >= c.goal ? "good" : ""} style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
    </Link>
  );
}

export default function CampaignsPage() {
  const { net } = useNetwork();
  const contract = useCampaignContract();
  const { campaigns, count, isLoading, error, refetch } = useCampaigns();
  // Optional metadata. Rows render from Campaign alone and pick up a title once profiles load.
  const profiles = useProfiles(campaigns.map((c) => c.id));
  const now = useChainNow();

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Campaign.sol · {net.chain.name}</p>
          <h1>All-or-nothing crowdfunding in tUSD8</h1>
          <p className="lede">
            Back a campaign with or without gas. If the goal is met by the deadline, the beneficiary withdraws everything. If not, every
            backer takes their pledge back.
          </p>
        </div>
        {contract.address && (
          <div className="score">
            <span className="score-num">{count !== undefined ? count.toString() : "…"}</span>
            <span className="fine">
              campaigns ·{" "}
              {net.hasExplorer ? (
                <a href={addressUrl(contract.address)} target="_blank" rel="noreferrer" className="mono">
                  {short(contract.address)}
                </a>
              ) : (
                <span className="mono">{short(contract.address)}</span>
              )}
            </span>
          </div>
        )}
      </div>

      {!contract.address ? (
        <div className="card empty">
          No Campaign configured for {net.label}. Set <code>NEXT_PUBLIC_CAMPAIGN_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>.
        </div>
      ) : (
        <div className="row">
          <section className="card flush" aria-label="Campaigns" style={{ flex: "1.6 1 480px" }}>
            {error && <p className="empty">Couldn&apos;t read campaigns: {error.message.split("\n")[0]}</p>}
            {!error && isLoading && <p className="empty">Reading campaigns from the chain…</p>}
            {!error && !isLoading && campaigns.length === 0 && <p className="empty">No campaigns yet. Start the first one.</p>}
            {campaigns.length > 0 && (
              <div className="campaign-list">
                {campaigns.map((c) => (
                  <Row
                    key={c.id.toString()}
                    c={c}
                    profile={profiles.byId.get(c.id.toString())}
                    now={now}
                    decimals={contract.decimals}
                    symbol={contract.symbol}
                  />
                ))}
              </div>
            )}
          </section>
          <div className="stack" style={{ flex: "1 1 340px" }}>
            <CreateCampaign
              onCreated={() => {
                void refetch();
                void profiles.refetch();
              }}
            />
            <section className="card info">
              <h2>How it works</h2>
              <ul>
                <li>Pledges sit in the contract until the deadline. Nobody can move them early.</li>
                <li>Goal met: only the beneficiary can withdraw, once, the full amount.</li>
                <li>Goal missed: each backer refunds exactly what they pledged.</li>
                <li>Gasless pledges: you sign, a relayer pays the gas. The signature only works for this campaign and amount.</li>
                <li>Titles, organizers and bios are optional profiles written by each beneficiary. Nobody verifies them, and they never change a campaign&apos;s terms.</li>
              </ul>
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
