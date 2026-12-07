import { parseAbi, type Address } from "viem";

/** tUSD8 on Aevum testnet: a USDC-style token (FiatTokenV2) with 6 decimals, EIP-2612 and EIP-3009. */
export const TUSD8_ADDRESS: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;

/** EIP-712 domain of tUSD8. MockUSD8 (local) uses the same name and version. */
export function tusd8Domain(chainId: number, verifyingContract: Address) {
  return { name: "tUSD8", version: "2", chainId, verifyingContract } as const;
}

export const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export const eip3009Abi = parseAbi([
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
]);

/** ABI of contracts/src/Checkout.sol. */
export const checkoutAbi = parseAbi([
  "function token() view returns (address)",
  "function merchant() view returns (address)",
  "function pay(bytes32 orderId, uint256 amount)",
  "function payWithAuthorization(bytes32 orderId, address from, uint256 amount, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)",
  "function authorizationNonce(bytes32 orderId) view returns (bytes32)",
  "function isPaid(bytes32 orderId) view returns (bool)",
  "function paymentOf(bytes32 orderId) view returns ((address payer, uint64 paidAt, uint256 amount))",
  "event Paid(bytes32 indexed orderId, address indexed payer, uint256 amount)",
  "error AlreadyPaid(bytes32 orderId)",
  "error ZeroAmount()",
  "error ZeroAddress()",
]);

/** ABI of contracts/src/Campaign.sol (all-or-nothing crowdfunding in tUSD8). */
export const campaignAbi = parseAbi([
  "struct CampaignInfo { address beneficiary; uint64 deadline; bool withdrawn; uint256 goal; uint256 pledged; }",
  "function token() view returns (address)",
  "function campaignCount() view returns (uint256)",
  "function MAX_DURATION() view returns (uint256)",
  "function pledgeOf(uint256 id, address backer) view returns (uint256)",
  "function getCampaign(uint256 id) view returns (CampaignInfo)",
  "function isSuccessful(uint256 id) view returns (bool)",
  "function authorizationNonce(uint256 id, address from, uint256 amount, bytes32 salt) view returns (bytes32)",
  "function createCampaign(uint256 goal, uint64 deadline, address beneficiary) returns (uint256 id)",
  "function pledge(uint256 id, uint256 amount)",
  "function pledgeWithAuthorization(uint256 id, address from, uint256 amount, uint256 validAfter, uint256 validBefore, bytes32 salt, uint8 v, bytes32 r, bytes32 s)",
  "function withdraw(uint256 id)",
  "function refund(uint256 id)",
  "event CampaignCreated(uint256 indexed id, address indexed creator, address indexed beneficiary, uint256 goal, uint64 deadline)",
  "event Pledged(uint256 indexed id, address indexed backer, uint256 amount, uint256 totalPledged)",
  "event Withdrawn(uint256 indexed id, address indexed beneficiary, uint256 amount)",
  "event Refunded(uint256 indexed id, address indexed backer, uint256 amount)",
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error ZeroGoal()",
  "error InvalidDeadline(uint64 deadline)",
  "error CampaignNotFound(uint256 id)",
  "error CampaignEnded(uint256 id)",
  "error CampaignNotEnded(uint256 id)",
  "error GoalNotReached(uint256 id)",
  "error GoalReached(uint256 id)",
  "error AlreadyWithdrawn(uint256 id)",
  "error NotBeneficiary(uint256 id)",
  "error NothingToRefund(uint256 id)",
]);

/**
 * ABI of contracts/src/CampaignProfiles.sol: optional metadata (title, organizer, bio, link) per
 * campaign, set by the campaign's beneficiary. Metadata only; Campaign stays the source of truth.
 */
export const campaignProfilesAbi = parseAbi([
  "struct Profile { string title; string organizer; string bio; string link; uint64 updatedAt; }",
  "function campaign() view returns (address)",
  "function MAX_TITLE() view returns (uint256)",
  "function MAX_ORGANIZER() view returns (uint256)",
  "function MAX_BIO() view returns (uint256)",
  "function MAX_LINK() view returns (uint256)",
  "function getProfile(uint256 id) view returns (Profile)",
  "function setProfile(uint256 id, string title, string organizer, string bio, string link)",
  "event ProfileSet(uint256 indexed id, address indexed beneficiary)",
  "error InvalidCampaign(address campaign)",
  "error CampaignNotFound(uint256 id)",
  "error NotBeneficiary(uint256 id)",
  "error EmptyTitle()",
  "error TitleTooLong(uint256 length)",
  "error OrganizerTooLong(uint256 length)",
  "error BioTooLong(uint256 length)",
  "error LinkTooLong(uint256 length)",
  "error InvalidLinkScheme()",
]);

/** CampaignProfiles byte limits. Same values as the contract's MAX_* constants. */
export const PROFILE_LIMITS = { title: 80, organizer: 60, bio: 500, link: 200 } as const;
