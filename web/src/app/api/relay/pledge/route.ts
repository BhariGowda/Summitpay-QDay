import { NextResponse } from "next/server";
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  isHex,
  parseSignature,
  parseUnits,
  verifyTypedData,
  zeroAddress,
  type Hex,
} from "viem";
import { campaignAbi, eip3009Abi, erc20Abi, receiveWithAuthorizationTypes, TUSD8_DECIMALS, tusd8Domain } from "@aevum-kit/aevum";
import { explain } from "@/lib/errors";
import {
  claimInFlight,
  clientIp,
  fail,
  fundingReason,
  isChainId,
  isDev,
  isJsonObject,
  isUint,
  limited,
  MAX_WINDOW_SECONDS,
  networkFor,
  overDailyLimit,
  recordSent,
  relayerFor,
  relayerFunding,
  releaseInFlight,
} from "@/lib/relayer";

/**
 * The relayer behind gasless pledges. The backer signs an EIP-3009 ReceiveWithAuthorization; this
 * route submits Campaign.pledgeWithAuthorization and pays the gas from RELAYER_PRIVATE_KEY.
 *
 * Anyone on the internet can call this route, and every transaction it sends costs the relayer gas.
 * It never trusts the request. In order:
 *  1. Rate limit per IP. Shape of every field.
 *  2. Only a network the app is configured for, and the RPC must report that same chain id.
 *  3. Only the Campaign address from the app's config, and only pledgeWithAuthorization. The request
 *     carries no address and no calldata, so there is nothing to redirect.
 *  4. Amount at least RELAYER_MIN_PLEDGE (dust pledges would just burn gas), signature window at
 *     most an hour and still open, rate limit per backer.
 *  5. On chain: the campaign exists and is still open, with a safety margin before its deadline; the
 *     nonce (derived by the contract from id, backer, amount and salt) is unused; the signature
 *     recovers to the backer; the backer holds the amount.
 *  6. Simulated first, so a bad signature or a race costs nothing. Then sent as a legacy tx.
 */
export const runtime = "nodejs";

const PER_IP_PER_MINUTE = 10;
const PER_BACKER_PER_MINUTE = 3;
/** Refuse a pledge that could land after the deadline (it would revert with CampaignEnded and waste gas). */
const DEADLINE_MARGIN = 20n;
/** The signature must stay valid at least this long, so it can't expire while the tx is pending. */
const MIN_VALIDITY = 30n;

function minPledge(): bigint {
  try {
    return parseUnits(process.env.RELAYER_MIN_PLEDGE?.trim() || "0.01", TUSD8_DECIMALS);
  } catch {
    return parseUnits("0.01", TUSD8_DECIMALS);
  }
}

/**
 * GET /api/relay/pledge?chainId=… tells the app whether gasless pledges are available on that network.
 * reason says why not: "not-configured" (no relayer key or no Campaign), "low-balance" (the relayer
 * can't pay for a few more pledges) or "status-unknown" (its balance couldn't be read, so it fails
 * closed). In every case the app offers Standard mode only.
 */
export async function GET(req: Request) {
  const net = networkFor(new URL(req.url).searchParams.get("chainId"));
  const account = net ? relayerFor(net) : undefined;
  if (!net || !account || !net.campaign) {
    return NextResponse.json({ enabled: false, reason: "not-configured", relayer: null, balance: null, minPledge: null });
  }
  const funding = await relayerFunding(net, account.address);
  const { balance, funded } = funding;
  return NextResponse.json({
    enabled: funded,
    reason: fundingReason(funding),
    relayer: account.address,
    balance: balance?.toString() ?? null,
    minPledge: funded ? minPledge().toString() : null,
  });
}

