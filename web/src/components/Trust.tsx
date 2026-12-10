"use client";

import { addressUrl } from "@aevum-kit/aevum";
import { repoUrl } from "@/lib/env";
import { useNetwork } from "@/lib/network";
import { useCampaignContract } from "./campaign/hooks";
import { CheckIcon, GitHubIcon, LogoMark, WarnIcon } from "./Icons";

export const videoUrl = "https://youtu.be/Bu3yHFK7gfM";
const verifyUrl = `${repoUrl}/blob/main/docs/VERIFY.md`;
const ciUrl = `${repoUrl}/actions/workflows/ci.yml`;

/** What a backer can check for themselves. The test counts match the README. */
export function TrustPanel({ compact = false }: { compact?: boolean }) {
  return (
    <section className={`card trust${compact ? " compact" : ""}`} aria-labelledby="trust-title">
      <h2 id="trust-title">Verify before you back</h2>
      <ul className="trust-list">
        <li>
          <span className="chip ok">
            <CheckIcon />
          </span>
          <span>
            <strong>No admin keys</strong>
            <span className="trust-sub">Campaign and CampaignProfiles have no owner, pause or upgrade path.</span>
          </span>
        </li>
        <li>
          <span className="chip ok">
            <CheckIcon />
          </span>
          <span>
            <a href={verifyUrl} target="_blank" rel="noreferrer">
              <strong>Bytecode verified against source</strong>
            </a>
            <span className="trust-sub">Copy-paste checks for both deployed contracts in docs/VERIFY.md.</span>
          </span>
        </li>
        <li>
          <span className="chip ok">
            <CheckIcon />
          </span>
          <span>
            <a href={ciUrl} target="_blank" rel="noreferrer">
              <strong>87 local + 16 fork tests in public CI</strong>
            </a>
            <span className="trust-sub">Unit, fuzz and invariant tests, plus fork tests against the live tUSD8.</span>
          </span>
        </li>
        <li>
          <span className="chip ok">
            <CheckIcon />
          </span>
          <span>
            <a href={repoUrl} target="_blank" rel="noreferrer">
              <strong>Open source</strong>
            </a>
            <span className="trust-sub">MIT licensed. Contracts, web app and scripts in one repo.</span>
          </span>
        </li>
        <li className="trust-warn">
          <span className="chip warn">
            <WarnIcon />
          </span>
          <span>
            <strong>Not audited, testnet only</strong>
            <span className="trust-sub">No external audit. Use test tokens only; never send real funds.</span>
          </span>
        </li>
      </ul>
    </section>
  );
}

function ContractLink({ label, address, explorer }: { label: string; address?: string; explorer: boolean }) {
  if (!address) return null;
  return (
    <li>
      <span className="footer-label">{label}</span>
      {explorer ? (
        <a className="mono" href={addressUrl(address)} target="_blank" rel="noreferrer">
          {address}
        </a>
      ) : (
        <span className="mono">{address}</span>
      )}
    </li>
  );
}

export function Footer() {
  const { net } = useNetwork();
  const contract = useCampaignContract();
  return (
    <footer className="site-footer">
      <div className="shell footer-grid">
        <div className="footer-brand">
          <span className="brand">
            <LogoMark />
            <span className="brand-name">SummitPay</span>
          </span>
          <p>All-or-nothing crowdfunding in tUSD8 with gasless pledges, on {net.chain.name}.</p>
          <p className="footer-challenge">Built for Aevum Builder Challenge #1</p>
        </div>
        <div>
          <h2 className="footer-title">Contracts · {net.label}</h2>
          <ul className="footer-contracts">
            <ContractLink label="Campaign" address={net.campaign} explorer={net.hasExplorer} />
            <ContractLink label="CampaignProfiles" address={net.campaignProfiles} explorer={net.hasExplorer} />
            <ContractLink label={contract.symbol} address={contract.token} explorer={net.hasExplorer} />
          </ul>
        </div>
        <div>
          <h2 className="footer-title">Project</h2>
          <ul className="footer-links">
            <li>
              <a href={repoUrl} target="_blank" rel="noreferrer">
                <GitHubIcon size={15} /> Source on GitHub
              </a>
            </li>
            <li>
              <a href={videoUrl} target="_blank" rel="noreferrer">
                Demo video
              </a>
            </li>
            <li>
              <a href={verifyUrl} target="_blank" rel="noreferrer">
                Verify the bytecode
              </a>
            </li>
            <li>
              <a href={ciUrl} target="_blank" rel="noreferrer">
                CI runs
              </a>
            </li>
          </ul>
        </div>
      </div>
      <div className="shell footer-fine">Testnet · test tokens only · no real funds. Not audited.</div>
    </footer>
  );
}
