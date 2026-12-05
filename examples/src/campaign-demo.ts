/**
 * Campaign demo on Aevum testnet: one campaign that reaches its goal and one that doesn't,
 * with every transaction confirmed over RPC and recorded in deployments/aevum-testnet.json.
 *
 *   pnpm example campaign-demo record-deploy   # after script/DeployCampaign.s.sol: check it, write the record
 *   pnpm example campaign-demo run             # fund wallets, run both campaigns, settle, verify
 *   pnpm example campaign-demo verify          # re-check every recorded tx and the accounting
 *
 * Wallets
 *   deployer      Foundry keystore. Its transactions go through `cast send --account`; this script
 *                 never sees the key or the password, it only passes the password file's path to cast.
 *   backer 1..3   indexes 0..2 of the demo mnemonic, beneficiary is index 3. The mnemonic is read
 *                 from DEMO_MNEMONIC_FILE at runtime and never printed or written anywhere.
 *
 * Env (all optional)
 *   RPC_URL                 default: Aevum testnet
 *   DEPLOYER_ACCOUNT        default: aevum-deployer
 *   DEPLOYER_PASSWORD_FILE  default: ~/.aevum-pw
 *   DEMO_MNEMONIC_FILE      default: ~/.aevum-demo-mnemonic
 *   RECORD                  default: deployments/aevum-testnet.json (relative to the repo root)
 *   DEADLINE_SECONDS        default: 600, how far out campaign deadlines are set
 *
 * Local dry run on `make fork` (chain 440050) only:
 *   DEPLOYER_MODE=unlocked  send deployer transactions with --unlocked (anvil impersonation)
 *   DEPLOY_TX=0x...         deploy tx hash, instead of reading forge's broadcast file
 *   FORK_WARP=1             jump the fork's clock past deadlines instead of waiting
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWalletClient,
  domainSeparator,
  encodeFunctionData,
  formatEther,
  formatUnits,
  getAbiItem,
  getAddress,
  http,
  keccak256,
  parseEther,
  parseEventLogs,
  parseSignature,
  parseUnits,
  toHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { mnemonicToAccount, type HDAccount } from "viem/accounts";
import {
  addressUrl,
  aevumFork,
  aevumTestnet,
  campaignAbi,
  eip3009Abi,
  erc20Abi,
  getLogsChunked,
  receiveWithAuthorizationTypes,
  TUSD8_ADDRESS,
  TUSD8_DECIMALS,
  tusd8Domain,
  txUrl,
} from "@aevum-kit/aevum";
import { connect } from "./env";

// ------------------------------------------------------------------ config

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RECORD = resolve(ROOT, process.env.RECORD ?? "deployments/aevum-testnet.json");
const DEPLOYER: Address = "0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617";
const DEPLOYER_ACCOUNT = process.env.DEPLOYER_ACCOUNT ?? "aevum-deployer";
const DEPLOYER_PASSWORD_FILE = process.env.DEPLOYER_PASSWORD_FILE ?? `${homedir()}/.aevum-pw`;
const MNEMONIC_FILE = process.env.DEMO_MNEMONIC_FILE ?? `${homedir()}/.aevum-demo-mnemonic`;
const DEADLINE_SECONDS = BigInt(process.env.DEADLINE_SECONDS ?? "600");
/** A pledge is not sent if the deadline is closer than this: it could land after it. */
const PLEDGE_CUTOFF = 60n;

const t = (s: string) => parseUnits(s, TUSD8_DECIMALS);
const PLAN = {
  gas: parseEther("0.02"),
  fund: { backer1: t("1"), backer2: t("0.5"), backer3: t("0.4") },
  A: { goal: t("1"), backer1: t("0.6"), backer2: t("0.5") },
  B: { goal: t("3"), backer1: t("0.4"), backer3: t("0.4") },
};
/** Deployer must keep at least this much at every point. */
const RESERVE = { native: parseEther("0.5"), tusd8: t("1") };

const { client, chain, rpcUrl } = await connect();
const isFork = chain.id === aevumFork.id;
if (chain.id !== aevumTestnet.id && !isFork) fail(`RPC is chain ${chain.id}, expected 44005 (or 440050 for make fork).`);
const deployerMode = process.env.DEPLOYER_MODE ?? "keystore";
if (deployerMode !== "keystore" && !(deployerMode === "unlocked" && isFork)) {
  fail("DEPLOYER_MODE=unlocked is only for make fork (chain 440050).");
}
const explorer = (kind: "tx" | "address", v: string) =>
  isFork ? null : kind === "tx" ? txUrl(v) : addressUrl(v);