export async function POST(req: Request) {
  if (limited(`ip:${clientIp(req)}`, PER_IP_PER_MINUTE)) return fail("Too many requests. Wait a minute.", 429);

  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  // null, arrays, strings and numbers are valid JSON but not a request.
  if (!isJsonObject(parsed)) return fail("invalid body");
  const body = parsed;

  // The chain id is required here: a pledge signature is only valid on one chain.
  if (!isChainId(body.chainId)) return fail("Missing chainId.");
  const net = networkFor(body.chainId);
  if (!net) return fail("This network isn't enabled in the app.");
  const account = relayerFor(net);
  const campaign = net.campaign;
  if (!account || !campaign) {
    return fail(
      isDev
        ? `Gasless pledges are off on ${net.label}. Set RELAYER_PRIVATE_KEY in web/.env.local (not an anvil key, except on local chains).`
        : "Gasless pledges aren't available right now. Use Standard mode.",
      503,
    );
  }

  const { id, from, amount, validAfter, validBefore, salt, signature } = body;
  if (
    !isUint(id) || BigInt(id) === 0n ||
    !(typeof from === "string" && isAddress(from) && from.toLowerCase() !== zeroAddress) ||
    !isUint(amount) || !isUint(validAfter) || !isUint(validBefore) ||
    !(typeof salt === "string" && isHex(salt) && salt.length === 66) ||
    !(typeof signature === "string" && isHex(signature))
  ) {
    return fail("Malformed pledge request.");
  }
  const campaignId = BigInt(id);
  const value = BigInt(amount);
  const after = BigInt(validAfter);
  const before = BigInt(validBefore);
  if (value < minPledge()) return fail(`Gasless pledges must be at least ${Number(minPledge()) / 10 ** TUSD8_DECIMALS} tUSD8. Use Standard mode for smaller amounts.`);

  const now = BigInt(Math.floor(Date.now() / 1000));
  if (before > now + MAX_WINDOW_SECONDS) return fail("Signature window is too long (max 1 hour).");
  if (before < now + MIN_VALIDITY) return fail("The signature expires too soon. Sign again.");
  if (after > now) return fail("The signature isn't valid yet. Sign again with validAfter = 0.");
  if (limited(`backer:${from.toLowerCase()}`, PER_BACKER_PER_MINUTE)) return fail("Too many pledges from this address. Wait a minute.", 429);

  let v: bigint | undefined, r: Hex, s: Hex, yParity: number | undefined;
  try {
    ({ v, r, s, yParity } = parseSignature(signature));
  } catch {
    return fail("Invalid signature.");
  }
  const vNum = v !== undefined ? Number(v) : 27 + (yParity ?? 0);

  const transport = http();
  const client = createPublicClient({ chain: net.chain, transport });
  const wallet = createWalletClient({ account, chain: net.chain, transport });

  let flightKey: string | null = null;
  try {
    // The RPC must really be the chain this request is for.
    const rpcChainId = await client.getChainId();
    if (rpcChainId !== net.chain.id) return fail("The relayer's RPC is on a different chain. Nothing was sent.", 503);

    const [info, block, token, nonce] = await Promise.all([
      client.readContract({ address: campaign, abi: campaignAbi, functionName: "getCampaign", args: [campaignId] }),
      client.getBlock(),
      client.readContract({ address: campaign, abi: campaignAbi, functionName: "token" }),
      // The contract derives the nonce. The request never supplies it.
      client.readContract({ address: campaign, abi: campaignAbi, functionName: "authorizationNonce", args: [campaignId, from, value, salt] }),
    ]);
    if (info.beneficiary === zeroAddress) return fail("There is no campaign with this id.", 404);
    if (block.timestamp + DEADLINE_MARGIN >= info.deadline) return fail("This campaign has ended (or ends in a few seconds), so it no longer takes pledges.", 409);

    const [balance, used] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [from] }),
      client.readContract({ address: token, abi: eip3009Abi, functionName: "authorizationState", args: [from, nonce] }),
    ]);
    if (used) return fail("This signature was already used. Sign a new pledge.", 409);

    const signedByBacker = await verifyTypedData({
      address: from,
      domain: tusd8Domain(net.chain.id, token),
      types: receiveWithAuthorizationTypes,
      primaryType: "ReceiveWithAuthorization",
      message: { from, to: campaign, value, validAfter: after, validBefore: before, nonce },
      signature,
    });
    if (!signedByBacker) return fail("The signature doesn't match this campaign, backer and amount. Sign again.");
    if (balance < value) return fail("The backer doesn't hold enough tUSD8 for this pledge.");

    flightKey = `${net.chain.id}:${from.toLowerCase()}:${nonce}`;
    if (!claimInFlight(flightKey)) {
      flightKey = null;
      return fail("This pledge is already being submitted.", 409);
    }
    if (overDailyLimit()) return fail("The relayer reached its daily limit. Use Standard mode.", 503);

    // The only call this route can make.
    const call = {
      account,
      address: campaign,
      abi: campaignAbi,
      functionName: "pledgeWithAuthorization",
      args: [campaignId, from, value, after, before, salt, vNum, r, s],
    } as const;
    await client.simulateContract(call);
    const hash = await wallet.writeContract({ ...call, type: "legacy" });
    recordSent();
    flightKey = null; // sent: keep it claimed until it expires, so a resend can't race the pending tx
    return NextResponse.json({ hash });
  } catch (e) {
    // Out of gas here means the RELAYER is out of gas, not the backer.
    if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
      console.error("[relay/pledge] relayer is out of gas", account.address);
      return fail("The relayer is out of gas. Use Standard mode for now.", 503);
    }
    return fail(explain(e));
  } finally {
    if (flightKey) releaseInFlight(flightKey);
  }
}
