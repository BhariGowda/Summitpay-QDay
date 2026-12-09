# Campaign security notes

`contracts/src/Campaign.sol` is all-or-nothing crowdfunding settled in tUSD8
(`0x456569838f1d43009A91ebA4263147Afd7233483`, Aevum testnet, chain 44005). This page covers
two things: how it handles the weaknesses the starter kit README lists for `Checkout`, and what
it does and does not protect against.

## Rules the contract enforces

- Anyone can open a campaign with `createCampaign(goal, deadline, beneficiary)`. The goal must be
  above zero, the beneficiary must be set, and the deadline must fall within the next 365 days.
  Terms can never change after creation. There is no cancel.
- Pledges are accepted while `block.timestamp < deadline`, through `pledge` (approve first) or
  `pledgeWithAuthorization` (EIP-3009, anyone may submit it). Pledges sit in the contract.
- The outcome depends only on the state at the deadline: the campaign succeeded if and only if
  `pledged >= goal`. Nothing can settle before the deadline, even if the goal is met early.
  After the deadline no more pledges are accepted, and refunds do not reduce `pledged`, so the
  outcome cannot change later.
- Succeeded: only the beneficiary can call `withdraw`, once, and it receives the full `pledged`.
- Failed: each backer calls `refund` and gets back exactly their own `pledgeOf[id][backer]`.
  Nobody can refund on someone else's behalf, and nobody can take anyone else's refund.
- There is no owner, admin, pause or upgrade in Campaign itself. Tokens leave only through
  `withdraw` and `refund`.

Implementation: checks, then effects, then interactions in every function that moves tokens;
SafeERC20 for every transfer; OpenZeppelin `ReentrancyGuard` on every state-changing entry point
except `createCampaign`, which makes no external call; custom errors; one event per state change
(`CampaignCreated`, `Pledged`, `Withdrawn`, `Refunded`).

The guard is OpenZeppelin v5.1.0's storage-based `ReentrancyGuard` (a `uint256 _status` slot),
not `ReentrancyGuardTransient`. Aevum runs the Shanghai EVM, which has no `TSTORE`/`TLOAD`.
`node tools/check-shanghai.mjs` passes on the compiled bytecode.

## Checkout weaknesses from the kit README, and what Campaign does

| Checkout weakness (kit README) | Campaign |
|---|---|
| **Anyone can pay any order, with any amount.** `pay(orderId, 1)` marks an order paid for dust, and front-running it makes the real buyer's transaction revert with `AlreadyPaid`. | There is no "paid once" state to squat. Pledges add up per `(campaign, backer)`, so a third party's pledge never blocks or replaces yours. Dust pledges are just small pledges the sender paid for. The contract holds the money and settles itself, so no off-chain code has to check amounts before acting. |
| **You must check the amount (and payer), never `isPaid` alone.** The contract doesn't know prices. | The goal is stored on chain and compared on chain. `withdraw` and `refund` enforce the outcome themselves. Apps can read `isSuccessful(id)`, which is only true after the deadline. |
| **Guessable order ids can be claimed in advance.** | Ids are assigned by the contract (`++campaignCount`), so nobody can create a campaign under an id of their choosing. They are predictable though: if someone else's creation lands first, yours gets the next id. Always read the id from the return value or the `CampaignCreated` event. Sign a gasless pledge only for a campaign that already exists and whose terms you have read on chain (see the threat model). |
| **The merchant is fixed at deploy time.** | Each campaign has its own beneficiary, chosen at creation and immutable afterwards. Backers can see who will be paid before they pledge. |
| **Tokens sent straight to the contract are stuck.** | Still true, on purpose. Campaign has no owner, so there is nobody who could be trusted to sweep. Tokens that arrive without a pledge never count toward any goal and are never paid out to anyone. See "Stranded funds" below. |

Checkout already used `receiveWithAuthorization` and an on-chain derived nonce for its gasless
path. Campaign keeps both ideas.

## Gasless pledges

