# SummitPay

All-or-nothing crowdfunding in tUSD8 on QDay Aevum testnet, with gasless pledges.

## Why

Two things bother me about crowdfunding with stablecoins on a new chain:

- A backer who holds tUSD8 but no tQDAY can't pledge, because every transaction needs gas. They
  should be able to back a campaign with a signature alone.
- A creator shouldn't get anything unless the campaign actually works. Funds go to the
  beneficiary only if the goal is met by the deadline. Otherwise every backer takes their pledge
  back.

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
`contracts/src/CampaignProfiles.sol` at their deploy commits instead. For CampaignProfiles the
deployed runtime code was also compared with a local build and matches byte for byte (with the
immutable Campaign address filled in).

[docs/DEMO.md](docs/DEMO.md) lists every demo transaction with explorer links: one campaign that
met its goal and was withdrawn, one that missed and was refunded, a gasless pledge sent
through the web app's relay route, and the profiles set on campaigns 1 to 3. The machine-readable record is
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

The backer signs an EIP-3009 `ReceiveWithAuthorization` for tUSD8 with `to` set to the Campaign
contract. They never send a transaction.

- The signed nonce is `authorizationNonce(id, from, amount, salt)`, which the contract computes as
  `keccak256(abi.encode(address(this), block.chainid, id, from, amount, salt))`. The caller passes
  the salt, never the nonce. A signature made for one campaign fails signature recovery on any
  other campaign, contract or chain, or for any other amount or backer.
- `receiveWithAuthorization` only lets the payee (`to`) redeem the signature, and the payee is
  Campaign. Someone who copies the signature can't turn it into a plain transfer. All they can do
  is submit it through Campaign, which pledges exactly what the backer signed, credited to the
  backer.
- tUSD8 marks each nonce as used, so a signature works once. A new pledge needs a new salt.

In the web app, the relay route (`web/src/app/api/relay/pledge/route.ts`) submits the pledge and
pays the gas. It only ever calls `Campaign.pledgeWithAuthorization` on the configured contract, and
the request carries no target address or calldata. Before sending, it checks the chain ID against the
RPC, that the campaign exists and is still open, that the nonce is unused, that the signature
recovers to the backer, and that the backer holds the amount. Then it simulates the call. It also
rate limits by IP and by backer and sets a minimum pledge, so it can't be used to burn its gas on
dust.

### Campaign profiles

`CampaignProfiles.sol` is deployed separately and takes the Campaign address as an immutable
constructor argument. Campaign was not modified or redeployed for it.

- `setProfile(id, title, organizer, bio, link)` can only be called by the address
  `Campaign.getCampaign(id)` returns as beneficiary, at any time, and replaces the whole profile.
  Unknown ids revert. `getProfile(id)` returns the stored profile, or an empty one with
  `updatedAt == 0`.
- Limits are in bytes: title 1 to 80 (required), organizer up to 60, bio up to 500, link up to
  200 and starting with `https://` or `http://` when given.
- It only reads Campaign and holds no funds, so a profile can never change a goal, deadline,
  beneficiary, pledge, withdrawal or refund. No owner, no admin, no upgrade.

**Trust model.** A profile is the beneficiary's own claim. Nobody verifies the organizer's
identity, the bio or the link, and the beneficiary can change all of it at any time. Campaign
stays the source of truth for terms and money, and the app labels profiles that way. It renders
every profile field as plain text and only makes a link clickable after checking it again in the
browser (http or https, a real host, no credentials or hidden characters), with the full host
shown next to it.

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
  text and validates links before showing them (see "Campaign profiles" above).
- **Not audited.** No external audit or formal verification. Creators can't cancel, backers can't
  exit early, and funds can be locked for up to 365 days.

## Tests

Current counts, from the latest run:

| Suite | File | Tests |
|---|---|---|
| Campaign unit | `contracts/test/Campaign.t.sol` | 50 |
| Campaign fuzz | `contracts/test/Campaign.t.sol` | 4 (256 runs each) |
| Campaign invariant | `contracts/test/CampaignInvariant.t.sol` | 3 (128 runs, 8,192 calls each) |
| Campaign fork, real tUSD8 | `contracts/test/fork/CampaignFork.t.sol` | 9 |
| CampaignProfiles unit | `contracts/test/CampaignProfiles.t.sol` | 25 |
| CampaignProfiles fuzz | `contracts/test/CampaignProfiles.t.sol` | 5 (256 runs each) |
| CampaignProfiles fork, deployed Campaign | `contracts/test/fork/CampaignProfilesFork.t.sol` | 7 |
| Kit Checkout unit and fuzz | `contracts/test/Checkout.t.sol` | 11 (10 unit, 1 fuzz) |
| Kit fork | `contracts/test/fork/AevumFork.t.sol` | 3 |

That is 98 local tests and 19 fork tests, all passing (`forge test` with solc 0.8.24,
`evm_version = "shanghai"`), and `node tools/check-shanghai.mjs` passes on all 8 bytecode blobs
from `contracts/src`.

Front end, from the same run: `pnpm -r typecheck` passes for `web` and `examples`,
`pnpm --filter web lint` reports 0 errors and 4 warnings (all `react-hooks/set-state-in-effect`
in `lib/network.tsx` and `app/checkout/page.tsx`, which predate the profiles work), and
`pnpm build` (production `next build`) succeeds.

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

## Credits

Built on [qday-io/aevum-starter-kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).
Its [LICENSE](LICENSE) is kept unchanged. [NOTICE.md](NOTICE.md) lists the third-party
licenses, including the two lint packages this project added.

Built for Aevum Builder Challenge #1 on DoraHacks.
