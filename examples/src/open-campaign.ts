/**
 * One open campaign for judges to try a pledge: create it as the beneficiary (demo mnemonic index 3),
 * set its profile, confirm both transactions (status 1 from viem and from cast) and read the state
 * back. Prints what to record; writes nothing.
 *
 *   DRY_RUN=1 pnpm example open-campaign   # every check and the gas budget, nothing sent
 *   pnpm example open-campaign
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createWalletClient, encodeFunctionData, formatEther, formatUnits, getAddress, http, parseEventLogs, parseUnits, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { aevumTestnet, campaignAbi, campaignProfilesAbi, PROFILE_LIMITS, TUSD8_DECIMALS, txUrl } from "@aevum-kit/aevum";
import record from "../../deployments/aevum-testnet.json" with { type: "json" };
import { connect } from "./env";

const MNEMONIC_FILE = process.env.DEMO_MNEMONIC_FILE ?? `${homedir()}/.aevum-demo-mnemonic`;
const BENEFICIARY_INDEX = 3;
const GOAL = parseUnits("5", TUSD8_DECIMALS);
const DEADLINE = 1799539200n; // 2027-01-10 00:00:00 UTC
const EXPECTED_ID = 5n;
/** setProfile estimate is only possible once the campaign exists; #4's took 332,707 gas. */
const PROFILE_GAS_BUDGET = 800_000n;
/** Kept back for the later withdraw of campaign #4 (measured withdraw: 62,443). */
const WITHDRAW_GAS_RESERVE = 80_000n;
const GAS_MARGIN = 130n;
const PROFILE = {
  title: "SummitPay: try a pledge (testnet)",
  organizer: "SummitPay demo",
  bio:
    "An open testnet campaign for anyone who wants to try SummitPay. Pledge in standard mode (approve, " +
    "then pledge, you pay gas) or gasless mode (sign once, a relayer pays gas) using tUSD8 from the QDay " +
    "faucet. Test tokens only, no real funds. If the 5 tUSD8 goal is missed by the deadline, every " +
    "backer can take their pledge back.",
  link: "https://github.com/BhariGowda/Summitpay-QDay",
};

function fail(msg: string): never {
  console.error(`\nSTOP: ${msg}`);
  process.exit(1);
}
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) fail(msg);
}

const { client, chain, rpcUrl } = await connect();
check(chain.id === aevumTestnet.id, `RPC is chain ${chain.id}, expected ${aevumTestnet.id}`);
const castStatus = (hash: Hex) =>
  String(JSON.parse(execFileSync("cast", ["receipt", hash, "--json", "--rpc-url", rpcUrl], { encoding: "utf8" })).status);

const campaign = getAddress(record.contract.address);
const profiles = getAddress(record.campaignProfiles.address);
check(existsSync(MNEMONIC_FILE), `mnemonic file ${MNEMONIC_FILE} not found`);
const account = mnemonicToAccount(readFileSync(MNEMONIC_FILE, "utf8").trim(), { addressIndex: BENEFICIARY_INDEX });
check(account.address === getAddress(record.wallets.beneficiary), `index 3 is ${account.address}, not the recorded beneficiary`);
console.log(`beneficiary ${account.address}`);

// ---- preflight
const len = (s: string) => new TextEncoder().encode(s).length;
check(len(PROFILE.title) > 0 && len(PROFILE.title) <= PROFILE_LIMITS.title, `title is ${len(PROFILE.title)} bytes`);
check(len(PROFILE.organizer) <= PROFILE_LIMITS.organizer, "organizer too long");
check(len(PROFILE.bio) <= PROFILE_LIMITS.bio, `bio is ${len(PROFILE.bio)} bytes`);
check(len(PROFILE.link) <= PROFILE_LIMITS.link, "link too long");
const count = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount" });
// RESUME_CREATE_TX=0x...: #5 was already created by this script; check it and only set the profile.
const resume = process.env.RESUME_CREATE_TX as Hex | undefined;
check(count === (resume ? EXPECTED_ID : EXPECTED_ID - 1n), `campaignCount is ${count}`);
const head = await client.getBlock();
const maxDuration = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "MAX_DURATION" });
check(DEADLINE > head.timestamp + 29n * 86400n, "deadline is less than 29 days out");
check(DEADLINE <= head.timestamp + maxDuration, "deadline is past MAX_DURATION");
console.log(`chain time ${head.timestamp} (${new Date(Number(head.timestamp) * 1000).toISOString()}), deadline ${DEADLINE} (${new Date(Number(DEADLINE) * 1000).toISOString()})`);