The backer signs an EIP-3009 `ReceiveWithAuthorization` with `to` set to the Campaign contract and
`nonce` set to:

```
authorizationNonce(id, from, amount, salt) = keccak256(abi.encode(address(this), block.chainid, id, from, amount, salt))
```

The caller passes `salt` (any value, unique per pledge), never the nonce. Campaign derives the
nonce itself and hands it to `tUSD8.receiveWithAuthorization`. This is the same pattern as
`Checkout.authorizationNonce(orderId)`, whose test `test_payWithAuthorization_signatureIsBoundToOrder`
shows a signature for one order failing recovery when submitted for another. Here:

- **Bound to the campaign.** Submitting a signature made for campaign A under campaign B changes
  the derived nonce, so the token recovers a different signer and reverts with
  `FiatTokenV2: invalid signature` (checked on the real token in the fork suite).
- **Bound to this deployment and chain.** `address(this)` and `block.chainid` are already in
  tUSD8's EIP-712 domain, and `from` and `amount` are already in the signed struct. Repeating them
  in the nonce is redundant, cheap, and keeps the binding explicit.
- **Cannot be front-run on the token.** `receiveWithAuthorization` requires `msg.sender == to`.
  Someone who copies the signature from the mempool and calls the token directly gets
  `FiatTokenV2: caller must be the payee`. Pointing `to` at themselves, or replaying the signature
  through `transferWithAuthorization` to any address, fails recovery
  (`FiatTokenV2: invalid signature`): `to` is in the signed struct, and the two functions use
  different typehashes. The only thing an observer can do with the signature is submit it through
  Campaign, which has exactly the effect the backer signed.
- **Third-party submission is intended.** Any relayer may submit. The pledge is credited to the
  signed `from`, for the signed amount, to the campaign in the nonce, and nothing else: the relayer
  gets no pledge and no tokens (`test_pledgeWithAuth_relayerSubmitsAndBackerIsCredited`,
  `test_fork_relayedPledgeCreditsExactlyTheSigner`).
- **No replay.** tUSD8 marks each `(from, nonce)` used. A second pledge needs a new salt.

## Threat model

**Assets.** tUSD8 held by Campaign for open campaigns, unclaimed refunds of failed campaigns, and
unwithdrawn funds of successful ones.

**Actors and what they can do.**

| Actor | Trusted for | Cannot |
|---|---|---|
| Backer | Their own pledges and refund | Touch anyone else's pledge or refund; refund a successful campaign; pledge after the deadline |
| Beneficiary | Calling `withdraw` once after a successful deadline | Withdraw early, twice, or from a failed campaign or another campaign |
| Creator | Choosing terms once | Change terms, cancel, or withdraw (unless also the beneficiary) |
| Relayer | Nothing. Liveness only | Change amount, backer or campaign; take funds; redeem the signature anywhere but Campaign |
| Mempool observer / MEV | Nothing | Redirect a captured authorization; block a pledge by front-running (no "already paid" state) |
| tUSD8 issuer (token owner, pauser, blacklister) | Everything about the token | Nothing is enforceable against it; see below |

**Threats and mitigations.**

- *Reentrancy through the token.* tUSD8 has no transfer hooks, but Campaign does not rely on that:
  state is updated before every transfer and every external entry point is `nonReentrant`. A
  hostile token that calls back into `refund` or `withdraw` from inside `transfer` reverts with
  `ReentrancyGuardReentrantCall` (`test_reentrancy_*`).
- *Double payout.* `withdraw` sets `withdrawn` before transferring; `refund` zeroes the backer's
  pledge before transferring. Success and failure are mutually exclusive by construction
  (`pledged >= goal` versus `pledged < goal` on a value frozen at the deadline). The invariant
  suite checks that no campaign is both withdrawn and refunded.
- *Cross-campaign drain.* `withdraw` pays out `pledged` for that campaign only, and refunds read
  per-campaign balances. Invariant: the sum of what every campaign still owes equals pledges minus
  refunds minus withdrawals exactly, and the token balance is at least that.
