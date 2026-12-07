/**
 * CampaignProfiles on Aevum testnet: record the deployment, set the demo profiles, re-check both.
 * Every transaction is confirmed over RPC (status 1 from viem and from cast) and every profile is
 * read back before anything is written to deployments/aevum-testnet.json.
 *
 *   pnpm example campaign-profiles record-deploy   # after script/DeployCampaignProfiles.s.sol
 *   pnpm example campaign-profiles set             # preflight, then set the profiles in PROFILES
 *   pnpm example campaign-profiles verify          # re-check the deployment and every recorded tx
 *
 * Wallets
 *   beneficiary   index 3 of the demo mnemonic, the beneficiary of campaigns 1-3. The mnemonic is
 *                 read from DEMO_MNEMONIC_FILE at runtime and never printed or written anywhere.
 *   The deployer only appears as the expected sender of the deploy tx; this script sends nothing
 *   from it.
 *
 * Env (all optional)
 *   RPC_URL             default: Aevum testnet
 *   DEMO_MNEMONIC_FILE  default: ~/.aevum-demo-mnemonic
 *   DRY_RUN=1           set: run every check and the gas budget, then stop before sending
 *   DEPLOY_COMMIT       record-deploy: the commit the contract was deployed from (default: HEAD).
 *                       Must have the same contracts/src as HEAD.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWalletClient,
  encodeFunctionData,
  formatEther,
  getAddress,
  http,
  parseEventLogs,
  type Address,
  type Hex,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { addressUrl, aevumTestnet, campaignAbi, campaignProfilesAbi, PROFILE_LIMITS, txUrl } from "@aevum-kit/aevum";
import { connect } from "./env";

// ------------------------------------------------------------------ config

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RECORD = resolve(ROOT, "deployments/aevum-testnet.json");
const BROADCAST = resolve(ROOT, "contracts/broadcast/DeployCampaignProfiles.s.sol/44005/run-latest.json");
const ARTIFACT = resolve(ROOT, "contracts/out/CampaignProfiles.sol/CampaignProfiles.json");
const DEPLOYER: Address = "0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617";
const MNEMONIC_FILE = process.env.DEMO_MNEMONIC_FILE ?? `${homedir()}/.aevum-demo-mnemonic`;
const BENEFICIARY_INDEX = 3;
/** Gas kept back for one later `withdraw` of campaign 3 (measured withdraw of campaign 1: 79,543). */
const WITHDRAW_GAS_RESERVE = 80_000n;
/** Margin on every gas estimate, in percent. */
const GAS_MARGIN = 130n;

interface ProfileInput {
  title: string;
  organizer: string;
  bio: string;
  link: string;
}

const PROFILES: Record<string, ProfileInput> = {
  "1": {
    title: "EverestOrBust: Spring 2027 Everest summit",
    organizer: "Bhari",
    bio:
      "Preparing for a spring 2027 attempt on Everest (8,849 m). The plan covers endurance training, " +
      "acclimatisation climbs, permits and logistics; the expedition has not happened yet. " +
      "This campaign is a testnet demonstration on QDay Aevum using test tokens (tUSD8). " +
      "It is not a live fundraise and pledges have no real-world value.",
    link: "https://github.com/BhariGowda",
  },
  "2": {
    title: "Demo campaign 2: the refund path",
    organizer: "SummitPay demo",
    bio:
      "Test campaign that shows the all-or-nothing refund path: it missed its 3 tUSD8 goal, so each " +
      "backer took back exactly what they pledged. Testnet demonstration with test tokens only, not a " +
      "real fundraise.",
    link: "https://github.com/BhariGowda/Summitpay-QDay",
  },
  "3": {
    title: "Demo campaign 3: a gasless pledge",
    organizer: "SummitPay demo",
    bio:
      "Test campaign used to check the web app's gasless pledge relay: the backer signed, a relayer " +
      "paid the gas, and the pledge met the 0.1 tUSD8 goal. Testnet demonstration with test tokens " +
      "only, not a real fundraise.",
    link: "https://github.com/BhariGowda/Summitpay-QDay",
  },
};

