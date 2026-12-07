import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

/** Campaign.sol's custom errors, in words. Each one matches a check in the contract. */
const campaignErrors: Record<string, string> = {
  ZeroGoal: "The goal must be more than zero.",
  ZeroAddress: "The beneficiary (or backer) can't be the zero address.",
  InvalidDeadline: "The deadline must be in the future and at most 365 days away.",
  CampaignNotFound: "There is no campaign with this id.",
  CampaignEnded: "This campaign's deadline has passed, so it no longer takes pledges.",
  CampaignNotEnded: "The deadline hasn't passed yet. Withdrawals and refunds open at the deadline.",
  GoalNotReached: "This campaign missed its goal, so nothing can be withdrawn. Backers can take refunds instead.",
  GoalReached: "This campaign reached its goal, so there are no refunds.",
  AlreadyWithdrawn: "The beneficiary has already withdrawn this campaign's funds.",
  NotBeneficiary: "Only this campaign's beneficiary can withdraw.",
  NothingToRefund: "This wallet has nothing left to refund in this campaign.",
};

/** CampaignProfiles.sol's custom errors, in words. Some names match Campaign's but mean something else here. */
const profileErrors: Record<string, string> = {
  CampaignNotFound: "There is no campaign with this id, so it can't have a profile.",
  NotBeneficiary: "Only this campaign's beneficiary can set or change its profile.",
  EmptyTitle: "A profile needs a title.",
  TitleTooLong: "The title is longer than 80 bytes.",
  OrganizerTooLong: "The organizer is longer than 60 bytes.",
  BioTooLong: "The bio is longer than 500 bytes.",
  LinkTooLong: "The link is longer than 200 bytes.",
  InvalidLinkScheme: "The link must start with https:// or http://.",
};

/**
 * Turns wallet / RPC / revert errors into one sentence a user can act on. Pass `"profile"` for
 * CampaignProfiles calls, whose error names overlap with Campaign's.
 */
export function explain(error: unknown, contract: "campaign" | "profile" = "campaign"): string {
  if (!(error instanceof Error)) return "Something went wrong. Try again.";
  // MetaMask won't add a network whose RPC URL another saved network already uses.
  const dup = /same RPC endpoint as existing network for chain \w+ \('([^']*)'\)/.exec(fullMessage(error));
  if (dup) return `Your wallet already has a network ("${dup[1]}") using the same RPC address. Edit or remove that network in your wallet, then try again.`;
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled the request in your wallet. Nothing was sent.";
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name === "AlreadyPaid") return "This order is already paid. Start a new order.";
      if (name === "ZeroAmount") return "The amount must be more than zero.";
      if (contract === "profile" && name && name in profileErrors) return profileErrors[name];
      if (name && name in campaignErrors) return campaignErrors[name];
      const reason = revert.reason ?? "";
      if (/invalid signature/i.test(reason)) return "The signature doesn't match this payment or amount. Sign again.";
      if (/authorization is used or canceled/i.test(reason)) return "This signature was already used or cancelled. Sign a new one.";
      if (/authorization is not yet valid/i.test(reason)) return "This signature isn't valid yet. Check your computer's clock and sign again.";
      if (/paused/i.test(reason)) return "tUSD8 is paused by its issuer. No transfers, pledges, refunds or withdrawals can go through until it is unpaused.";
      if (/blacklisted/i.test(reason)) return "One of the addresses involved is blacklisted on tUSD8, so the token refuses this transfer.";
      if (/expired/i.test(reason)) return "Your signature expired before it was submitted. Nothing was moved. Sign again.";
      if (/exceeds balance|insufficient/i.test(reason)) return "Not enough tUSD8 in your wallet for this amount.";
      if (/allowance/i.test(reason)) return "The approval is lower than the amount. Approve again.";
      if (reason) return reason;
    }
    if (/insufficient funds/i.test(error.message)) return "Not enough tQDAY for gas. Get some from the faucet, or use Gasless mode.";
    return error.shortMessage;
  }
  return error.message;
}

/** Wallet errors often hide the real reason in `cause` or `data.cause`. */
function fullMessage(error: unknown, depth = 0): string {
  if (!error || typeof error !== "object" || depth > 5) return "";
  const e = error as { message?: unknown; details?: unknown; cause?: unknown; data?: { cause?: unknown; message?: unknown } };
  return [e.message, e.details, e.data?.message, fullMessage(e.cause, depth + 1), fullMessage(e.data?.cause, depth + 1)]
    .filter((m) => typeof m === "string" && m)
    .join(" | ");
}