- *Deadline typos.* A deadline in milliseconds (JavaScript's `Date.now()`) would lock pledges for
  tens of thousands of years. Deadlines more than 365 days out revert with `InvalidDeadline`.
- *Timestamp manipulation.* Block producers can skew `block.timestamp` by a few seconds. A pledge
  submitted in the last seconds before the deadline can land on either side. Do not pledge at the
  last moment.

## Known limitations

- **Stranded funds.** Tokens can reach Campaign without a recorded pledge: a plain `transfer`, or a
  backer who signs the wrong EIP-3009 type (`TransferWithAuthorization` with `to` = Campaign).
  Anyone holding such a signature can submit it straight to the token; the funds can only go to
  the signed `to`, so the submitter gains nothing, but no pledge is credited and the backer cannot
  refund it. This is a griefing risk for wallets or frontends that build the wrong message, not a
  way to steal. Those tokens stay in the contract forever: they never count toward a goal, are
  never paid out, and do not affect anyone's refund or withdrawal. Accounting is kept separately
  from the raw balance, so the invariant is `balance >= pledges - refunds - withdrawals`, with
  the surplus equal to exactly what was stranded (`invariant_surplusIsExactlyStranded`). Frontends
  must sign `ReceiveWithAuthorization`, never `TransferWithAuthorization`.
- **The token issuer can freeze settlement.** Checked on chain: tUSD8 is an upgradeable proxy
  (EIP-1967 implementation slot points at `0xd6be708f41b07b2f4a7b48889b8e16626e317597`) with
  `pause()` and `blacklist()`. Owner, pauser and blacklister are all
  `0x94ef5dB164e7BBf4149e298c5588C035Ea8E9C05`. While paused, `refund` and `withdraw` revert with
  `Pausable: paused` and resume after unpause (`test_fork_pausedTokenDelaysSettlement`). A
  blacklisted backer cannot receive a refund, but other backers are unaffected because refunds are
  pulled one at a time (`test_fork_blacklistedBackerOnlyBlocksThemselves`). A blacklisted
  beneficiary of a successful campaign means those funds cannot leave: there is no fallback to
  refunds once a campaign succeeds. An upgrade could change the token's behaviour entirely.
- **Only plain ERC-20 behaviour is supported.** Campaign records the requested amount, not a
  balance difference. If tUSD8 were ever upgraded to charge a transfer fee or rebase, recorded
  pledges would exceed the balance and the last withdrawals or refunds would revert.
- **The beneficiary must be able to call `withdraw`.** A contract beneficiary without a way to
  make that call leaves successful funds stuck. Only the beneficiary can trigger the payout; this
  is deliberate (it matches the spec) and costs liveness if the beneficiary key is lost.
- **No cancel, no early exit.** Creators cannot cancel, and backers cannot take a pledge back
  before the deadline. Funds can be locked for up to 365 days.
- **All-or-nothing self-funding.** A beneficiary can pledge the shortfall to reach the goal and
  collect everyone's pledges along with their own. That is inherent to all-or-nothing
  crowdfunding. Backers should judge campaigns by who the beneficiary is.
- **Predictable ids.** See the table above. A frontend that pre-computes the next id and collects
  signatures before the creation transaction lands could have those signatures used on a campaign
  someone else created under that id. Create first, then collect signatures.
- **Relayers can delay or drop.** A relayer can sit on a signature until it expires or until the
  deadline passes (then `CampaignEnded`). It cannot change it. Backers bound this with
  `validBefore`, and can cancel an unused authorization on the token themselves.
- **Smart contract wallets.** Campaign calls the `(v, r, s)` form of `receiveWithAuthorization`.
  Whether tUSD8 accepts ERC-1271 signatures through that form was not tested here.

## Hosted app relayer

The copy of the web app at https://summitpay.vercel.app runs the relay route as Vercel serverless
functions. Its relayer is a wallet used only by the hosted app,
`0xd0B4292021a1Fee28d864d020611A26Db9120Be9` (demo mnemonic index 5). Its key exists only as a
sensitive Vercel production environment variable: it is not in the repo, in any file, or in the
local `web/.env.local`, whose relayer (index 4) is a different wallet.

- **The in-memory limits are per instance.** The per-IP and per-backer rate limits, the daily
  transaction cap and the in-flight guard in `web/src/lib/relayer.ts` live in process memory. On
  serverless every instance has its own copy and loses it on a cold start, so a caller whose
  requests land on several instances gets more than the stated limits, and two instances could
  both submit the same signature (the second reverts and costs gas). No shared store was added.
  `TRUSTED_IP_HEADER` is set to `x-vercel-forwarded-for`, so the per-IP limit at least keys on the
  address Vercel saw rather than a header the client wrote.
- **The relayer is kept at a tiny balance on purpose.** It was funded with 0.05 tQDAY. At the
  1 gwei gas price Aevum reported on 2026-12-09, and the 119,628 to 153,828 gas the relayed pledges
  in [DEMO.md](DEMO.md) used, that pays for roughly 300 pledges. The worst case of abuse is that
  balance spent on gas. The route only ever calls `pledgeWithAuthorization` on the configured
  Campaign and simulates first, so a bad signature costs nothing, and each transaction it does send
  is a real pledge of at least 0.01 tUSD8 that a backer signed and holds. It cannot move anyone's
  tokens anywhere else.
- **Running dry degrades to Standard pledges.** `GET /api/relay/pledge` reads the relayer's balance
  and reports `enabled: false` with `reason: "low-balance"` once it can't pay for three more relays
  at the current gas price. The pledge panel then offers Standard mode only and says why. A send that
  still hits "insufficient funds" gets a 503 telling the backer to use Standard mode. Standard
  pledges (approve, then pledge, from the backer's own wallet) never touch the relayer and keep
  working whatever its balance.
- **Malformed requests and unknown status fail closed.** Both relay routes answer 400 `invalid body`
  to any JSON body that is not an object (`null`, an array, a string, a number) and check each
  field's type before using it, so nothing is sent. If the relayer's balance can't be read, the
  status route reports `enabled: false` with `reason: "status-unknown"` and the app offers Standard
  mode only.

**Before real funds.** The current relayer design is for testnet only. Its tiny balance limits
the damage abuse can do; it does not make the limits hold. Before a relayer pays gas with anything
of value, the per-IP and per-backer rate limits, the daily cap and the in-flight guard need to move
from process memory to shared, durable storage (a KV store, for example), so every instance sees the
same counts. Each submission should first claim an idempotency key per authorization nonce with an
atomic set-if-absent, the same `chain:backer:nonce` the in-flight guard already uses, so that a
signature is submitted at most once across all instances. Without that, the failure mode today is
wasted gas, not lost funds: tUSD8 marks each EIP-3009 nonce used, so the same signature can only
ever pledge once, and a second submission from another instance reverts.

## Campaign Profiles

`contracts/src/CampaignProfiles.sol` is a separate contract that stores optional metadata for
campaigns of one deployed Campaign: a title, an organizer name, a bio and a link. Campaign is
not modified and does not know CampaignProfiles exists.

**What the contract enforces.**

- Only the address `Campaign.getCampaign(id).beneficiary` returns can call `setProfile(id, ...)`.
  Anyone else gets `NotBeneficiary(id)`. The campaign's creator has no rights over the profile
  unless they are also the beneficiary.
- Ids Campaign never created (it returns an all-zero struct for them) revert with
  `CampaignNotFound(id)`. `getProfile` never reverts and returns an empty profile with
  `updatedAt == 0` for any id without one.
- Limits are on byte length (`bytes(value).length`), not characters, so multibyte UTF-8 uses up
  the limit faster: title 1 to 80 bytes (required, `EmptyTitle`), organizer up to 60, bio up to
  500, link up to 200. Empty organizer, bio or link means "not given".
- A non-empty link must start with exactly `https://` or `http://` (lowercase), otherwise
  `InvalidLinkScheme`. That prefix is the only URL check on chain. It keeps `javascript:`,
  `data:` and other schemes out of storage, but it does not prove the rest of the string is a
  well-formed or safe URL.
- The constructor takes the Campaign address as an immutable and rejects the zero address, an
  address without code, and a contract that does not answer `campaignCount()`
  (`InvalidCampaign`). There is no owner, admin, privileged role or upgrade path.

**What a profile is and is not.**

- **Profile metadata is beneficiary-asserted, not verified identity.** A profile is whatever the
  beneficiary's key chose to write. Nothing checks that the organizer is who they say, that the
  link belongs to them, or that the bio is true. It does not prove who runs a campaign. Judge a
  campaign by its beneficiary address and its on-chain terms.
- **Beneficiaries can update their profile at any time**, including after the deadline and after
  withdrawing, and each update replaces every field. What a backer read when pledging may differ
  from what the page shows later. `updatedAt` and the `ProfileSet(id, beneficiary)` event show
  when it last changed; the old values are only in transaction history.
- **Profiles do not change campaign terms or financial state.** CampaignProfiles only reads
  Campaign (`getCampaign`, `campaignCount`), never calls anything that writes, and holds no
  tokens or ether. Goal, deadline, beneficiary, pledges, withdrawals and refunds behave exactly
  as they do without a profile. The unit suite and the fork suite both snapshot Campaign's state
  and tUSD8 balance around profile writes and check they are unchanged.

**Front-end rules** (`web/src/lib/profile.ts` holds the shared validation and link logic):

- Every profile field is rendered as ordinary React text, wrapped in `<bdi>` so direction-override
  characters in one field cannot reorder the text around it. The app never uses
  `dangerouslySetInnerHTML` for profile data (or anywhere else), so markup in a profile shows up
  as literal characters.
- Being on chain does not make metadata trustworthy. The app re-validates the link at render time
  rather than relying on the contract's prefix check, and shows a profile with a "set by the
  beneficiary, not verified" note.
- Only `http://` and `https://` links are rendered as links. A link is rejected (shown as plain
  text, not clickable) if it does not parse as a URL, uses any other scheme, has no host or an empty
  authority (`https:///x`), contains backslashes, whitespace, control or invisible direction-changing
  characters, or carries a username or password (`https://bank.com@evil.example`
  style). The full host is always shown next to the link, as the URL parser normalises it
  (internationalised domains appear in their `xn--` form), so the destination is visible before
  clicking. Links open in a new tab with `rel="noopener noreferrer nofollow"`.
- The create flow checks byte lengths and the link scheme before asking the wallet to sign, using
  the same limits as the contract.

## What was verified, and how

- Unit and fuzz tests on `MockUSD8`: `contracts/test/Campaign.t.sol` (every function and revert,
  deadline boundaries, signature binding, front-running, reentrancy, stranded funds, outcome
  frozen at the deadline).
- Invariant tests: `contracts/test/CampaignInvariant.t.sol`. A handler drives random create,
  pledge, gasless pledge, time warps, withdraw, refund, plain transfers and wrongly typed
  `transferWithAuthorization`. Settlement paths were confirmed to be reached during fuzzing.
- Fork tests against the real tUSD8: `contracts/test/fork/CampaignFork.t.sol`, run with
  `forge test --match-path 'test/fork/*' --fork-url aevum`. Revert strings in these tests are the
  token's actual messages, captured from the fork.
- CampaignProfiles: unit and fuzz tests in `contracts/test/CampaignProfiles.t.sol` (constructor
  checks, beneficiary-only writes, unknown ids, every byte limit at max and max + 1, multibyte
  UTF-8, empty strings, link schemes, no effect on Campaign state). The fork test
  `contracts/test/fork/CampaignProfilesFork.t.sol` runs a fresh CampaignProfiles against the
  deployed Campaign and its real campaigns 1 to 3.
- Not done: an external audit or formal verification.