// ------------------------------------------------------------------ record

interface TxRecord {
  key: string;
  label: string;
  hash: Hex;
  from: Address;
  block: string;
  gasUsed: string;
  explorer: string | null;
}
interface CampaignRecord {
  id: string;
  goal: string;
  deadline: string;
  deadlineIso: string;
  beneficiary: Address;
  [k: string]: unknown;
}
interface DemoRecord {
  network: string;
  chainId: number;
  explorer: string | null;
  token: { symbol: string; address: Address; decimals: number };
  contract?: {
    name: "Campaign";
    address: Address;
    explorer: string | null;
    deployTx: Hex;
    deployTxExplorer: string | null;
    deployBlock: string;
    deployCommit: string;
    deployCommitDirty: boolean;
    sourceVerifiedOnExplorer: false;
    note: string;
  };
  wallets?: Record<string, Address>;
  campaigns: { A?: CampaignRecord; B?: CampaignRecord };
  transactions: TxRecord[];
  pending?: { key: string; label: string; hash: Hex };
  final?: unknown;
}

function load(): DemoRecord {
  if (existsSync(RECORD)) return JSON.parse(readFileSync(RECORD, "utf8"));
  return {
    network: chain.name,
    chainId: chain.id,
    explorer: isFork ? null : aevumTestnet.blockExplorers.default.url,
    token: { symbol: "tUSD8", address: TUSD8_ADDRESS, decimals: TUSD8_DECIMALS },
    campaigns: {},
    transactions: [],
  };
}
function save(rec: DemoRecord) {
  mkdirSync(dirname(RECORD), { recursive: true });
  writeFileSync(RECORD, JSON.stringify(rec, null, 2) + "\n");
}

// ------------------------------------------------------------------ helpers

function fail(msg: string): never {
  console.error(`\nSTOP: ${msg}`);
  process.exit(1);
}
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) fail(msg);
}
const fmtT = (v: bigint) => formatUnits(v, TUSD8_DECIMALS);
const iso = (ts: bigint) => new Date(Number(ts) * 1000).toISOString();

async function latestTimestamp(): Promise<bigint> {
  return (await client.getBlock({ blockTag: "latest" })).timestamp;
}

/** `cast receipt <hash>`'s status field: "0x1" means success. */
function castReceiptStatus(hash: Hex): string {
  const out = execFileSync("cast", ["receipt", hash, "--json", "--rpc-url", rpcUrl], { encoding: "utf8" });
  return String(JSON.parse(out).status);
}

type Wallet = { name: string; address: Address; account?: HDAccount };

function loadWallets() {
  check(existsSync(MNEMONIC_FILE), `mnemonic file ${MNEMONIC_FILE} not found`);
  const phrase = readFileSync(MNEMONIC_FILE, "utf8").trim();
  const w = (name: string, i: number): Wallet => {
    const account = mnemonicToAccount(phrase, { addressIndex: i });
    return { name, address: account.address, account };
  };
  return {
    deployer: { name: "deployer", address: DEPLOYER } as Wallet,
    backer1: w("backer1", 0),
    backer2: w("backer2", 1),
    backer3: w("backer3", 2),
    beneficiary: w("beneficiary", 3),
  };
}

async function tusd8Of(a: Address, blockNumber?: bigint) {
  return client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a], blockNumber });
}

/**
 * Sends one transaction and returns its hash. Simulates and estimates first, so a call that would
 * revert stops here instead of on chain. Deployer transactions are signed by cast from the keystore.
 */
