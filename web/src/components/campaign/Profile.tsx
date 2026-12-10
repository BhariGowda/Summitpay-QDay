"use client";

import { campaignProfilesAbi } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useAccount, useConfig } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import type { CampaignInfo } from "@/lib/campaign";
import { explain } from "@/lib/errors";
import { campaignHistory, peekHistory, type HistoryItem, type HistoryKind } from "@/lib/history";
import { byteLength, checkProfile, PROFILE_LIMITS, safeLink, type CampaignProfile, type ProfileInput } from "@/lib/profile";
import { useCampaignContract } from "./hooks";
import { TxLink, TxList, type SessionTx } from "./ui";
import { useNetwork } from "@/lib/network";

/**
 * Profile text is written by the beneficiary and shown as ordinary React text, never as HTML.
 * <bdi> keeps right-to-left or direction-override characters in one field from reordering the
 * text around it.
 */
export function ProfileText({ value }: { value: string }) {
  return <bdi>{value}</bdi>;
}

/**
 * A profile link. Clickable only if `safeLink` accepts it; the full host is always printed above
 * the address so the destination is visible before clicking. Anything else is shown as plain text.
 */
export function ProfileLink({ raw }: { raw: string }) {
  if (!raw) return null;
  const link = safeLink(raw);
  if (!link) {
    return (
      <span className="profile-link">
        <span className="fine">Link not shown as clickable: it is not a plain http(s) web address.</span>
        <span className="mono" style={{ overflowWrap: "anywhere" }}>
          <bdi>{raw}</bdi>
        </span>
      </span>
    );
  }
  return (
    <span className="profile-link">
      <span>
        Goes to <span className="profile-host">{link.host}</span>
        {!link.secure && <span className="fine"> (not encrypted: http)</span>}
      </span>
      <a href={link.href} target="_blank" rel="noopener noreferrer nofollow">
        {link.href}
      </a>
    </span>
  );
}

