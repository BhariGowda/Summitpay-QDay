"use client";

import { addressUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import { formatUnits } from "viem";
import { CreateCampaign } from "@/components/campaign/CreateCampaign";
import { useCampaignContract, useCampaigns, useChainNow, useProfiles } from "@/components/campaign/hooks";
import { ProfileText } from "@/components/campaign/Profile";
import { LiabilityText, StatusPill } from "@/components/campaign/ui";
import { Altitude, MountainArt } from "@/components/campaign/art";
import { TrustPanel } from "@/components/Trust";
import { countdown, deadlineText, statusOf, type CampaignInfo } from "@/lib/campaign";
import { useNetwork } from "@/lib/network";
import type { CampaignProfile } from "@/lib/profile";
import { short } from "@/lib/order";

function Card({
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
  const open = now !== null && now < c.deadline;
  return (
    <Link href={`/campaigns/${c.id}`} className="exp-card">
      <div className="exp-cover">
        <MountainArt seed={c.id.toString()} />
        <div className="exp-badges">
          {status && <StatusPill status={status} />}
          {status === "active" && (
            <span className="badge-gasless" title="Accepts gasless EIP-3009 pledges">
              Gasless
            </span>
          )}
        </div>
        <span className="exp-id num">#{c.id.toString()}</span>
      </div>
      <div className="exp-body">
        <div>
          <h3 className="exp-title">{profile ? <ProfileText value={profile.title} /> : `Campaign #${c.id.toString()}`}</h3>
          {profile?.organizer && (
            <p className="profile-org">
              by <ProfileText value={profile.organizer} />
            </p>
          )}
        </div>
        <Altitude pledged={c.pledged} goal={c.goal} status={status} pct={pct} amount={amt} />
        <dl className="exp-meta">
          <div>
            <dt>Goal</dt>
            <dd className="num">{amt(c.goal)}</dd>
          </div>
          <div>
            <dt>Pledged</dt>
            <dd className="num">
              {amt(c.pledged)} ({pct.toFixed(pct < 10 ? 1 : 0)}%)
            </dd>
          </div>
          <div>
            <dt>{open ? "Closes in" : "Closed"}</dt>
            <dd className="num" title={deadlineText(c.deadline)}>
              {now === null
                ? "…"
                : open
                  ? countdown(c.deadline, now)
                  : new Date(Number(c.deadline) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </dd>
          </div>
          <div>
            <dt>Beneficiary</dt>
            <dd className="mono">{short(c.beneficiary)}</dd>
          </div>
        </dl>
        {status === "failed" && (
          <p className="exp-note">
            Refunds: <LiabilityText c={c} decimals={decimals} symbol={symbol} />
          </p>
        )}
        {status === "successful" && <p className="exp-note">{amt(c.pledged)} waiting for the beneficiary to withdraw</p>}
        {status === "withdrawn" && <p className="exp-note">{amt(c.pledged)} paid out to the beneficiary</p>}
      </div>
    </Link>
  );
}

/**
 * Totals over the campaigns already loaded for the list. Only what that data can answer is shown:
 * backer counts and gasless counts need an event scan, so they are left out here.
 */
function Stats({ campaigns, count, now, decimals, symbol }: { campaigns: CampaignInfo[]; count: bigint | undefined; now: bigint | null; decimals: number; symbol: string }) {
  const loaded = count !== undefined && campaigns.length === Number(count);
  const total = campaigns.reduce((a, c) => a + c.pledged, 0n);
  const reached = campaigns.filter((c) => c.goal > 0n && c.pledged >= c.goal).length;
  const live = now === null ? null : campaigns.filter((c) => statusOf(c, now) === "active").length;
  const items = [
    { label: "Pledged, all time", value: loaded ? `${formatUnits(total, decimals)} ${symbol}` : "…" },
    { label: "Campaigns", value: count !== undefined ? count.toString() : "…" },
    { label: "Open for pledges", value: loaded && live !== null ? String(live) : "…" },
    { label: "Goals reached", value: loaded ? String(reached) : "…" },
  ];
  return (
    <section className="stats" aria-label="On-chain totals">
      {items.map((s) => (
        <div key={s.label} className="stat">
          <span className="stat-value num">{s.value}</span>
          <span className="stat-label">{s.label}</span>
        </div>
      ))}
      <p className="stats-note">Read live from Campaign.sol. Pledged includes pledges later refunded.</p>
    </section>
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
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow">Expedition finance · {net.chain.name}</p>
          <h1 id="hero-title">Fund the climb. The beneficiary is paid only at the summit.</h1>
          <p className="hero-tags">
            <span>Gasless pledges</span>
            <span aria-hidden="true">·</span>
            <span>All or nothing</span>
            <span aria-hidden="true">·</span>
            <span>No admin</span>
          </p>
          <p className="lede">
            Back a campaign in tUSD8, with or without gas. If the goal is met by the deadline, the beneficiary withdraws everything. If not,
            every backer takes their pledge back.
          </p>
          <div className="hero-cta">
            <a className="btn big" href="#expeditions">
              Back a campaign
            </a>
            <a className="btn big secondary" href="#start">
              Start a campaign
            </a>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <MountainArt seed="summitpay-hero" />
        </div>
      </section>

      {!contract.address ? (
        <div className="card empty">
          No Campaign configured for {net.label}. Set <code>NEXT_PUBLIC_CAMPAIGN_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>.
        </div>
      ) : (
        <>
          <Stats campaigns={campaigns} count={count} now={now} decimals={contract.decimals} symbol={contract.symbol} />
          <div className="landing-grid">
            <section className="expeditions" id="expeditions" aria-labelledby="expeditions-title">
              <div className="section-head">
                <h2 id="expeditions-title">Expeditions</h2>
                <span className="fine">
                  Campaign.sol ·{" "}
                  {net.hasExplorer ? (
                    <a href={addressUrl(contract.address)} target="_blank" rel="noreferrer" className="mono">
                      {short(contract.address)}
                    </a>
                  ) : (
                    <span className="mono">{short(contract.address)}</span>
                  )}
                </span>
              </div>
              {error && <p className="card empty">Couldn&apos;t read campaigns: {error.message.split("\n")[0]}</p>}
              {!error && isLoading && <p className="card empty">Reading campaigns from the chain…</p>}
              {!error && !isLoading && campaigns.length === 0 && <p className="card empty">No campaigns yet. Start the first one.</p>}
              {campaigns.length > 0 && (
                <div className="exp-grid">
                  {campaigns.map((c) => (
                    <Card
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
            <div className="stack landing-side">
              <div id="start" className="anchor">
                <CreateCampaign
                  onCreated={() => {
                    void refetch();
                    void profiles.refetch();
                  }}
                />
              </div>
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
              <TrustPanel />
            </div>
          </div>
        </>
      )}
    </main>
  );
}