async function send(from: Wallet, to: Address, data: Hex | undefined, value: bigint): Promise<Hex> {
  await client.call({ account: from.address, to, data, value });
  const gas = ((await client.estimateGas({ account: from.address, to, data, value })) * 13n) / 10n;
  const gasPrice = await client.getGasPrice();

  if (from.address === DEPLOYER) {
    const native = await client.getBalance({ address: DEPLOYER });
    check(
      native - value - gas * gasPrice >= RESERVE.native,
      `deployer would drop below the ${formatEther(RESERVE.native)} tQDAY reserve`,
    );
    const args = ["send", to, "--rpc-url", rpcUrl, "--legacy", "--async", "--gas-limit", gas.toString()];
    if (data) args.push("--data", data);
    if (value > 0n) args.push("--value", value.toString());
    if (deployerMode === "keystore") args.push("--account", DEPLOYER_ACCOUNT, "--password-file", DEPLOYER_PASSWORD_FILE);
    else args.push("--unlocked", "--from", DEPLOYER);
    const out = execFileSync("cast", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
    const hash = out.split(/\s+/).find((s) => /^0x[0-9a-fA-F]{64}$/.test(s));
    check(hash, `cast send returned no transaction hash`);
    return hash as Hex;
  }

  check(from.account, `${from.name} has no signer`);
  const wallet = createWalletClient({ account: from.account, chain, transport: http(rpcUrl) });
  return wallet.sendTransaction({ to, data, value, gas, gasPrice, type: "legacy" });
}

interface Snapshot {
  tusd8: Record<string, bigint>;
  native: Record<string, bigint>;
}
async function snapshot(addrs: Record<string, Address>, blockNumber: bigint): Promise<Snapshot> {
  const s: Snapshot = { tusd8: {}, native: {} };
  for (const [name, a] of Object.entries(addrs)) {
    s.tusd8[name] = await tusd8Of(a, blockNumber);
    s.native[name] = await client.getBalance({ address: a, blockNumber });
  }
  return s;
}

/**
 * One recorded step: send, wait for the receipt, require status 1 from viem AND `cast receipt`,
 * check the exact tUSD8 movement (every other tracked balance must not move) and the step's own
 * state checks, and only then record the hash. Any mismatch stops the run.
 */
async function step(
  rec: DemoRecord,
  tracked: Record<string, Address>,
  key: string,
  label: string,
  from: Wallet,
  tx: { to: Address; data?: Hex; value?: bigint },
  expect: {
    tusd8?: Record<string, bigint>;
    native?: Record<string, bigint>;
    after?: (receipt: TransactionReceipt) => Promise<void>;
  },
): Promise<TransactionReceipt | null> {
  if (rec.transactions.some((x) => x.key === key)) {
    console.log(`  done already: ${label}`);
    return null;
  }
  console.log(`\n> ${label}  (from ${from.name} ${from.address})`);
  const hash = await send(from, tx.to, tx.data, tx.value ?? 0n);
  rec.pending = { key, label, hash };
  save(rec);
  console.log(`  sent ${hash}`);

  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000, pollingInterval: 1_500 });
  check(receipt.status === "success", `${label}: receipt status ${receipt.status} (${hash}). Last good step is the one before.`);
  const castStatus = castReceiptStatus(hash);
  check(castStatus === "0x1", `${label}: cast receipt status is "${castStatus}" (${hash})`);
  check(receipt.from.toLowerCase() === from.address.toLowerCase(), `${label}: sent from ${receipt.from}, expected ${from.address}`);

  const before = await snapshot(tracked, receipt.blockNumber - 1n);
  const after = await snapshot(tracked, receipt.blockNumber);
  for (const name of Object.keys(tracked)) {
    const want = expect.tusd8?.[name] ?? 0n;
    const got = after.tusd8[name] - before.tusd8[name];
    check(got === want, `${label}: ${name} tUSD8 moved by ${fmtT(got)}, expected ${fmtT(want)} (${hash})`);
  }
  for (const [name, want] of Object.entries(expect.native ?? {})) {
    const got = after.native[name] - before.native[name];
    check(got === want, `${label}: ${name} tQDAY moved by ${formatEther(got)}, expected ${formatEther(want)} (${hash})`);
  }
  await expect.after?.(receipt);

  rec.transactions.push({
    key,
    label,
    hash,
    from: from.address,
    block: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    explorer: explorer("tx", hash),
  });
  delete rec.pending;
  save(rec);
  console.log(`  status 1 in block ${receipt.blockNumber}, gas ${receipt.gasUsed}${isFork ? "" : `  ${txUrl(hash)}`}`);
  return receipt;
}

// ------------------------------------------------------------------ record-deploy

