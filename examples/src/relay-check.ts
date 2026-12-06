/**
 * End-to-end check of the web app's gasless pledge relay (web/src/app/api/relay/pledge) on Aevum
 * testnet. Start the web app first (`pnpm dev`), then:
 *
 *   pnpm example relay-check
 *
 * What it does, all on the live testnet:
 *  1. Creates a small campaign from the deployer: goal 0.1 tUSD8, deadline 10 minutes out.
 *  2. Sends backer 2 (a wallet with no tQDAY) 0.1 tUSD8 if it holds less.
 *  3. Backer 2 signs ReceiveWithAuthorization over authorizationNonce(id, backer2, amount, salt).
 *  4. Posts it to the relay route, exactly as the browser does.
 *  5. Waits for the receipt (status 1 from viem and from `cast receipt`), checks the relayer sent
 *     it, the Pledged event credits backer 2, and backer 2 sent no transaction and spent no tQDAY.
 *  6. Four requests the route must refuse without sending anything: wrong chain, an ended
 *     campaign, a changed salt (so a different nonce) and an amount that doesn't match the signature.
 *  7. Replays the original request and expects a refusal.
 * The route allows 3 pledge requests per backer per minute, so the script pauses between steps.
 * CAMPAIGN_ID=<id> reuses an open 0.1 tUSD8 campaign from an interrupted run instead of creating one.
 * It prints a summary for docs/DEMO.md.
 *
 * Env (all optional)
 *   RELAY_URL               default: http://localhost:3000/api/relay/pledge
 *   RPC_URL                 default: Aevum testnet
 *   DEPLOYER_ACCOUNT        default: aevum-deployer
 *   DEPLOYER_PASSWORD_FILE  default: ~/.aevum-pw
 *   DEMO_MNEMONIC_FILE      default: ~/.aevum-demo-mnemonic (backer 2 = index 1, beneficiary = 3, relayer = 4)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatEther, formatUnits, getAbiItem, getAddress, keccak256, parseEther, parseEventLogs, parseUnits, toFunctionSelector, toHex, type Address, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { aevumTestnet, campaignAbi, erc20Abi, receiveWithAuthorizationTypes, TUSD8_ADDRESS, TUSD8_DECIMALS, tusd8Domain, txUrl } from "@aevum-kit/aevum";
import { connect } from "./env";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const record = JSON.parse(readFileSync(resolve(ROOT, "deployments/aevum-testnet.json"), "utf8"));
const CAMPAIGN: Address = getAddress(record.contract.address);
const DEPLOYER: Address = getAddress(record.wallets.deployer);
const RELAY_URL = process.env.RELAY_URL ?? "http://localhost:3000/api/relay/pledge";
const DEPLOYER_ACCOUNT = process.env.DEPLOYER_ACCOUNT ?? "aevum-deployer";
const DEPLOYER_PASSWORD_FILE = process.env.DEPLOYER_PASSWORD_FILE ?? `${homedir()}/.aevum-pw`;
const MNEMONIC_FILE = process.env.DEMO_MNEMONIC_FILE ?? `${homedir()}/.aevum-demo-mnemonic`;

const AMOUNT = parseUnits("0.1", TUSD8_DECIMALS);
const GOAL = AMOUNT;
const DEADLINE_SECONDS = 600n;
const RESERVE = { native: parseEther("0.5"), tusd8: parseUnits("1", TUSD8_DECIMALS) };

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}
function check(ok: unknown, msg: string): asserts ok {
  if (!ok) fail(msg);
}

const { client, chain, rpcUrl } = await connect();
check(chain.id === aevumTestnet.id, `RPC is chain ${chain.id}, expected ${aevumTestnet.id}`);
check(getAddress(await client.readContract({ address: CAMPAIGN, abi: campaignAbi, functionName: "token" })) === getAddress(TUSD8_ADDRESS), "Campaign.token() is not tUSD8");

const phrase = readFileSync(MNEMONIC_FILE, "utf8").trim();
const backer = mnemonicToAccount(phrase, { addressIndex: 1 });
const beneficiary = mnemonicToAccount(phrase, { addressIndex: 3 }).address;
const relayerAddress = mnemonicToAccount(phrase, { addressIndex: 4 }).address;
check(backer.address === getAddress(record.wallets.backer2), "mnemonic index 1 is not the recorded backer2");

/** Deployer transactions are signed by cast from the Foundry keystore; this script never sees the key. */
function castSend(to: Address, sig: string, args: string[]): Hex {
  const out = execFileSync(
    "cast",
    ["send", to, sig, ...args, "--account", DEPLOYER_ACCOUNT, "--password-file", DEPLOYER_PASSWORD_FILE, "--legacy", "--rpc-url", rpcUrl, "--json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const r = JSON.parse(out) as { transactionHash: Hex; status: string };
  check(r.status === "0x1", `cast send ${sig} status ${r.status}`);
  return r.transactionHash;
}
function castReceiptStatus(hash: Hex): string {
  return (JSON.parse(execFileSync("cast", ["receipt", hash, "--json", "--rpc-url", rpcUrl], { encoding: "utf8" })) as { status: string }).status;
}
async function confirmed(hash: Hex) {
  const r = await client.waitForTransactionReceipt({ hash });
  check(r.status === "success", `${hash} reverted`);
  check(castReceiptStatus(hash) === "0x1", `cast receipt ${hash} is not status 1`);
  return r;
}
async function post(body: Record<string, unknown>) {
  const res = await fetch(RELAY_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: (await res.json()) as { hash?: Hex; error?: string } };
}
const tusd8 = (a: Address) => client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] });