/** "About" card on the campaign page. A missing or unreadable profile gets a quiet fallback. */
export function ProfileCard({
  profile,
  enabled,
  error,
}: {
  profile: CampaignProfile | null | undefined;
  enabled: boolean;
  error: Error | null;
}) {
  return (
    <section className="card stack about-card" aria-label="Profile">
      <h2>About the expedition</h2>
      {!enabled && <p className="fine">Profiles are not available on this network.</p>}
      {enabled && error && <p className="fine">Couldn&apos;t read the profile. The campaign terms below come straight from Campaign and are unaffected.</p>}
      {enabled && !error && profile === undefined && <p className="fine">Reading profile…</p>}
      {enabled && !error && profile === null && <p style={{ color: "var(--text-muted)" }}>The beneficiary hasn&apos;t added a profile. Only the on-chain terms are shown.</p>}
      {profile && (
        <>
          <dl className="kv">
            {profile.organizer && (
              <>
                <dt>Organizer</dt>
                <dd style={{ fontFamily: "inherit" }}>
                  <ProfileText value={profile.organizer} />
                </dd>
              </>
            )}
            {profile.link && (
              <>
                <dt>Link</dt>
                <dd style={{ fontFamily: "inherit" }}>
                  <ProfileLink raw={profile.link} />
                </dd>
              </>
            )}
            <dt>Updated</dt>
            <dd>{new Date(Number(profile.updatedAt) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</dd>
          </dl>
          {profile.bio && (
            <p className="profile-bio">
              <ProfileText value={profile.bio} />
            </p>
          )}
        </>
      )}
      <p className="fine">
        Profiles are written by the campaign&apos;s beneficiary and can be changed by them at any time. Nobody verifies them. They don&apos;t
        affect the goal, deadline, beneficiary or funds.
      </p>
    </section>
  );
}

/**
 * Set or replace a campaign's profile. Shown only to the beneficiary; the contract enforces that
 * too. Checks byte lengths and the link before the wallet opens.
 */
export function ProfileForm({
  c,
  initial,
  intro,
  submitLabel,
  onSaved,
  onCancel,
  cancelLabel = "Cancel",
}: {
  c: Pick<CampaignInfo, "id" | "beneficiary">;
  initial?: ProfileInput;
  intro?: React.ReactNode;
  submitLabel: string;
  onSaved: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const config = useConfig();
  const { net } = useNetwork();
  const { address: account, isConnected, chainId: walletChain } = useAccount();
  const [v, setV] = useState<ProfileInput>(initial ?? { title: "", organizer: "", bio: "", link: "" });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [txs, setTxs] = useState<SessionTx[]>([]);
  const address = net.campaignProfiles;
  const onChain = isConnected && walletChain === net.chain.id;
  const isBeneficiary = Boolean(account && account.toLowerCase() === c.beneficiary.toLowerCase());
  const check = checkProfile(v);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    setSaved(false);
    if (!check.parsed || !address || !account) return;
    setBusy(true);
    try {
      const p = check.parsed;
      const { request } = await simulateContract(config, {
        account,
        address,
        abi: campaignProfilesAbi,
        functionName: "setProfile",
        args: [c.id, p.title, p.organizer, p.bio, p.link],
        chainId: net.chain.id,
      });
      const hash = await writeContract(config, request);
      setTxs((t) => [{ label: `Set profile of campaign #${c.id}`, hash, state: "pending" }, ...t]);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      const ok = receipt.status === "success";
      setTxs((t) => t.map((x) => (x.hash === hash ? { ...x, state: ok ? "confirmed" : "reverted", block: receipt.blockNumber } : x)));
      if (!ok) throw new Error("The transaction reverted on chain.");
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(explain(err, "profile"));
    } finally {
      setBusy(false);
    }
  }

  if (!address) return null;
  if (!isBeneficiary) {
    return <p className="fine">Only the beneficiary&apos;s wallet can add or edit this campaign&apos;s profile.</p>;
  }

  const field = (name: keyof ProfileInput, label: string, hint: string, multiline = false) => {
    const n = byteLength(v[name].trim());
    const max = PROFILE_LIMITS[name];
    const err = tried || v[name] ? check[name] : undefined;
    const props = {
      className: "field",
      value: v[name],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [name]: e.target.value })),
      "aria-invalid": Boolean(err),
      spellCheck: name !== "link",
    };
    return (
      <label>
        <span className="row-between" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>
            {label} <span className="hint">{hint}</span>
          </span>
          <span className={`byte-count${n > max ? " over" : ""}`}>
            {n} / {max} bytes
          </span>
        </span>
        {multiline ? <textarea rows={4} {...props} /> : <input {...props} placeholder={name === "link" ? "https://…" : undefined} />}
        {err && <span className="field-error">{err}</span>}
      </label>
    );
  };

  const cta = !onChain ? "Switch network to save" : busy ? "Check your wallet…" : submitLabel;

  return (
    <form className="form" onSubmit={submit} noValidate>
      {intro}
      {field("title", "Title", "required")}
      {field("organizer", "Organizer", "optional, your name or group")}
      {field("bio", "Bio", "optional", true)}
      {field("link", "Link", "optional, https:// or http:// only")}
      <p className="fine">
        Everything here is public, stays in the chain&apos;s history even after you change it, and is shown as plain text. It is your claim
        about the campaign; nobody verifies it.
      </p>
      {error && (
        <div className="notice bad" role="alert">
          <strong>Profile not saved</strong>
          <span>{error}</span>
          <span>Campaign #{c.id.toString()} itself is unaffected.</span>
        </div>
      )}
      {saved && (
        <div className="notice good" role="status">
          <strong>Profile saved for campaign #{c.id.toString()}</strong>
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="submit" className="btn" disabled={!onChain || busy}>
          {cta}
        </button>
        {onCancel && (
          <button type="button" className="btn secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
      </div>
      <TxList txs={txs} hasExplorer={net.hasExplorer} />
    </form>
  );
}

const kindLabel: Record<HistoryKind, string> = {
  created: "Expedition created",
  pledged: "Pledge",
  gasless: "Gasless pledge",
  withdrawn: "Summit: funds withdrawn",
  refunded: "Refund",
  profile: "Profile updated",
};
const pledges = (items: HistoryItem[]) => items.filter((t) => t.kind === "pledged" || t.kind === "gasless").length;

/** Every transaction that touched this campaign, from events, each linked to the explorer. */
export function CampaignHistory({ c, refreshKey }: { c: CampaignInfo; refreshKey: number }) {
  const contract = useCampaignContract();
  const { net } = useNetwork();
  const [progress, setProgress] = useState(0);
  // Bumped by the Refresh button; refreshKey is bumped by the page after a transaction.
  const [manual, setManual] = useState(0);
  const rpcUrl = net.chain.rpcUrls.default.http[0];
  const base = { rpcUrl, campaign: contract.address!, profiles: net.campaignProfiles, id: c.id };
  const q = useQuery({
    queryKey: ["campaign-history", rpcUrl, contract.address, net.campaignProfiles, c.id.toString(), refreshKey + manual],
    enabled: Boolean(contract.address),
    staleTime: Infinity,
    // A revisit in the same session renders straight from the in-memory cache.
    initialData: () => (refreshKey + manual === 0 && contract.address ? peekHistory(base) : undefined),
    queryFn: () =>
      campaignHistory({
        ...base,
        deployBlock: contract.deployBlock,
        decimals: contract.decimals,
        symbol: contract.symbol,
        refresh: refreshKey + manual > 0,
        onProgress: setProgress,
      }),
    placeholderData: (prev) => prev,
  });

  return (
    <section className="card stack" aria-label="Transaction history">
      <div className="row-between" style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div>
          <h2>Route log</h2>
          {q.data && q.data.length > 0 && (
            <p className="fine num">
              {pledges(q.data)} pledge{pledges(q.data) === 1 ? "" : "s"}, {q.data.filter((t) => t.kind === "gasless").length} gasless · newest first
            </p>
          )}
        </div>
        <button type="button" className="btn small secondary" disabled={q.isFetching} onClick={() => setManual((m) => m + 1)}>
          {q.isFetching ? "Reading…" : "Refresh"}
        </button>
      </div>
      {q.error && <p className="fine">Couldn&apos;t read the history: {(q.error as Error).message.split("\n")[0]}</p>}
      {!q.error && !q.data && <p className="fine">Reading events from the chain… {progress ? `${progress}%` : ""}</p>}
      {q.data && q.data.length === 0 && <p className="fine">No transactions found.</p>}
      {q.data && q.data.length > 0 && (
        <ol className="timeline" aria-label="Campaign transactions">
          {q.data.map((t) => (
            <li key={`${t.hash}-${t.logIndex}`} className={`timeline-item ${t.kind}`}>
              <span className="timeline-dot" aria-hidden="true" />
              <div className="timeline-body">
                <span className="timeline-kind">{kindLabel[t.kind]}</span>
                <span className="timeline-label">{t.label}</span>
                <span className="timeline-meta">
                  <span className="tx-state confirmed">Confirmed</span> <span className="num">block {t.block.toLocaleString("en-US")}</span> ·{" "}
                  <TxLink hash={t.hash} hasExplorer={contract.hasExplorer} />
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="fine">
        From Campaign{net.campaignProfiles ? " and CampaignProfiles" : ""} events.{" "}
        {contract.hasExplorer ? "Each hash opens in Aevum Explorer." : "No explorer on this network."}
      </p>
    </section>
  );
}