async function recordDeploy() {
  const rec = load();
  check(!rec.contract, `${RECORD} already has a deployment (${rec.contract?.address}). Move it aside to record a new one.`);

  let hash = process.env.DEPLOY_TX as Hex | undefined;
  if (!hash) {
    const file = resolve(ROOT, `contracts/broadcast/DeployCampaign.s.sol/${chain.id}/run-latest.json`);
    check(existsSync(file), `no forge broadcast file at ${file}`);
    const run = JSON.parse(readFileSync(file, "utf8"));
    const creates = run.transactions.filter((x: { transactionType: string }) => x.transactionType === "CREATE");
    check(creates.length === 1, `expected one CREATE in ${file}, found ${creates.length}`);
    hash = creates[0].hash as Hex;
  }

  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
  check(receipt.status === "success", `deploy tx ${hash} has status ${receipt.status}`);
  check(castReceiptStatus(hash) === "0x1", `cast receipt for ${hash} is not status 1`);
  check(receipt.from.toLowerCase() === DEPLOYER.toLowerCase(), `deploy tx came from ${receipt.from}, not the deployer`);
  check(receipt.contractAddress, `deploy tx ${hash} created no contract`);
  const address = getAddress(receipt.contractAddress);

  const code = await client.getCode({ address });
  check(code && code.length > 2, `no code at ${address}`);
  const token = await client.readContract({ address, abi: campaignAbi, functionName: "token" });
  check(token.toLowerCase() === TUSD8_ADDRESS.toLowerCase(), `token() is ${token}, expected tUSD8 ${TUSD8_ADDRESS}`);
  const count = await client.readContract({ address, abi: campaignAbi, functionName: "campaignCount" });

  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: ROOT, encoding: "utf8" }).trim() !== "";

  rec.contract = {
    name: "Campaign",
    address,
    explorer: explorer("address", address),
    deployTx: hash,
    deployTxExplorer: explorer("tx", hash),
    deployBlock: receipt.blockNumber.toString(),
    deployCommit: commit,
    deployCommitDirty: dirty,
    sourceVerifiedOnExplorer: false,
    note: "Explorer source verification is not available on Aevum testnet yet. Source: contracts/src/Campaign.sol at deployCommit.",
  };
  save(rec);
  console.log(`Campaign ${address}`);
  console.log(`  deploy tx ${hash}, block ${receipt.blockNumber}, status 1, gas ${receipt.gasUsed}`);
  console.log(`  token() ${token}  campaignCount ${count}`);
  console.log(`  commit ${commit}${dirty ? " (tracked files modified!)" : ""}`);
  if (!isFork) console.log(`  ${addressUrl(address)}`);
  console.log(`Wrote ${RECORD}`);
}

// ------------------------------------------------------------------ run

