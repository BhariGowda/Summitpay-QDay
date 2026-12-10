# SummitPay

All-or-nothing crowdfunding in tUSD8 on QDay Aevum testnet, with gasless pledges.

## 60-second view

Demo video: [Watch the 2-minute demo](https://youtu.be/Bu3yHFK7gfM)

![The SummitPay campaigns page on Aevum testnet: totals for four campaigns (2.2 tUSD8 pledged, one open, three goals reached), then the first two campaign cards: #4 EverestOrBust: Base Camp Kit, active with gasless pledges and 0.2 of 0.2 tUSD8 pledged, and #3 Demo campaign 3, withdrawn after 0.1 of 0.1 tUSD8](docs/screenshot-campaigns.png)

- **Try it live: https://summitpay.vercel.app.** The web app, hosted on Vercel and reading the
  live testnet. Campaigns, profiles and history need no wallet. To pledge, connect a browser
  wallet (MetaMask, Rabby) on chain 44005. Gasless pledges go through a hosted relayer kept at a
  small balance; if it runs low the app offers Standard pledges only (see
  [docs/SECURITY.md](docs/SECURITY.md#hosted-app-relayer)).
  Campaign #5 stays open until 2027-01-10 00:00 UTC so you can try a pledge; get test tUSD8 from the QDay faucet.
- **Live on Aevum testnet.** The [Campaign contract](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4)
  runs on chain 44005 with four campaigns. #1 met its goal and was withdrawn, #2 missed and was
  refunded, and #3 and #4 were each funded by a gasless pledge through the web app's relay route.
  #3 has been withdrawn. #4 reached its 0.2 tUSD8 goal; its deadline is 2026-12-10 13:10 UTC,
  after which it is successful and awaits withdrawal. Current state of all four:
  [docs/DEMO.md](docs/DEMO.md#current-state).
- **[32 confirmed demo transactions](docs/DEMO.md).** Every one is listed in
  [docs/DEMO.md](docs/DEMO.md) with an explorer link, and all 32 return receipt status 1. 23 of them
  are also in the machine-readable record, [deployments/aevum-testnet.json](deployments/aevum-testnet.json).
- **Gasless pledges with zero tQDAY.** Backer 2 made three gasless pledges: 0.5 tUSD8 on
  campaign #1 (relayed by the demo script), then 0.1 tUSD8 on #3 and 0.2 tUSD8 on #4 through the
  web app's relay route. It still has nonce 0 and a tQDAY balance of 0.
- **[Verify it yourself](docs/VERIFY.md).** [docs/VERIFY.md](docs/VERIFY.md) has copy-paste `cast`
  commands that read both contracts over the public RPC with no wallet, and a byte-for-byte match
  of their deployed code against a build of the deploy commits.
- **Tested.** SummitPay's own contracts have 87 local tests (unit, fuzz, invariant) and 16 fork
  tests against the live tUSD8 and the deployed Campaign, all passing. See [Tests](#tests).

The page for campaign #4, captured while it was open for pledges, with its progress toward the
goal, its terms and the pledge panel offering gasless and standard pledges:
[docs/screenshot-detail.png](docs/screenshot-detail.png).

## Hackathon requirements

Built for Aevum Builder Challenge #1 on DoraHacks.

| Requirement | Where it is satisfied |
|---|---|
| Contracts deployed on QDay Aevum testnet (chain ID 44005) | Campaign [`0x69C5…a5c4`](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4) and CampaignProfiles [`0x3D0E…8ba3`](https://explorer-test.qday.info/address/0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3). See [Live on Aevum testnet](#live-on-aevum-testnet). |
| Deployed source is identifiable | Campaign from commit [`a0b852d`](https://github.com/BhariGowda/Summitpay-QDay/commit/a0b852d95829beb608766c734b8799c8524ce4a7), CampaignProfiles from [`7383d6c`](https://github.com/BhariGowda/Summitpay-QDay/commit/7383d6c6bfbd91caff7b27a248681516c2959f3f), both clean trees at deploy. Verify in 2 minutes: [docs/VERIFY.md](docs/VERIFY.md) |
| Working demo on chain | 32 transactions, all receipt status 1, with explorer links in [docs/DEMO.md](docs/DEMO.md#transactions): the first two campaigns, the [relay check](docs/DEMO.md#frontend-relay-check), the [profiles](docs/DEMO.md#profiles-set) and the [video run](docs/DEMO.md#video-demo-transactions) |
| Live web app | https://summitpay.vercel.app, built from `web/` (see [Hosted copy](#hosted-copy)) |
| Demo video | [Watch the 2-minute demo](https://youtu.be/Bu3yHFK7gfM) |
| Open source, reused code credited | MIT [LICENSE](LICENSE), built on qday-io/aevum-starter-kit (see [Credits](#credits)), third-party licenses in [NOTICE.md](NOTICE.md) |

## Why

Two things bother me about crowdfunding with stablecoins on a new chain:

- A backer who holds tUSD8 but no tQDAY can't pledge, because every transaction needs gas. They
  should be able to back a campaign with a signature alone.
- A creator shouldn't get anything unless the campaign actually works. Funds go to the
  beneficiary only if the goal is met by the deadline. Otherwise every backer takes their pledge
  back.

It started from wanting all-or-nothing funding for an expedition to an 8,000 m peak:
EverestOrBust, which is the profile on campaign #1. On testnet it is a demo only, with test tokens
and no real fundraise.

SummitPay is one contract, `Campaign.sol`, plus a web app and a relay route that pays the gas for
backers. A second, separate contract, `CampaignProfiles.sol`, lets each campaign's beneficiary
attach a title, organizer, bio and link. It is metadata only and cannot touch Campaign's money.

## Live on Aevum testnet

| | |
|---|---|
| Network | QDay Aevum Testnet, chain ID 44005 |
| Campaign contract | [`0x69C55160949e1A3F3D343f1d56ea488486Eba5c4`](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4) |
| Deploy tx | [`0xb59e0bae…84b207`](https://explorer-test.qday.info/tx/0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207), block 4929124 |
| Deploy commit | [`a0b852d`](https://github.com/BhariGowda/Summitpay-QDay/commit/a0b852d95829beb608766c734b8799c8524ce4a7) (clean tree at deploy) |
| Token | tUSD8 [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483), 6 decimals |
| CampaignProfiles | [`0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3`](https://explorer-test.qday.info/address/0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3), pointed at the Campaign above |
| Profiles deploy tx | [`0x3ac70fd9…2a522d`](https://explorer-test.qday.info/tx/0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d), block 5087977 |
| Profiles deploy commit | [`7383d6c`](https://github.com/BhariGowda/Summitpay-QDay/commit/7383d6c6bfbd91caff7b27a248681516c2959f3f) (clean tree at deploy) |

The Aevum explorer can't verify source yet, so check `contracts/src/Campaign.sol` and
`contracts/src/CampaignProfiles.sol` at their deploy commits instead. The deployed runtime code of
both contracts matches a build of its deploy commit byte for byte: Campaign at `a0b852d` and
CampaignProfiles at `7383d6c`, with each contract's immutable masked and the metadata hash
included in the comparison. The steps and their output are in
[docs/VERIFY.md](docs/VERIFY.md#bytecode-match).

[docs/DEMO.md](docs/DEMO.md) lists every demo transaction with explorer links: one campaign that
met its goal and was withdrawn, one that missed and was refunded, a gasless pledge sent
through the web app's relay route, the profiles set on campaigns 1 to 3, and the run recorded for
the demo video (campaign #4 created, given a profile and funded by a gasless pledge, and
campaign #3 withdrawn). The machine-readable record is
[deployments/aevum-testnet.json](deployments/aevum-testnet.json), and the web app reads the
contract address from that file.

## How it works

### Lifecycle

1. **Create.** Anyone calls `createCampaign(goal, deadline, beneficiary)`. The goal must be above
   zero, the beneficiary can't be the zero address, and the deadline must be in the future and at
   most 365 days out. The terms never change after that, and there is no cancel.
2. **Pledge.** Until the deadline, backers pledge tUSD8, either with `approve` then `pledge`, or
   gasless with `pledgeWithAuthorization`. The tokens stay in the contract.
3. **Deadline.** The outcome is fixed at the deadline: the campaign succeeded if and only if
   `pledged >= goal`. Nothing settles before it, even if the goal is met early.
4. **Withdraw or refund.** If it succeeded, only the beneficiary can `withdraw`, once, and gets
   the full amount. If it failed, each backer calls `refund` and gets back exactly what they
   pledged.

`getCampaign(id).pledged` is the total ever pledged and refunds don't reduce it. What a failed
campaign still owes is the sum of `pledgeOf(id, backer)`, which is what the web app shows.

### Gasless pledges

```mermaid
sequenceDiagram
    actor Backer
    participant App as Web app
    participant Relay as Relay route
    participant Campaign
    participant Token as tUSD8

    Backer->>App: Choose campaign and amount
    App->>Campaign: authorizationNonce(id, backer, amount, salt)
    Campaign-->>App: nonce
    App->>Backer: Sign ReceiveWithAuthorization (to = Campaign)
    Backer-->>App: Signature, no transaction
    App->>Relay: POST id, backer, amount, salt, validity window, signature
    Relay->>Campaign: Check chain, campaign open, nonce unused, signer, balance, then simulate
    Relay->>Campaign: pledgeWithAuthorization (relayer pays gas)
    Campaign->>Token: receiveWithAuthorization(backer, Campaign, amount, ..., nonce, v, r, s)
    Token-->>Campaign: amount transferred
    Campaign-->>Relay: Pledged event, credited to the backer
```

The backer signs an EIP-3009 `ReceiveWithAuthorization` for tUSD8 with `to` set to the Campaign
contract and never sends a transaction.

- The nonce is `authorizationNonce(id, from, amount, salt)`, computed by the contract as
  `keccak256(abi.encode(address(this), block.chainid, id, from, amount, salt))`. The caller passes
  only the salt, so a signature fails on any other campaign, contract, chain, amount or backer.
- `receiveWithAuthorization` only lets the payee (Campaign) redeem it. Someone who copies the
  signature can only submit it through Campaign, which pledges exactly what the backer signed,
  credited to the backer.
- tUSD8 marks each nonce as used, so a signature works once. A new pledge needs a new salt.

The relay route (`web/src/app/api/relay/pledge/route.ts`) only ever calls
`Campaign.pledgeWithAuthorization` on the configured contract, and the request carries no target
address or calldata. It runs the checks in the diagram before sending, rate limits by IP and by
backer, and sets a minimum pledge so it can't be used to burn its gas on dust.

## Campaign profiles

`CampaignProfiles.sol` is deployed separately and takes the Campaign address as an immutable
constructor argument. Campaign was not modified or redeployed for it.

- `setProfile(id, title, organizer, bio, link)` can only be called by the address
  `Campaign.getCampaign(id)` returns as beneficiary, at any time, and replaces the whole profile.
  Unknown ids revert. `getProfile(id)` returns the stored profile, or an empty one with
  `updatedAt == 0`.
- Limits in bytes: title 1 to 80 (required), organizer up to 60, bio up to 500, link up to 200 and
  starting with `https://` or `http://` when given.
- It only reads Campaign and holds no funds, so a profile can never change a goal, deadline,
  beneficiary, pledge, withdrawal or refund. No owner, no admin, no upgrade.

**Trust model.** A profile is the beneficiary's own claim. Nobody verifies the organizer, the bio
or the link, and the beneficiary can change all of it at any time. Campaign stays the source of
truth for terms and money, and the app labels profiles that way. It renders every field as plain
text and only makes a link clickable after checking it again in the browser (http or https, a
real host, no credentials or hidden characters), with the full host shown next to it.

## Security

Summary of [docs/SECURITY.md](docs/SECURITY.md), which has the full threat model.

- **No admin.** Campaign has no owner, pause or upgrade. Tokens leave only through `withdraw` (to
  the beneficiary) and `refund` (to the backer who pledged).
- **No double payout.** State changes before every transfer, every token-moving function is
  `nonReentrant` (storage-based guard, since Aevum runs Shanghai with no `TSTORE`), and success and
  failure are mutually exclusive on a value frozen at the deadline. The invariant suite checks
  that the contract always holds at least pledges minus refunds minus withdrawals.
- **Signatures are bound and single use.** See the gasless flow above. Fork tests against the
  real tUSD8 check that a signature fails on another campaign, can't be redirected by someone who
  copies it, and credits exactly the signer when a relayer submits it.
- **Pledge authorizations are not post-quantum.** tUSD8's source isn't verified on the explorer,
  so I read the deployed implementation behind its proxy
  (`0xd6be708f41b07b2f4a7b48889b8e16626e317597`). It checks EIP-3009 signatures through a linked
  `SignatureChecker` library (`0x494c46803476df46e000c0cac67bc8aa1ca2ba60`,
  `isValidSignatureNow`). For a signer with no code, which is every backer in the demo, that
  library calls the `ecrecover` precompile: secp256k1 ECDSA, with low-`s` and `v` checks. So a
  gasless pledge is authorized by a classical ECDSA signature whatever account scheme the chain
  itself uses. Signers with code are sent to ERC-1271 `isValidSignature` instead, which was not
  tested through Campaign.
- **The tUSD8 issuer can freeze settlement.** tUSD8 is an upgradeable proxy with `pause()` and
  `blacklist()`, all held by `0x94ef5dB164e7BBf4149e298c5588C035Ea8E9C05`. While it is paused, refunds
  and withdrawals revert until it is unpaused. A blacklisted backer can't receive their refund
  (other backers are unaffected), and a blacklisted beneficiary leaves a successful campaign's funds
  stuck. An upgrade could change the token's behaviour entirely.
- **Stranded funds stay stranded.** Tokens sent straight to the contract, or through the wrong
  EIP-3009 type (`TransferWithAuthorization`), are never credited as a pledge and never paid out.
  The web app only ever builds `ReceiveWithAuthorization`.
- **Profiles are claims, not identity.** CampaignProfiles data is written by each beneficiary,
  unverified and changeable at any time. It can't affect funds. The web app renders it as plain
  text and validates links before showing them (see [Campaign profiles](#campaign-profiles)).
- **Not audited.** No external audit or formal verification. Creators can't cancel, backers can't
  exit early, and funds can be locked for up to 365 days.

## Tests

SummitPay's own contracts: **87 local tests and 16 fork tests, all passing.** In
[public CI](https://github.com/BhariGowda/Summitpay-QDay/actions/workflows/ci.yml) the local tests
re-run on every push and the fork tests on every push to `main`; the counts appear in the run
summary under Actions.

| Suite | File | Tests |
|---|---|---|
| Campaign unit | `contracts/test/Campaign.t.sol` | 50 |
| Campaign fuzz | `contracts/test/Campaign.t.sol` | 4 (256 runs each) |
| Campaign invariant | `contracts/test/CampaignInvariant.t.sol` | 3 (128 runs, 8,192 calls each) |
| CampaignProfiles unit | `contracts/test/CampaignProfiles.t.sol` | 25 |
| CampaignProfiles fuzz | `contracts/test/CampaignProfiles.t.sol` | 5 (256 runs each) |
| Campaign fork, real tUSD8 | `contracts/test/fork/CampaignFork.t.sol` | 9 |
| CampaignProfiles fork, deployed Campaign | `contracts/test/fork/CampaignProfilesFork.t.sol` | 7 |

The starter kit's Checkout tests still run alongside them and pass: 11 local
(`contracts/test/Checkout.t.sol`, 10 unit and 1 fuzz) and 3 fork (`contracts/test/fork/AevumFork.t.sol`).
With those, `forge test` runs 98 local and 19 fork tests (solc 0.8.24, `evm_version = "shanghai"`),
and `node tools/check-shanghai.mjs` passes on all 8 bytecode blobs from `contracts/src`.

Front end: typecheck, lint (0 errors) and the production `next build` pass.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the local tests on every push and
pull request: unit, fuzz and invariant, the Shanghai check, and the web typecheck, lint and build.
The fork tests run on every push to `main` (or by hand) against the public RPC. Only RPC or network
errors are retried, up to 3 attempts; a failing test fails the run
([`.github/scripts/fork-tests.sh`](.github/scripts/fork-tests.sh)).

```bash
# unit, fuzz and invariant (no network)
cd contracts && forge test --no-match-path 'test/fork/*' -vv      # or: make test

# fork tests against the live tUSD8 on Aevum (reads the public RPC, spends nothing)
cd contracts && forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info -vv   # or: make test-fork

# web app and examples
pnpm -r typecheck
pnpm --filter web lint
pnpm build
```

## Run it yourself

You need Node 22+, pnpm and Foundry.

```bash
make install    # Solidity libs (git submodules) and JS packages
make build      # compile, then check the bytecode is Shanghai-safe
```

### Contracts

The contract is already live (see above). To deploy your own copy to Aevum testnet from a
Foundry keystore:

```bash
cd contracts && forge script script/DeployCampaign.s.sol --rpc-url aevum --legacy \
  --account <keystore> --password-file <file> --broadcast
```

CampaignProfiles has its own script, which only deploys against the existing Campaign:

```bash
cd contracts && forge script script/DeployCampaignProfiles.s.sol --rpc-url aevum --legacy \
  --account <keystore> --password-file <file> --broadcast
```

### Demo script

`examples/src/campaign-demo.ts` runs the full lifecycle on testnet and writes the record. The
backers' mnemonic is read at runtime from `DEMO_MNEMONIC_FILE` (default
`~/.aevum-demo-mnemonic`, outside the repo), and deployer transactions are signed by `cast` from
the keystore.

```bash
pnpm example campaign-demo record-deploy   # check the deploy over RPC, write the record
pnpm example campaign-demo run             # fund wallets, run both campaigns, settle, verify
pnpm example campaign-demo verify          # re-check every recorded tx and the accounting
```

`examples/src/campaign-profiles.ts` does the same for CampaignProfiles. `set` signs with the
beneficiary (mnemonic index 3), only for ids that exist and belong to it, checks it has gas for
every profile plus one later withdraw, and reads each profile back before recording it.

```bash
pnpm example campaign-profiles record-deploy   # check the deploy over RPC, add it to the record
DRY_RUN=1 pnpm example campaign-profiles set   # all checks and the gas budget, nothing sent
pnpm example campaign-profiles set             # set the profiles
pnpm example campaign-profiles verify          # re-check the deploy, every tx and every profile
```

### Web app

```bash
cp web/.env.example web/.env.local   # gitignored. Set RELAYER_PRIVATE_KEY to enable gasless pledges
pnpm dev                             # http://localhost:3000
```

The Campaign and CampaignProfiles addresses come from `deployments/aevum-testnet.json`, so
nothing else needs to be set for Aevum testnet. Without `RELAYER_PRIVATE_KEY` the app still works and only offers the standard
approve and pledge. Use a fresh wallet with a little tQDAY for the relayer, never one that holds
anything of value. Test tokens come from the QDay Discord faucet (`/faucet <address>`) or
https://faucet.qday.info.

Pages:

- `/campaigns`: every campaign with its profile title and organizer (or "Campaign #N"), goal,
  pledged, countdown and status (active, successful, failed, withdrawn), plus a form to start one.
  Inputs are checked the same way the contract checks them, and its custom errors are shown in
  plain words. After a campaign is created, the beneficiary's wallet is offered an optional
  profile step it can skip; the campaign exists either way.
- `/campaigns/<id>`: the profile (title, organizer, bio, link with its full host), the terms
  from Campaign, pledge (gasless or standard), withdraw if you are the beneficiary of a
  successful campaign, refund if you backed a failed one, and the campaign's full transaction
  history (creation, pledges, gasless pledges with their relayer, withdrawal, refunds, profile
  updates) with explorer links. The beneficiary can add or edit the profile here. A campaign
  without a profile, or one whose profile can't be read, still shows everything else.
- `/setup`: the kit's checklist for wallet, network, balances and contract.

With the dev server running, `pnpm example relay-check` sends one real gasless pledge through the
relay route on a new 0.1 tUSD8 campaign and checks the result on chain. The run recorded in
[docs/DEMO.md](docs/DEMO.md#frontend-relay-check) confirmed with status 1.

The kit's Checkout example (`/checkout`, `/activity` and `api/relay`) is still in the code, but no
Checkout is deployed for this app, so those pages aren't in the menu.

#### Hosted copy

https://summitpay.vercel.app is this app deployed with the Vercel CLI. `web/vercel.json` holds the
build settings. The app imports `packages/aevum` and `deployments/aevum-testnet.json` from outside
`web/`, so the project's root directory and source-file setting, which Vercel only takes at project
level, were set with
`vercel project update summitpay --root-directory web --source-files-outside-root-directory`.
`.vercelignore` keeps `.env` files out of the upload. Production environment: `RELAYER_PRIVATE_KEY`
(sensitive, a wallet used only by the hosted app, see
[docs/SECURITY.md](docs/SECURITY.md#hosted-app-relayer)) and
`TRUSTED_IP_HEADER=x-vercel-forwarded-for`. `NEXT_PUBLIC_WC_PROJECT_ID` is not set, so the hosted app
offers browser extension wallets only, without a WalletConnect QR code.

## What's next

- Deploy to QDay mainnet when it launches in February 2027.
- Replace the web app's `eth_getLogs` scanning (transaction history, and the backer list behind
  refund totals) with an indexer.
- Add a post-quantum authorization path for gasless pledges, since the EIP-3009 path is ECDSA
  (see [Security](#security)).
- Move the hosted relayer's rate limits, daily cap and in-flight guard to shared, durable storage,
  with an atomic idempotency key per authorization nonce, before it pays gas with anything of value
  (see [docs/SECURITY.md](docs/SECURITY.md#hosted-app-relayer)).
- Get an external audit before any real funds are involved.

## Credits

Built on [qday-io/aevum-starter-kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).
Its [LICENSE](LICENSE) is kept unchanged. [NOTICE.md](NOTICE.md) lists the third-party
licenses, including the two lint packages this project added.

Built for Aevum Builder Challenge #1 on DoraHacks.

Author: Bhari ([GitHub](https://github.com/BhariGowda), [X](https://x.com/gowdabhari)).