// ---- 0. relay is up, and it is the index-4 wallet
const status = (await (await fetch(`${RELAY_URL}?chainId=${chain.id}`)).json()) as { enabled: boolean; relayer: string | null };
check(status.enabled, `relay at ${RELAY_URL} says gasless is off`);
check(status.relayer && getAddress(status.relayer) === relayerAddress, `relay uses ${status.relayer}, expected mnemonic index 4 ${relayerAddress}`);
const relayerGasBefore = await client.getBalance({ address: relayerAddress });
const relayerNonceBefore = await client.getTransactionCount({ address: relayerAddress });
console.log(`relay ${RELAY_URL} up, relayer ${relayerAddress} (${formatEther(relayerGasBefore)} tQDAY)`);

// ---- deployer reserves must hold after this run
const [depNative, depTusd8, backerTusd8] = await Promise.all([client.getBalance({ address: DEPLOYER }), tusd8(DEPLOYER), tusd8(backer.address)]);
const topUp = backerTusd8 < AMOUNT ? AMOUNT - backerTusd8 : 0n;
check(depTusd8 - topUp >= RESERVE.tusd8, `deployer would drop below ${formatUnits(RESERVE.tusd8, 6)} tUSD8`);
check(depNative - parseEther("0.002") >= RESERVE.native, "deployer would drop below 0.5 tQDAY");

// ---- 1. a new campaign, or reuse one from an interrupted run (CAMPAIGN_ID=<id>)
let id: bigint;
let deadline: bigint;
let createTx: Hex | null = null;
let createBlock: bigint | null = null;
if (process.env.CAMPAIGN_ID) {
  id = BigInt(process.env.CAMPAIGN_ID);
  const c = await client.readContract({ address: CAMPAIGN, abi: campaignAbi, functionName: "getCampaign", args: [id] });
  const head = await client.getBlock();
  check(c.beneficiary !== "0x0000000000000000000000000000000000000000", `campaign #${id} does not exist`);
  check(c.goal === GOAL && c.deadline > head.timestamp + 120n, `campaign #${id} is not a 0.1 tUSD8 campaign with 2+ minutes left`);
  deadline = c.deadline;
  console.log(`reusing campaign #${id}, deadline ${deadline} (${new Date(Number(deadline) * 1000).toISOString()})`);
} else {
  const head = await client.getBlock();
  deadline = head.timestamp + DEADLINE_SECONDS;
  createTx = castSend(CAMPAIGN, "createCampaign(uint256,uint64,address)", [GOAL.toString(), deadline.toString(), beneficiary]);
  const createRcpt = await confirmed(createTx);
  createBlock = createRcpt.blockNumber;
  const [created] = parseEventLogs({ abi: campaignAbi, eventName: "CampaignCreated", logs: createRcpt.logs });
  check(created, "no CampaignCreated event");
  id = created.args.id;
  console.log(`created campaign #${id}: goal 0.1 tUSD8, deadline ${deadline} (${new Date(Number(deadline) * 1000).toISOString()}), tx ${createTx}`);
}

// ---- 2. backer 2 holds the amount
let fundTx: Hex | null = null;
if (topUp > 0n) {
  fundTx = castSend(TUSD8_ADDRESS, "transfer(address,uint256)", [backer.address, topUp.toString()]);
  await confirmed(fundTx);
  console.log(`sent backer2 ${formatUnits(topUp, 6)} tUSD8, tx ${fundTx}`);
}
const backerNonceBefore = await client.getTransactionCount({ address: backer.address });
const backerGasBefore = await client.getBalance({ address: backer.address });

// ---- 3. sign, exactly as the browser does
const salt = keccak256(toHex(crypto.getRandomValues(new Uint8Array(32))));
const nonce = await client.readContract({ address: CAMPAIGN, abi: campaignAbi, functionName: "authorizationNonce", args: [id, backer.address, AMOUNT, salt] });
const validAfter = 0n;
const validBefore = BigInt(Math.floor(Date.now() / 1000)) + 600n;
const signature = await backer.signTypedData({
  domain: tusd8Domain(chain.id, TUSD8_ADDRESS),
  types: receiveWithAuthorizationTypes,
  primaryType: "ReceiveWithAuthorization",
  message: { from: backer.address, to: CAMPAIGN, value: AMOUNT, validAfter, validBefore, nonce },
});
const body = {
  chainId: chain.id,
  id: id.toString(),
  from: backer.address,
  amount: AMOUNT.toString(),
  validAfter: validAfter.toString(),
  validBefore: validBefore.toString(),
  salt,
  signature,
};