const { client, chain, rpcUrl } = await connect();
if (chain.id !== aevumTestnet.id) fail(`RPC is chain ${chain.id}, expected ${aevumTestnet.id}.`);

// ------------------------------------------------------------------ record

interface TxRecord {
  key: string;
  label: string;
  campaignId: string;
  hash: Hex;
  from: Address;
  block: string;
  gasUsed: string;
  explorer: string;
}
interface ProfilesRecord {
  name: "CampaignProfiles";
  network: string;
  chainId: number;
  address: Address;
  explorer: string;
  campaign: Address;
  campaignExplorer: string;
  constructorCampaign: Address;
  deployTx: Hex;
  deployTxExplorer: string;
  deployBlock: string;
  deployGasUsed: string;
  deployer: Address;
  deployCommit: string;
  deployCommitDirty: boolean;
  runtimeMatchesBuild: boolean;
  sourceVerifiedOnExplorer: false;
  note: string;
  beneficiary?: Address;
  profiledIds: string[];
  blockedIds: { id: string; reason: string }[];
  profiles: Record<string, ProfileInput & { updatedAt: string }>;
  transactions: TxRecord[];
}
interface Record_ {
  chainId: number;
  contract: { address: Address };
  campaignProfiles?: ProfilesRecord;
  [k: string]: unknown;
}

const load = (): Record_ => JSON.parse(readFileSync(RECORD, "utf8"));
const save = (rec: Record_) => writeFileSync(RECORD, JSON.stringify(rec, null, 2) + "\n");

// ------------------------------------------------------------------ helpers

function fail(msg: string): never {
  console.error(`\nSTOP: ${msg}`);
  process.exit(1);
}
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) fail(msg);
}
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

function castReceiptStatus(hash: Hex): string {
  const out = execFileSync("cast", ["receipt", hash, "--json", "--rpc-url", rpcUrl], { encoding: "utf8" });
  return String(JSON.parse(out).status);
}

/** Same rules as CampaignProfiles.setProfile, so a bad profile stops here and not on chain. */
function validate(p: ProfileInput): string | null {
  const len = (s: string) => new TextEncoder().encode(s).length;
  if (len(p.title) === 0) return "title is empty";
  if (len(p.title) > PROFILE_LIMITS.title) return `title is ${len(p.title)} bytes`;
  if (len(p.organizer) > PROFILE_LIMITS.organizer) return `organizer is ${len(p.organizer)} bytes`;
  if (len(p.bio) > PROFILE_LIMITS.bio) return `bio is ${len(p.bio)} bytes`;
  if (len(p.link) > PROFILE_LIMITS.link) return `link is ${len(p.link)} bytes`;
  if (p.link && !p.link.startsWith("https://") && !p.link.startsWith("http://")) return "link scheme";
  return null;
}

async function readProfile(address: Address, id: bigint) {
  return client.readContract({ address, abi: campaignProfilesAbi, functionName: "getProfile", args: [id] });
}

function sameProfile(a: ProfileInput, b: ProfileInput) {
  return a.title === b.title && a.organizer === b.organizer && a.bio === b.bio && a.link === b.link;
}

/** Deployed runtime equals the local build with the immutable Campaign address filled in. */
function runtimeMatchesBuild(onChain: Hex, campaign: Address): boolean {
  const art = JSON.parse(readFileSync(ARTIFACT, "utf8"));
  const code = (art.deployedBytecode.object as string).replace(/^0x/, "").split("");
  const refs = Object.values(art.deployedBytecode.immutableReferences ?? {}).flat() as { start: number; length: number }[];
  check(refs.length > 0, "artifact has no immutable references");
  const word = campaign.slice(2).toLowerCase().padStart(64, "0");
  for (const { start, length } of refs) {
    check(length === 32, "unexpected immutable length");
    code.splice(start * 2, 64, ...word.split(""));
  }
  return `0x${code.join("")}`.toLowerCase() === onChain.toLowerCase();
}

// ------------------------------------------------------------------ record-deploy