async function run() {
  const rec = load();
  check(rec.contract, `no deployment in ${RECORD}. Run record-deploy first.`);
  check(rec.chainId === chain.id, `${RECORD} is for chain ${rec.chainId}, RPC is ${chain.id}`);
  const campaign = rec.contract.address;
  const W = loadWallets();

  if (rec.pending) {
    const r = await client.getTransactionReceipt({ hash: rec.pending.hash }).catch(() => null);
    fail(
      `an unrecorded transaction is pending from an earlier run: "${rec.pending.label}" ${rec.pending.hash} ` +
        `(receipt: ${r ? r.status : "none yet"}). Check it by hand before going on.`,
    );
  }

  const wallets = {
    deployer: W.deployer.address,
    backer1: W.backer1.address,
    backer2: W.backer2.address,
    backer3: W.backer3.address,
    beneficiary: W.beneficiary.address,
  };
  if (rec.wallets) {
    for (const [k, v] of Object.entries(wallets)) check(rec.wallets[k] === v, `wallet ${k} differs from the record`);
  }
  rec.wallets = wallets;
  save(rec);
  const tracked = { ...wallets, contract: campaign };

  // EIP-712 domain the backer signs must be the token's own.
  const onchainDomain = await client.readContract({
    address: TUSD8_ADDRESS,
    abi: [{ type: "function", name: "DOMAIN_SEPARATOR", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] }],
    functionName: "DOMAIN_SEPARATOR",
  });
  check(
    domainSeparator({ domain: tusd8Domain(chain.id, TUSD8_ADDRESS) }) === onchainDomain,
    "tUSD8 DOMAIN_SEPARATOR does not match the kit's domain for this chain",
  );

  const tx = (functionName: string, args: readonly unknown[]) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ({ to: campaign, data: encodeFunctionData({ abi: campaignAbi, functionName, args } as any) });
  const erc20 = (functionName: "transfer" | "approve", args: readonly [Address, bigint]) =>
    ({ to: TUSD8_ADDRESS, data: encodeFunctionData({ abi: erc20Abi, functionName, args }) });
  const readC = <T>(functionName: string, args: readonly unknown[], blockNumber?: bigint) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client.readContract({ address: campaign, abi: campaignAbi, functionName, args, blockNumber } as any) as Promise<T>;
  type Info = { beneficiary: Address; deadline: bigint; withdrawn: boolean; goal: bigint; pledged: bigint };

  // ---- funding
  console.log("\n== Funding");
  for (const who of ["backer1", "backer3", "beneficiary"] as const) {
    await step(rec, tracked, `gas-${who}`, `Send ${who} ${formatEther(PLAN.gas)} tQDAY for gas`, W.deployer,
      { to: W[who].address, value: PLAN.gas }, { native: { [who]: PLAN.gas } });
  }
  for (const who of ["backer1", "backer2", "backer3"] as const) {
    const amt = PLAN.fund[who];
    await step(rec, tracked, `tusd8-${who}`, `Send ${who} ${fmtT(amt)} tUSD8`, W.deployer,
      erc20("transfer", [W[who].address, amt]), {
        tusd8: { deployer: -amt, [who]: amt },
        after: async () => {
          check((await tusd8Of(DEPLOYER)) >= RESERVE.tusd8, "deployer tUSD8 is below the 1 tUSD8 reserve");
        },
      });
  }

  // ---- campaigns
  async function create(name: "A" | "B", goal: bigint) {
    const deadline = (await latestTimestamp()) + DEADLINE_SECONDS;
    await step(rec, tracked, `create-${name}`, `Create campaign ${name}: goal ${fmtT(goal)} tUSD8, deadline ${iso(deadline)}`,
      W.deployer, tx("createCampaign", [goal, deadline, W.beneficiary.address]), {
        after: async (r) => {
          const [ev] = parseEventLogs({ abi: campaignAbi, eventName: "CampaignCreated", logs: r.logs });
          check(ev && ev.address.toLowerCase() === campaign.toLowerCase(), `no CampaignCreated from ${campaign}`);
          const id = ev.args.id;
          const c = await readC<Info>("getCampaign", [id], r.blockNumber);
          check(c.goal === goal && c.deadline === deadline && c.beneficiary === W.beneficiary.address && c.pledged === 0n && !c.withdrawn,
            `campaign ${name} terms on chain differ from what was sent`);
          rec.campaigns[name] = {
            id: id.toString(),
            goal: goal.toString(),
            goalTusd8: fmtT(goal),
            deadline: deadline.toString(),
            deadlineIso: iso(deadline),
            beneficiary: W.beneficiary.address,
            createTx: r.transactionHash,
          };
        },
      });
    const c = rec.campaigns[name];
    check(c, `campaign ${name} is not recorded`);
    return { id: BigInt(c.id), deadline: BigInt(c.deadline) };
  }

  async function beforeDeadline(name: string, deadline: bigint) {
    const now = await latestTimestamp();
    check(now + PLEDGE_CUTOFF < deadline, `campaign ${name} deadline ${iso(deadline)} is too close (chain time ${iso(now)}); not pledging`);
  }

  async function pledge(name: "A" | "B", id: bigint, deadline: bigint, who: "backer1" | "backer3", amount: bigint) {
    const key = `pledge-${name}-${who}`;
    if (rec.transactions.some((x) => x.key === key)) return void console.log(`  done already: ${who} pledge to ${name}`);
    await beforeDeadline(name, deadline);
    await step(rec, tracked, `approve-${name}-${who}`, `${who} approves ${fmtT(amount)} tUSD8 to Campaign`, W[who],
      erc20("approve", [campaign, amount]), {
        after: async (r) => {
          const a = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "allowance", args: [W[who].address, campaign], blockNumber: r.blockNumber });
          check(a === amount, `allowance is ${fmtT(a)}, expected ${fmtT(amount)}`);
        },
      });
    await beforeDeadline(name, deadline);
    await step(rec, tracked, key, `${who} pledges ${fmtT(amount)} tUSD8 to campaign ${name} (#${id})`, W[who],
      tx("pledge", [id, amount]), {
        tusd8: { [who]: -amount, contract: amount },
        after: (r) => pledgeChecks(id, W[who].address, amount, r),
      });
  }

  async function pledgeChecks(id: bigint, backer: Address, amount: bigint, r: TransactionReceipt) {
    const [p0, p1] = await Promise.all([
      readC<bigint>("pledgeOf", [id, backer], r.blockNumber - 1n),
      readC<bigint>("pledgeOf", [id, backer], r.blockNumber),
    ]);
    const [c0, c1] = await Promise.all([readC<Info>("getCampaign", [id], r.blockNumber - 1n), readC<Info>("getCampaign", [id], r.blockNumber)]);
    check(p1 - p0 === amount, `pledgeOf moved by ${fmtT(p1 - p0)}, expected ${fmtT(amount)}`);
    check(c1.pledged - c0.pledged === amount, `campaign total moved by ${fmtT(c1.pledged - c0.pledged)}, expected ${fmtT(amount)}`);
    const [ev] = parseEventLogs({ abi: campaignAbi, eventName: "Pledged", logs: r.logs });
    check(ev && ev.args.id === id && ev.args.backer === backer && ev.args.amount === amount, "Pledged event does not match");
  }

  console.log("\n== Campaigns");
  const A = await create("A", PLAN.A.goal);
  const B = await create("B", PLAN.B.goal);

  console.log("\n== Campaign A pledges");
  await pledge("A", A.id, A.deadline, "backer1", PLAN.A.backer1);

  // backer 2: signs off chain, the deployer relays. backer 2 sends nothing.
  const relayKey = "pledge-A-backer2-gasless";
  if (!rec.transactions.some((x) => x.key === relayKey)) {
    await beforeDeadline("A", A.deadline);
    const amount = PLAN.A.backer2;
    const b2 = W.backer2;
    const salt = keccak256(toHex(`summitpay-demo:A:${A.id}:backer2:${Date.now()}`));
    const nonce = await readC<Hex>("authorizationNonce", [A.id, b2.address, amount, salt]);
    const used = await client.readContract({ address: TUSD8_ADDRESS, abi: eip3009Abi, functionName: "authorizationState", args: [b2.address, nonce] });
    check(!used, "authorization nonce already used");
    const validAfter = 0n;
    const validBefore = (await latestTimestamp()) + 900n;
    const signature = await b2.account!.signTypedData({
      domain: tusd8Domain(chain.id, TUSD8_ADDRESS),
      types: receiveWithAuthorizationTypes,
      primaryType: "ReceiveWithAuthorization",
      message: { from: b2.address, to: campaign, value: amount, validAfter, validBefore, nonce },
    });
    const { v, r, s, yParity } = parseSignature(signature);
    const vNum = v !== undefined ? Number(v) : 27 + (yParity ?? 0);
    console.log(`\n  backer2 signed ReceiveWithAuthorization for ${fmtT(amount)} tUSD8 off chain (nonce ${nonce})`);
    const b2NonceBefore = await client.getTransactionCount({ address: b2.address });
    await step(rec, tracked, relayKey, `Deployer relays backer2's signed ${fmtT(amount)} tUSD8 pledge to campaign A (#${A.id})`, W.deployer,
      tx("pledgeWithAuthorization", [A.id, b2.address, amount, validAfter, validBefore, salt, vNum, r, s]), {
        tusd8: { backer2: -amount, contract: amount },
        native: { backer2: 0n },
        after: async (rc) => {
          await pledgeChecks(A.id, b2.address, amount, rc);
          check(await client.readContract({ address: TUSD8_ADDRESS, abi: eip3009Abi, functionName: "authorizationState", args: [b2.address, nonce], blockNumber: rc.blockNumber }),
            "authorization not marked used on tUSD8");
          check((await client.getTransactionCount({ address: b2.address })) === b2NonceBefore, "backer2 sent a transaction");
          rec.campaigns.A!.gasless = { backer: b2.address, amount: amount.toString(), salt, authorizationNonce: nonce, validAfter: "0", validBefore: validBefore.toString(), relayer: DEPLOYER };
        },
      });
  }

  console.log("\n== Campaign B pledges");
  await pledge("B", B.id, B.deadline, "backer1", PLAN.B.backer1);
  await pledge("B", B.id, B.deadline, "backer3", PLAN.B.backer3);

  // ---- deadlines
  async function waitPast(name: string, deadline: bigint) {
    for (;;) {
      const now = await latestTimestamp();
      if (now >= deadline) return void console.log(`  campaign ${name}: chain time ${iso(now)} >= deadline ${iso(deadline)}`);
      if (isFork && process.env.FORK_WARP === "1") {
        await client.request({ method: "evm_increaseTime" as never, params: [Number(deadline - now + 1n)] as never });
        await client.request({ method: "evm_mine" as never, params: [] as never });
        continue;
      }
      process.stdout.write(`\r  waiting for campaign ${name} deadline ${iso(deadline)}: ${deadline - now}s left   `);
      await new Promise((res) => setTimeout(res, Math.min(15_000, Number(deadline - now) * 1000 + 2_000)));
    }
  }
  console.log("\n== Waiting for deadlines");
  await waitPast("A", A.deadline);
  await waitPast("B", B.deadline);

  // ---- settle
  console.log("\n== Settlement");
  const aInfo = await readC<Info>("getCampaign", [A.id]);
  check(await readC<boolean>("isSuccessful", [A.id]), `campaign A is not successful (pledged ${fmtT(aInfo.pledged)})`);
  check(!(await readC<boolean>("isSuccessful", [B.id])), "campaign B reads as successful");
  await step(rec, tracked, "withdraw-A", `Beneficiary withdraws ${fmtT(aInfo.pledged)} tUSD8 from campaign A (#${A.id})`, W.beneficiary,
    tx("withdraw", [A.id]), {
      tusd8: { beneficiary: aInfo.pledged, contract: -aInfo.pledged },
      after: async (r) => {
        const c = await readC<Info>("getCampaign", [A.id], r.blockNumber);
        check(c.withdrawn, "campaign A not marked withdrawn");
        const [ev] = parseEventLogs({ abi: campaignAbi, eventName: "Withdrawn", logs: r.logs });
        check(ev && ev.args.amount === aInfo.pledged, "Withdrawn event does not match");
      },
    });
  for (const who of ["backer1", "backer3"] as const) {
    const key = `refund-B-${who}`;
    if (rec.transactions.some((x) => x.key === key)) continue;
    const owed = await readC<bigint>("pledgeOf", [B.id, W[who].address]);
    check(owed === PLAN.B[who], `${who} has ${fmtT(owed)} pledged to B, expected ${fmtT(PLAN.B[who])}`);
    await step(rec, tracked, key, `${who} takes a refund of ${fmtT(owed)} tUSD8 from campaign B (#${B.id})`, W[who],
      tx("refund", [B.id]), {
        tusd8: { [who]: owed, contract: -owed },
        after: async (r) => {
          check((await readC<bigint>("pledgeOf", [B.id, W[who].address], r.blockNumber)) === 0n, "pledge not cleared after refund");
          const [ev] = parseEventLogs({ abi: campaignAbi, eventName: "Refunded", logs: r.logs });
          check(ev && ev.args.amount === owed && ev.args.backer === W[who].address, "Refunded event does not match");
        },
      });
  }

  await verify();
}