// ---- 4. the real one. The route allows 3 pledge requests per backer per minute, and an earlier
//         run may have used them, so start with a clean window.
const pause = async () => {
  console.log("waiting 61 s for the per-backer rate limit window");
  await new Promise((r) => setTimeout(r, 61_000));
};
await pause();
const res = await post(body);
check(res.status === 200 && res.data.hash, `relay refused the valid pledge: ${res.status} ${res.data.error}`);
const pledgeTx = res.data.hash;
console.log(`relay accepted, tx ${pledgeTx}`);

// ---- 5. verify on chain
const rcpt = await confirmed(pledgeTx);
const tx = await client.getTransaction({ hash: pledgeTx });
check(getAddress(tx.from) === relayerAddress, `tx sent by ${tx.from}, not the relayer`);
check(tx.to && getAddress(tx.to) === CAMPAIGN, "tx not sent to Campaign");
check(tx.input.slice(0, 10) === toFunctionSelector(getAbiItem({ abi: campaignAbi, name: "pledgeWithAuthorization" })), "tx is not pledgeWithAuthorization");
const [pledged] = parseEventLogs({ abi: campaignAbi, eventName: "Pledged", logs: rcpt.logs });
check(pledged && pledged.args.id === id && getAddress(pledged.args.backer) === backer.address && pledged.args.amount === AMOUNT, "Pledged event does not credit backer2 with 0.1 on this campaign");
const pledgeOf = await client.readContract({ address: CAMPAIGN, abi: campaignAbi, functionName: "pledgeOf", args: [id, backer.address] });
check(pledgeOf === AMOUNT, `pledgeOf is ${pledgeOf}`);
const backerNonceAfter = await client.getTransactionCount({ address: backer.address });
const backerGasAfter = await client.getBalance({ address: backer.address });
check(backerNonceAfter === backerNonceBefore && backerGasAfter === backerGasBefore, "backer2 spent gas or sent a tx");
const relayerGasAfter = await client.getBalance({ address: relayerAddress });

// ---- 6. requests the route must refuse without sending anything
await pause();
const refusals: { what: string; status: number; error: string }[] = [];
for (const [what, b] of [
  ["wrong chain (chainId 1)", { ...body, chainId: 1 }],
  ["signature sent for campaign #1 (already ended)", { ...body, id: "1" }],
  ["salt changed, so the contract derives another nonce", { ...body, salt: keccak256(salt) }],
  ["amount changed to 0.05 tUSD8", { ...body, amount: parseUnits("0.05", 6).toString() }],
] as const) {
  const r = await post(b);
  check(r.status >= 400 && !r.data.hash, `relay accepted a bad request: ${what}`);
  refusals.push({ what, status: r.status, error: r.data.error ?? "" });
  console.log(`refused as expected: ${what} -> ${r.status} ${r.data.error}`);
}
check((await client.getTransactionCount({ address: relayerAddress })) === relayerNonceBefore + 1, "relayer sent a transaction for a refused request");

// ---- 7. replay
await pause();
const replay = await post(body);
check(replay.status >= 400 && !replay.data.hash, "relay accepted a replay");
console.log(`replay refused as expected -> ${replay.status} ${replay.data.error}`);

const [depNativeAfter, depTusd8After] = await Promise.all([client.getBalance({ address: DEPLOYER }), tusd8(DEPLOYER)]);
check(depNativeAfter >= RESERVE.native && depTusd8After >= RESERVE.tusd8, "deployer reserve breached");

console.log("\n---- summary ----");
console.log(
  JSON.stringify(
    {
      campaign: { id: id.toString(), goal: "0.1", deadline: deadline.toString(), deadlineIso: new Date(Number(deadline) * 1000).toISOString(), beneficiary, createTx, createBlock: createBlock?.toString() ?? null },
      fundTx,
      pledge: {
        tx: pledgeTx,
        explorer: txUrl(pledgeTx),
        block: rcpt.blockNumber.toString(),
        status: rcpt.status,
        castStatus: castReceiptStatus(pledgeTx),
        gasUsed: rcpt.gasUsed.toString(),
        from: tx.from,
        backer: backer.address,
        amount: "0.1",
        salt,
        nonce,
        backerNonce: backerNonceAfter,
        backerTqday: formatEther(backerGasAfter),
        relayerSpent: formatEther(relayerGasBefore - relayerGasAfter),
      },
      refusals,
      replay: { status: replay.status, error: replay.data.error },
      deployerAfter: { tQDAY: formatEther(depNativeAfter), tUSD8: formatUnits(depTusd8After, 6) },
    },
    null,
    2,
  ),
);