async function recordDeploy() {
  const rec = load();
  check(rec.chainId === 44005, `${RECORD} is for chain ${rec.chainId}`);
  check(!rec.campaignProfiles, `${RECORD} already has a CampaignProfiles record (${rec.campaignProfiles?.address}).`);
  const campaign = getAddress(rec.contract.address);

  check(existsSync(BROADCAST), `no forge broadcast file at ${BROADCAST}`);
  const run = JSON.parse(readFileSync(BROADCAST, "utf8"));
  const creates = run.transactions.filter((x: { transactionType: string }) => x.transactionType === "CREATE");
  check(creates.length === 1, `expected one CREATE in ${BROADCAST}, found ${creates.length}`);
  const hash = creates[0].hash as Hex;
  const ctorArg = getAddress(creates[0].arguments?.[0] ?? "0x0000000000000000000000000000000000000000");
  check(ctorArg === campaign, `constructor argument ${ctorArg} is not the recorded Campaign ${campaign}`);

  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
  check(receipt.status === "success", `deploy tx ${hash} has status ${receipt.status}`);
  check(castReceiptStatus(hash) === "0x1", `cast receipt for ${hash} is not status 1`);
  check(receipt.from.toLowerCase() === DEPLOYER.toLowerCase(), `deploy tx came from ${receipt.from}, not the deployer`);
  check(receipt.contractAddress, `deploy tx ${hash} created no contract`);
  const address = getAddress(receipt.contractAddress);

  const code = await client.getCode({ address });
  check(code && code.length > 2, `no code at ${address}`);
  const linked = await client.readContract({ address, abi: campaignProfilesAbi, functionName: "campaign" });
  check(getAddress(linked) === campaign, `campaign() is ${linked}, expected ${campaign}`);
  const matches = runtimeMatchesBuild(code, campaign);
  check(matches, "deployed runtime code differs from contracts/out. Run forge build at the deploy commit.");

  const commit = git("rev-parse", process.env.DEPLOY_COMMIT ?? "HEAD");
  check(
    git("diff", "--name-only", commit, "HEAD", "--", "contracts/src", "contracts/script/DeployCampaignProfiles.s.sol") === "",
    `contracts/src differs between ${commit} and HEAD`,
  );
  const deployTime = (await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp;
  const commitTime = BigInt(git("show", "-s", "--format=%ct", commit));
  check(commitTime <= deployTime, `commit ${commit} is newer than the deploy block`);

  rec.campaignProfiles = {
    name: "CampaignProfiles",
    network: aevumTestnet.name,
    chainId: chain.id,
    address,
    explorer: addressUrl(address),
    campaign,
    campaignExplorer: addressUrl(campaign),
    constructorCampaign: ctorArg,
    deployTx: hash,
    deployTxExplorer: txUrl(hash),
    deployBlock: receipt.blockNumber.toString(),
    deployGasUsed: receipt.gasUsed.toString(),
    deployer: DEPLOYER,
    deployCommit: commit,
    // `git status` showed a clean tree at deployCommit right before the broadcast.
    deployCommitDirty: false,
    runtimeMatchesBuild: matches,
    sourceVerifiedOnExplorer: false,
    note: "Explorer source verification is not available on Aevum testnet yet. Source: contracts/src/CampaignProfiles.sol at deployCommit. runtimeMatchesBuild compares the deployed runtime with a local solc 0.8.24 build, immutable filled in.",
    profiledIds: [],
    blockedIds: [],
    profiles: {},
    transactions: [],
  };
  save(rec);
  console.log(`CampaignProfiles ${address}`);
  console.log(`  deploy tx ${hash}, block ${receipt.blockNumber}, status 1, gas ${receipt.gasUsed}`);
  console.log(`  campaign() ${linked}, runtime matches local build: ${matches}`);
  console.log(`  commit ${commit}`);
  console.log(`  ${addressUrl(address)}`);
  console.log(`Wrote ${RECORD}`);
}

// ------------------------------------------------------------------ set

async function setProfiles() {
  const rec = load();
  const pr = rec.campaignProfiles;
  check(pr, `no CampaignProfiles record in ${RECORD}. Run record-deploy first.`);
  const campaign = getAddress(rec.contract.address);
  check(getAddress(pr.campaign) === campaign, "record's Campaign address does not match contract.address");
  const linked = await client.readContract({ address: pr.address, abi: campaignProfilesAbi, functionName: "campaign" });
  check(getAddress(linked) === campaign, `campaign() on chain is ${linked}`);

  check(existsSync(MNEMONIC_FILE), `mnemonic file ${MNEMONIC_FILE} not found`);
  const account = mnemonicToAccount(readFileSync(MNEMONIC_FILE, "utf8").trim(), { addressIndex: BENEFICIARY_INDEX });
  console.log(`signer: mnemonic index ${BENEFICIARY_INDEX} = ${account.address}`);
  pr.beneficiary = account.address;

  // ---- which ids can be profiled
  const count = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount" });
  const plan: { id: bigint; p: ProfileInput; data: Hex; gas: bigint }[] = [];
  const blocked: { id: string; reason: string }[] = [];
  for (const [idStr, p] of Object.entries(PROFILES)) {
    const id = BigInt(idStr);
    const bad = validate(p);
    check(!bad, `profile for #${idStr} is invalid: ${bad}`);
    if (id < 1n || id > count) {
      blocked.push({ id: idStr, reason: `does not exist (campaignCount is ${count})` });
      continue;
    }
    const c = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "getCampaign", args: [id] });
    if (c.beneficiary === "0x0000000000000000000000000000000000000000") {
      blocked.push({ id: idStr, reason: "getCampaign returns no beneficiary" });
      continue;
    }
    if (getAddress(c.beneficiary) !== account.address) {
      blocked.push({ id: idStr, reason: `beneficiary is ${c.beneficiary}, not the signing wallet` });
      continue;
    }
    const current = await readProfile(pr.address, id);
    if (sameProfile(current, p) && pr.profiledIds.includes(idStr)) {
      console.log(`#${idStr}: already set and recorded, skipping`);
      continue;
    }
    const data = encodeFunctionData({ abi: campaignProfilesAbi, functionName: "setProfile", args: [id, p.title, p.organizer, p.bio, p.link] });
    const est = await client.estimateGas({ account: account.address, to: pr.address, data });
    plan.push({ id, p, data, gas: (est * GAS_MARGIN) / 100n });
    console.log(`#${idStr}: beneficiary matches, estimate ${est} gas (limit ${(est * GAS_MARGIN) / 100n})`);
  }
  for (const b of blocked) console.log(`#${b.id}: BLOCKED, ${b.reason}`);
  pr.blockedIds = blocked;

  // ---- gas budget: every planned tx plus one later withdraw, all at the margin
  const gasPrice = await client.getGasPrice();
  const balance = await client.getBalance({ address: account.address });
  const txGas = plan.reduce((s, x) => s + x.gas, 0n);
  const need = (txGas + (WITHDRAW_GAS_RESERVE * GAS_MARGIN) / 100n) * gasPrice;
  console.log(`gas price ${gasPrice} wei; balance ${formatEther(balance)} tQDAY`);
  console.log(`worst case: profiles ${formatEther(txGas * gasPrice)} + withdraw reserve ${formatEther(((WITHDRAW_GAS_RESERVE * GAS_MARGIN) / 100n) * gasPrice)} = ${formatEther(need)} tQDAY`);
  check(balance >= need, `beneficiary is short by ${formatEther(need - balance)} tQDAY (has ${formatEther(balance)}, needs ${formatEther(need)}). Not funding it automatically.`);
  console.log(`after: at least ${formatEther(balance - txGas * gasPrice)} tQDAY left, withdraw needs ~${formatEther(WITHDRAW_GAS_RESERVE * gasPrice)}`);
  if (process.env.DRY_RUN) {
    console.log("\nDRY_RUN set: nothing sent, record unchanged.");
    return;
  }
  save(rec);

  // ---- send, one at a time, each confirmed and read back before the next
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
  for (const { id, p, data, gas } of plan) {
    const label = `Set profile of campaign #${id}: "${p.title}"`;
    console.log(`\n> ${label}`);
    const hash = await wallet.sendTransaction({ to: pr.address, data, gas, gasPrice, type: "legacy" });
    console.log(`  sent ${hash}`);
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000, pollingInterval: 1_500 });
    check(receipt.status === "success", `${label}: receipt status ${receipt.status} (${hash}). Profiles before this one are the last verified.`);
    const castStatus = castReceiptStatus(hash);
    check(castStatus === "0x1", `${label}: cast receipt status is "${castStatus}" (${hash})`);
    check(getAddress(receipt.from) === account.address, `${label}: sent from ${receipt.from}`);
    const [ev] = parseEventLogs({ abi: campaignProfilesAbi, eventName: "ProfileSet", logs: receipt.logs });
    check(ev && ev.args.id === id && getAddress(ev.args.beneficiary) === account.address, `${label}: no matching ProfileSet event`);

    const got = await readProfile(pr.address, id);
    for (const f of ["title", "organizer", "bio", "link"] as const) {
      check(got[f] === p[f], `${label}: ${f} reads back as ${JSON.stringify(got[f])}, expected ${JSON.stringify(p[f])} (${hash})`);
    }
    const ts = (await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp;
    check(got.updatedAt === ts, `${label}: updatedAt ${got.updatedAt} is not the block time ${ts}`);

    const idStr = id.toString();
    pr.transactions.push({
      key: `profile-${idStr}`,
      label,
      campaignId: idStr,
      hash,
      from: account.address,
      block: receipt.blockNumber.toString(),
      gasUsed: receipt.gasUsed.toString(),
      explorer: txUrl(hash),
    });
    pr.profiles[idStr] = { ...p, updatedAt: got.updatedAt.toString() };
    if (!pr.profiledIds.includes(idStr)) pr.profiledIds.push(idStr);
    save(rec);
    console.log(`  status 1 in block ${receipt.blockNumber}, gas ${receipt.gasUsed}, all four fields read back equal`);
    console.log(`  ${txUrl(hash)}`);
  }
  console.log(`\nbeneficiary balance now ${formatEther(await client.getBalance({ address: account.address }))} tQDAY`);
  console.log(`Wrote ${RECORD}`);
}