// ------------------------------------------------------------------ verify

async function verify() {
  const rec = load();
  check(rec.contract, "no deployment recorded");
  const campaign = rec.contract.address;
  console.log("\n== Verification");

  for (const h of [rec.contract.deployTx, ...rec.transactions.map((x) => x.hash)]) {
    const s = castReceiptStatus(h);
    check(s === "0x1", `cast receipt ${h}: status "${s}"`);
  }
  console.log(`  ${rec.transactions.length + 1} recorded transactions, all status 1 (cast receipt)`);

  const head = await client.getBlockNumber();
  const now = (await client.getBlock({ blockNumber: head })).timestamp;
  const from = BigInt(rec.contract.deployBlock);
  type AmountLog = { args: { id?: bigint; amount?: bigint } };
  const logs = async (name: "Pledged" | "Withdrawn" | "Refunded"): Promise<AmountLog[]> =>
    (await getLogsChunked(client, {
      address: campaign,
      event: getAbiItem({ abi: campaignAbi, name }),
      fromBlock: from,
      toBlock: head,
    })) as unknown as AmountLog[];
  const [pledged, withdrawn, refunded] = [await logs("Pledged"), await logs("Withdrawn"), await logs("Refunded")];
  const sum = (xs: { args: { amount?: bigint } }[]) => xs.reduce((a, x) => a + (x.args.amount ?? 0n), 0n);

  const count = (await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount", blockNumber: head })) as bigint;
  let liabilities = 0n;
  const perCampaign: Record<string, unknown> = {};
  for (let id = 1n; id <= count; id++) {
    const c = (await client.readContract({ address: campaign, abi: campaignAbi, functionName: "getCampaign", args: [id], blockNumber: head })) as {
      beneficiary: Address; deadline: bigint; withdrawn: boolean; goal: bigint; pledged: bigint;
    };
    const refundedHere = sum(refunded.filter((x) => x.args.id === id));
    const pledgedHere = sum(pledged.filter((x) => x.args.id === id));
    check(pledgedHere === c.pledged, `campaign ${id}: Pledged events sum ${fmtT(pledgedHere)} but pledged is ${fmtT(c.pledged)}`);
    const ended = now >= c.deadline;
    const outcome = !ended ? "open" : c.pledged >= c.goal ? "successful" : "failed";
    const owed = outcome === "open" ? c.pledged : outcome === "successful" ? (c.withdrawn ? 0n : c.pledged) : c.pledged - refundedHere;
    liabilities += owed;
    perCampaign[id.toString()] = {
      goal: fmtT(c.goal), deadline: c.deadline.toString(), deadlineIso: iso(c.deadline), beneficiary: c.beneficiary,
      pledged: fmtT(c.pledged), withdrawn: c.withdrawn, refunded: fmtT(refundedHere), outcome, outstanding: fmtT(owed),
    };
  }

  const totalPledged = sum(pledged);
  const totalWithdrawn = sum(withdrawn);
  const totalRefunded = sum(refunded);
  const balance = await tusd8Of(campaign, head);
  check(totalPledged - totalWithdrawn - totalRefunded === liabilities,
    `pledges - withdrawals - refunds = ${fmtT(totalPledged - totalWithdrawn - totalRefunded)} but per-campaign liabilities are ${fmtT(liabilities)}`);
  check(balance >= liabilities, `contract holds ${fmtT(balance)} tUSD8 but owes ${fmtT(liabilities)}`);

  const wallets: Record<string, { address: Address; tQDAY: string; tUSD8: string; nonce: number }> = {};
  for (const [k, a] of Object.entries(rec.wallets ?? {})) {
    wallets[k] = {
      address: a,
      tQDAY: formatEther(await client.getBalance({ address: a, blockNumber: head })),
      tUSD8: fmtT(await tusd8Of(a, head)),
      nonce: await client.getTransactionCount({ address: a, blockNumber: head }),
    };
  }
  if (rec.wallets) {
    check((await client.getBalance({ address: DEPLOYER, blockNumber: head })) >= RESERVE.native, "deployer below the tQDAY reserve");
    check((await tusd8Of(DEPLOYER, head)) >= RESERVE.tusd8, "deployer below the tUSD8 reserve");
  }

  rec.final = {
    checkedAtBlock: head.toString(),
    checkedAtIso: iso(now),
    globalCounters: "none: Campaign.sol has no global totals, so these are summed from events and per-campaign state",
    campaignCount: count.toString(),
    campaigns: perCampaign,
    accounting: {
      totalPledged: fmtT(totalPledged),
      totalWithdrawnByBeneficiaries: fmtT(totalWithdrawn),
      totalRefunded: fmtT(totalRefunded),
      outstandingLiabilities: fmtT(liabilities),
      contractTokenBalance: fmtT(balance),
      surplus: fmtT(balance - liabilities),
    },
    wallets,
  };
  save(rec);
  console.log(JSON.stringify(rec.final, null, 2));
}

// ------------------------------------------------------------------ main

const cmd = process.argv[2];
if (cmd === "record-deploy") await recordDeploy();
else if (cmd === "run") await run();
else if (cmd === "verify") await verify();
else fail("usage: campaign-demo record-deploy | run | verify");