const createData = encodeFunctionData({ abi: campaignAbi, functionName: "createCampaign", args: [GOAL, Number(DEADLINE), account.address] });
const createGas = resume ? 0n : ((await client.estimateGas({ account: account.address, to: campaign, data: createData })) * GAS_MARGIN) / 100n;
const gasPrice = await client.getGasPrice();
const balance = await client.getBalance({ address: account.address });
const need = (createGas + PROFILE_GAS_BUDGET + (WITHDRAW_GAS_RESERVE * GAS_MARGIN) / 100n) * gasPrice;
console.log(`gas price ${gasPrice} wei, balance ${formatEther(balance)} tQDAY, worst case ${formatEther(need)} tQDAY`);
check(balance >= need, `beneficiary is short by ${formatEther(need - balance)} tQDAY. Not funding it automatically.`);
if (process.env.DRY_RUN) {
  console.log("\nDRY_RUN set: nothing sent.");
  process.exit(0);
}

const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });

// ---- create
const createHash = resume ?? (await wallet.sendTransaction({ to: campaign, data: createData, gas: createGas, gasPrice, type: "legacy" }));
console.log(`\ncreate ${resume ? "resumed" : "sent"} ${createHash}`);
const r1 = await client.waitForTransactionReceipt({ hash: createHash, timeout: 300_000, pollingInterval: 1_500 });
check(r1.status === "success", `create: status ${r1.status}`);
check(castStatus(createHash) === "0x1", "create: cast receipt not status 1");
const [created] = parseEventLogs({ abi: campaignAbi, eventName: "CampaignCreated", logs: r1.logs });
check(created && created.args.id === EXPECTED_ID, `create: CampaignCreated id ${created?.args.id}`);
const c = await client.readContract({ address: campaign, abi: campaignAbi, functionName: "getCampaign", args: [EXPECTED_ID] });
check(c.goal === GOAL && BigInt(c.deadline) === DEADLINE && getAddress(c.beneficiary) === account.address, "create: getCampaign does not match");
check(c.pledged === 0n && !c.withdrawn, "create: unexpected pledged/withdrawn");
console.log(`  status 1 in block ${r1.blockNumber}, gas ${r1.gasUsed}  ${txUrl(createHash)}`);

// ---- profile
const profileData = encodeFunctionData({
  abi: campaignProfilesAbi,
  functionName: "setProfile",
  args: [EXPECTED_ID, PROFILE.title, PROFILE.organizer, PROFILE.bio, PROFILE.link],
});
const profileGas = ((await client.estimateGas({ account: account.address, to: profiles, data: profileData })) * GAS_MARGIN) / 100n;
check(profileGas <= PROFILE_GAS_BUDGET, `profile needs ${profileGas} gas, over the ${PROFILE_GAS_BUDGET} budget`);
const profileHash = await wallet.sendTransaction({ to: profiles, data: profileData, gas: profileGas, gasPrice, type: "legacy" });
console.log(`profile sent ${profileHash}`);
const r2 = await client.waitForTransactionReceipt({ hash: profileHash, timeout: 300_000, pollingInterval: 1_500 });
check(r2.status === "success", `profile: status ${r2.status}`);
check(castStatus(profileHash) === "0x1", "profile: cast receipt not status 1");
const got = await client.readContract({ address: profiles, abi: campaignProfilesAbi, functionName: "getProfile", args: [EXPECTED_ID] });
for (const f of ["title", "organizer", "bio", "link"] as const) check(got[f] === PROFILE[f], `profile: ${f} reads back differently`);
const ts = (await client.getBlock({ blockNumber: r2.blockNumber })).timestamp;
check(got.updatedAt === ts, `profile: updatedAt ${got.updatedAt} is not block time ${ts}`);
console.log(`  status 1 in block ${r2.blockNumber}, gas ${r2.gasUsed}, all four fields read back equal  ${txUrl(profileHash)}`);

// ---- state after
console.log(`\ncampaign #5: goal ${formatUnits(c.goal, TUSD8_DECIMALS)} tUSD8, deadline ${c.deadline}, beneficiary ${c.beneficiary}, pledged 0`);
console.log(`profile updatedAt ${got.updatedAt}`);
console.log(`campaignCount ${await client.readContract({ address: campaign, abi: campaignAbi, functionName: "campaignCount" })}`);
console.log(`beneficiary now ${formatEther(await client.getBalance({ address: account.address }))} tQDAY, nonce ${await client.getTransactionCount({ address: account.address })}`);
console.log(JSON.stringify({ create: { hash: createHash, block: r1.blockNumber.toString(), gas: r1.gasUsed.toString() }, profile: { hash: profileHash, block: r2.blockNumber.toString(), gas: r2.gasUsed.toString() } }));