// ------------------------------------------------------------------ verify

async function verify() {
  const rec = load();
  const pr = rec.campaignProfiles;
  check(pr, `no CampaignProfiles record in ${RECORD}`);
  const code = await client.getCode({ address: pr.address });
  check(code && code.length > 2, `no code at ${pr.address}`);
  check(runtimeMatchesBuild(code, pr.campaign), "deployed runtime differs from the local build");
  const linked = await client.readContract({ address: pr.address, abi: campaignProfilesAbi, functionName: "campaign" });
  check(getAddress(linked) === getAddress(rec.contract.address), `campaign() is ${linked}`);
  check(castReceiptStatus(pr.deployTx) === "0x1", "deploy tx is not status 1");
  console.log(`deployment ok: ${pr.address}, campaign() ${linked}`);

  for (const t of pr.transactions) {
    const r = await client.getTransactionReceipt({ hash: t.hash });
    check(r.status === "success" && castReceiptStatus(t.hash) === "0x1", `${t.label}: not status 1`);
    check(r.blockNumber.toString() === t.block, `${t.label}: block ${r.blockNumber}, recorded ${t.block}`);
    console.log(`tx ok: ${t.label} (block ${t.block})`);
  }
  for (const id of pr.profiledIds) {
    const got = await readProfile(pr.address, BigInt(id));
    const want = pr.profiles[id];
    check(sameProfile(got, want), `#${id}: on-chain profile differs from the record`);
    const c = await client.readContract({ address: getAddress(rec.contract.address), abi: campaignAbi, functionName: "getCampaign", args: [BigInt(id)] });
    console.log(`profile ok: #${id} "${got.title}" by ${got.organizer || "(no organizer)"}, beneficiary ${c.beneficiary}`);
  }
  console.log("everything recorded checks out");
}

const cmd = process.argv[2];
if (cmd === "record-deploy") await recordDeploy();
else if (cmd === "set") await setProfiles();
else if (cmd === "verify") await verify();
else fail("usage: campaign-profiles record-deploy | set | verify");
