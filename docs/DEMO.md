# Campaign on Aevum testnet: demo run

Four campaigns on the live Aevum testnet (chain 44005). The first run created two, one that
reaches its goal and one that doesn't. Later runs added #3, funded through the web app's relay
route, and #4, created and funded for the demo video. The sections below are in the order the runs
happened, and each describes the state at the time it was written; [Current state](#current-state)
has the state now. Every transaction below was confirmed over RPC with receipt status 1 before it
was recorded. The machine-readable record is [`deployments/aevum-testnet.json`](../deployments/aevum-testnet.json).

The web app is live at https://summitpay.vercel.app. See [Hosted web app](#hosted-web-app) at the end.

## Current state

Read from the RPC on 2026-12-09 at block 5305916. Amounts in tUSD8.

| Campaign | Goal | Pledged | Outcome | Withdrawn / refunded | Deadline (UTC) |
|---|---|---|---|---|---|
| #1 | 1 | 1.1 | Successful | 1.1 withdrawn by the beneficiary (block 4929796) | 2026-12-05 09:25:03 |
| #2 | 3 | 0.8 | Failed | Both backers refunded 0.4 each (blocks 4929801 and 4929806); `pledgeOf` is 0 for both | 2026-12-05 09:25:09 |
| #3 | 0.1 | 0.1 | Successful | 0.1 withdrawn by the beneficiary (block 5284122) | 2026-12-06 14:09:56 |
| #4 | 0.2 | 0.2 | Reached its goal. After its deadline it is successful and awaits withdrawal by the beneficiary | Not withdrawn at block 5305916 | 2026-12-10 13:10:00 |

- **32 demo transactions**, all with receipt status 1 (re-checked at the read above): 19 in the
  [first run](#transactions), 4 in the [relay check](#frontend-relay-check), the CampaignProfiles
  deploy and 3 profiles in [Campaign Profiles](#campaign-profiles), and 5 in the
  [video run](#video-demo-transactions).
- **Setup, counted separately:** 1 transaction funding the hosted app's relayer with 0.05 tQDAY
  (block 5295132, see [Hosted web app](#hosted-web-app)), and 2 creating campaign #5 and setting
  its profile (see [Open campaign for judges](#open-campaign-for-judges)).
- **Pledges:** 6, totalling 2.2 tUSD8. Three standard (backer 1 on #1 and #2, backer 3 on #2) and
  three gasless by backer 2 (0.5 on #1, 0.1 on #3, 0.2 on #4). Backer 2 still has nonce 0 and
  0 tQDAY.
- **Settled:** 1.2 tUSD8 withdrawn (#1 and #3) and 0.8 refunded (#2). The contract holds
  0.2 tUSD8, exactly what #4 holds: 2.2 - 1.2 - 0.8 = 0.2.
- **Profiles:** set on all four campaigns.

The pledge, withdrawal and refund figures come from the contract's `Pledged`, `Withdrawn` and
`Refunded` events, and the `Pledged` amounts for each campaign add up to its `pledged` field, so
there are no pledges missing from this list.

## Contract

| | |
|---|---|
| Network | QDay Aevum Testnet, chain ID 44005 |
| Campaign | [`0x69C55160949e1A3F3D343f1d56ea488486Eba5c4`](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4) |
| Deploy tx | [`0xb59e0bae…84b207`](https://explorer-test.qday.info/tx/0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207), block 4929124, status 1 |
| Source | `contracts/src/Campaign.sol` at commit `a0b852d95829beb608766c734b8799c8524ce4a7` (clean tree at deploy) |
| Token | tUSD8 [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483), 6 decimals. `token()` on the deployed contract returns this address. |

The source is **not verified on the explorer**: the Aevum explorer's verifier is not available
yet (see the README). Check the source against the commit above instead.

## Wallets

Addresses only. Backers and the beneficiary are fresh test wallets made for this demo.

| Role | Address |
|---|---|
| Deployer, campaign creator, gasless relayer | `0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617` |
| Backer 1 (approve + pledge) | `0x5be1b40C3B74E461e150abA88Ea02D5c10Ffcb1d` |
| Backer 2 (gasless, holds no tQDAY) | `0x07348051Aa51b91219278de166E8294d84712a1d` |
| Backer 3 (approve + pledge) | `0x8FB119Bf2Da0D96eAaD6Ad96AD12cae10FEC241b` |
| Beneficiary of both campaigns | `0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE` |

This table covers the first run. The same beneficiary is also the beneficiary of #3 and #4, and
created #4 itself. Later runs used two more relayers, listed in the
[relay check](#frontend-relay-check) and [Hosted web app](#hosted-web-app).

## Campaign A (id 1): reaches its goal

- Goal 1 tUSD8, deadline 1796462703 (2026-12-05 09:25:03 UTC).
- Backer 1 pledged 0.6 tUSD8 with approve + `pledge`.
- Backer 2 pledged 0.5 tUSD8 without sending a transaction. They signed an EIP-3009
  `ReceiveWithAuthorization` off chain, with the nonce taken from
  `authorizationNonce(1, backer2, 500000, salt)` (nonce `0x14b03125…1ea63b`). The deployer
  submitted `pledgeWithAuthorization` and paid the gas. Backer 2's nonce is still 0 and
  their tQDAY balance is still 0.
- Total pledged 1.1 tUSD8, at or above the goal. `isSuccessful(1)` is true.
- After the deadline (the withdraw landed in a block with timestamp 1796462714), the beneficiary
  withdrew 1.1 tUSD8. `withdrawn` is true and the beneficiary holds 1.1 tUSD8.

## Campaign B (id 2): misses its goal

- Goal 3 tUSD8, deadline 1796462709 (2026-12-05 09:25:09 UTC).
- Backers 1 and 3 pledged 0.4 tUSD8 each. Total pledged 0.8, under the goal.
  `isSuccessful(2)` is false.
- After the deadline (block timestamps 1796462719 and 1796462724), each backer called `refund`
  themselves and got back 0.4 tUSD8. `pledgeOf(2, backer)` is now 0 for both.
- `getCampaign(2).pledged` still reads 0.8. That is by design: the contract keeps the campaign
  total as a historical figure and tracks refunds by zeroing `pledgeOf`.

## Transactions

All of them confirmed with receipt status 1 (checked with viem and with `cast receipt`).

| What | Block | Tx |
|---|---|---|
| Deploy Campaign | 4929124 | [`0xb59e0bae…84b207`](https://explorer-test.qday.info/tx/0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207) |
| Send backer1 0.02 tQDAY for gas | 4929161 | [`0x466184b9…a88274`](https://explorer-test.qday.info/tx/0x466184b9ce5917dacaebf6f6a225fa7485c5c56de1bcc5db520c0fb42ea88274) |
| Send backer3 0.02 tQDAY for gas | 4929167 | [`0x63455fc5…d748a6`](https://explorer-test.qday.info/tx/0x63455fc55766f7f8980b676570b4db02d8293cd4821a9fccea4f27f2fad748a6) |
| Send beneficiary 0.02 tQDAY for gas | 4929173 | [`0xae25991c…52b906`](https://explorer-test.qday.info/tx/0xae25991cd2a70a9df738a89d4812c3b2e7c1bcec4ba6d2d96756521f1c52b906) |
| Send backer1 1 tUSD8 | 4929178 | [`0xf26edb9a…59af09`](https://explorer-test.qday.info/tx/0xf26edb9ab7d8a44c6da6b148cbdce91231d82e9f568cff83d94bc55ec459af09) |
| Send backer2 0.5 tUSD8 | 4929184 | [`0x71f3feaa…f44dcb`](https://explorer-test.qday.info/tx/0x71f3feaa546ddcd612265c4985cd5f753bdb9024e1fcde1dfa8e703608f44dcb) |
| Send backer3 0.4 tUSD8 | 4929190 | [`0xa2871815…dc10d6`](https://explorer-test.qday.info/tx/0xa28718159fec4801dbed7ec452306277b4de7bf76c73e647bcc6bf633ddc10d6) |
| Create campaign A: goal 1 tUSD8, deadline 2026-12-05T09:25:03.000Z | 4929196 | [`0x72bd9344…7d4079`](https://explorer-test.qday.info/tx/0x72bd93448778a009e43873fe057d823dab4be098ee3eaa771ad003e4297d4079) |
| Create campaign B: goal 3 tUSD8, deadline 2026-12-05T09:25:09.000Z | 4929201 | [`0xdf8d814d…fc8d5b`](https://explorer-test.qday.info/tx/0xdf8d814dc75ac22e25e12ce2aa3ec9f98c34de85e47c95110809f55622fc8d5b) |
| backer1 approves 0.6 tUSD8 to Campaign | 4929207 | [`0x03425614…caca48`](https://explorer-test.qday.info/tx/0x0342561459da56837d17f151725ebc6a4487287f27bd45c74cfbd59c23caca48) |
| backer1 pledges 0.6 tUSD8 to campaign A (#1) | 4929212 | [`0x86d7e762…ad33b4`](https://explorer-test.qday.info/tx/0x86d7e7627afed587d5d6f756eb8b12b6cb6181029f1dfd5578c7653176ad33b4) |
| Deployer relays backer2's signed 0.5 tUSD8 pledge to campaign A (#1) | 4929219 | [`0xc7da6344…5d4614`](https://explorer-test.qday.info/tx/0xc7da63442330c8c65e6bcc6b04df46dc6a59bfda5c4cd04ba3906bcd8a5d4614) |
| backer1 approves 0.4 tUSD8 to Campaign | 4929225 | [`0x7d6b79bd…8487fc`](https://explorer-test.qday.info/tx/0x7d6b79bddff6fdcba73f6916dec8b355ab1a78de3d6c0232e29d7593008487fc) |
| backer1 pledges 0.4 tUSD8 to campaign B (#2) | 4929232 | [`0x55deed89…a8ed82`](https://explorer-test.qday.info/tx/0x55deed89de67bfd3ba5c546fc79b81aff9e12063da1d306932bffe6aa7a8ed82) |
| backer3 approves 0.4 tUSD8 to Campaign | 4929237 | [`0x7513b821…de7766`](https://explorer-test.qday.info/tx/0x7513b8218b371c554cedfd1e9334d72925ae2baa7b82da676f53289e3bde7766) |
| backer3 pledges 0.4 tUSD8 to campaign B (#2) | 4929243 | [`0x70f6fb11…92b164`](https://explorer-test.qday.info/tx/0x70f6fb11d4340d0c11946fdc3fcbefce574ae11e4323dd5fbd2ab1c70192b164) |
| Beneficiary withdraws 1.1 tUSD8 from campaign A (#1) | 4929796 | [`0x9b5d6179…b855bb`](https://explorer-test.qday.info/tx/0x9b5d6179557b78bffc52c2d9bb9b829edfef6f2a0713f96770ac034c6bb855bb) |
| backer1 takes a refund of 0.4 tUSD8 from campaign B (#2) | 4929801 | [`0x97a65753…2cfbcb`](https://explorer-test.qday.info/tx/0x97a65753309eba8f9bbc820ec03f9148f8e312f028764ae5ec56658f2d2cfbcb) |
| backer3 takes a refund of 0.4 tUSD8 from campaign B (#2) | 4929806 | [`0x4a4febbf…b5dd49`](https://explorer-test.qday.info/tx/0x4a4febbfb2b5080ddf1eed0ff52514225c3488571b82c6acfa9629f458b5dd49) |

## Accounting

Campaign.sol has no global counters (no total pledged, refunded or withdrawn), so these totals
come from the contract's `Pledged`, `Withdrawn` and `Refunded` events and per-campaign state, read
at block 4929814. Each campaign's `Pledged` events add up to its `pledged` field.

| | tUSD8 |
|---|---|
| Total recorded pledges | 1.9 (A 1.1, B 0.8) |
| Withdrawn by beneficiaries | 1.1 (campaign A) |
| Refunded to backers | 0.8 (campaign B) |
| Outstanding liabilities | 0 |
| Contract token balance | 0 |
| Surplus (balance minus liabilities) | 0 |

Pledges minus withdrawals minus refunds equals the outstanding liabilities: 1.9 - 1.1 - 0.8 = 0.
The contract holds exactly what it owes. No tokens reached it outside the pledge flow, so there is
no surplus to explain.

## Final balances (block 4929814)

| Wallet | Address | tQDAY | tUSD8 | Nonce |
|---|---|---|---|---|
| deployer | `0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617` | 0.938646383 | 3.1 | 10 |
| backer1 | `0x5be1b40C3B74E461e150abA88Ea02D5c10Ffcb1d` | 0.019597664 | 0.4 | 5 |
| backer2 | `0x07348051Aa51b91219278de166E8294d84712a1d` | 0 | 0 | 0 |
| backer3 | `0x8FB119Bf2Da0D96eAaD6Ad96AD12cae10FEC241b` | 0.01979339 | 0.4 | 3 |
| beneficiary | `0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE` | 0.019920457 | 1.1 | 1 |

The deployer started with 1 tQDAY and 5 tUSD8. It sent 0.06 tQDAY and 1.9 tUSD8 to the demo
wallets and spent about 0.0014 tQDAY on gas. Its balance never dropped below the
0.5 tQDAY / 1 tUSD8 floor.

## Reproducing it

```bash
cd contracts && forge script script/DeployCampaign.s.sol --rpc-url aevum --legacy \
  --account <keystore> --password-file <file> --broadcast
pnpm example campaign-demo record-deploy   # checks the deploy over RPC, writes the record
pnpm example campaign-demo run             # funding, both campaigns, settlement, verification
pnpm example campaign-demo verify          # re-checks every recorded tx and the accounting
```

The demo reads the backers' mnemonic at runtime from `DEMO_MNEMONIC_FILE`, which must sit outside
the repo. Deployer transactions are signed by `cast` from a Foundry keystore. Nothing secret is
written to the repo, the record or the logs. Re-running `run` against an existing record skips
steps that were already confirmed. It stops if an earlier transaction was sent but never recorded.

## Frontend relay check

Run on 2026-12-06 against the live testnet, through the web app's relay route
(`web/src/app/api/relay/pledge/route.ts`) on a local `pnpm dev` server, with
`pnpm example relay-check` (`examples/src/relay-check.ts`). The script builds and signs the pledge
the same way the browser does and posts it to the route over HTTP. Every transaction below was
confirmed with receipt status 1 by viem and by `cast receipt`.

The relayer is a new wallet, demo mnemonic index 4, `0x469E8f4F8908820BAeddff14Bd334166CC29FB86`.
Its key lives only in `web/.env.local`, which is gitignored.

| What | Block | Tx |
|---|---|---|
| Deployer sends the relayer 0.05 tQDAY for gas | 5030673 | [`0xf697a27a…4bd1b9`](https://explorer-test.qday.info/tx/0xf697a27a7bab6ad27150e534a102df8307e0e09a4020421d96b65872c34bd1b9) |
| Deployer creates campaign #3: goal 0.1 tUSD8, deadline 1796566196 (2026-12-06 14:09:56 UTC, 10 minutes out), beneficiary `0xAd77…2fdE` | 5031312 | [`0x28fda96e…118819`](https://explorer-test.qday.info/tx/0x28fda96e4b8376dc56c2817b78529f10d8e5317d9dd199634c5aad52cc118819) |
| Deployer sends backer 2 0.1 tUSD8 | 5031319 | [`0x8971e147…e0f182`](https://explorer-test.qday.info/tx/0x8971e1477a0ce1d2034c1b3709a72fbb108643ed999aa50f6bebf9c0dae0f182) |
| Relay route submits backer 2's signed 0.1 tUSD8 pledge to campaign #3 | 5031457 | [`0x85063cd3…480072`](https://explorer-test.qday.info/tx/0x85063cd3987b3a60013f3c5120446fcf166eaa9ecc5952f0921f1edd22480072) |

What was checked on the pledge transaction:

- Receipt status 1, gas used 153,828. Sent by the relayer (`from` is the index 4 wallet), to the
  Campaign contract, with the `pledgeWithAuthorization` selector.
- The `Pledged` event credits backer 2 (`0x07348051Aa51b91219278de166E8294d84712a1d`) with
  0.1 tUSD8 on campaign 3. `pledgeOf(3, backer2)` is 100000 and `getCampaign(3).pledged` is
  100000, at the goal.
- Backer 2 sent nothing: nonce still 0, tQDAY balance still 0. The relayer paid
  0.0001845936 tQDAY and ended with nonce 1, so this was its only transaction.
- The EIP-3009 nonce was `authorizationNonce(3, backer2, 100000, salt)` =
  `0xb1fb1b28…bc95e51`, read from the contract, not built by the client.

Requests the route refused, with nothing sent on chain (the relayer's nonce stayed at 1):

| Request | Response |
|---|---|
| Wrong chain (chainId 1) | 400 "This network isn't enabled in the app." |
| Same signature sent for campaign #1, which has ended | 409 "This campaign has ended…" |
| Salt changed, so the contract derives a different nonce | 400 "The signature doesn't match this campaign, backer and amount." |
| Amount changed to 0.05 tUSD8 | 400 "The signature doesn't match this campaign, backer and amount." |
| Exact replay of the confirmed pledge | 409 "This signature was already used." |

The route also rate limits each backer to 3 pledge requests a minute, which the first attempt at
this run ran into: its probe requests used up backer 2's window and the real pledge got a 429.
Nothing was sent then. The script now pauses between steps, and the second run reused
campaign #3 (`CAMPAIGN_ID=3`). The salt, amount and replay refusals in the table come from requests
made after the route was changed to check the used nonce and the signature before the backer's
balance. Before that change, the same requests were refused for the backer's balance instead,
because backer 2 had already pledged all of its tUSD8.

Campaign #3 was left as it is. After its deadline it is successful and 0.1 tUSD8 waits in the
contract for the beneficiary to withdraw. (Later withdrawn on 2026-12-09, see
[Video demo transactions](#video-demo-transactions).) Deployer after this run: 0.888486215 tQDAY and 3 tUSD8,
above the 0.5 tQDAY / 1 tUSD8 floor.

## Campaign Profiles

`contracts/src/CampaignProfiles.sol` is a second contract that lets each campaign's beneficiary
attach a title, organizer, bio and link to their campaign. It reads the deployed Campaign above
(`getCampaign(id).beneficiary`) to decide who may write, and never writes to it: Campaign was not
changed or redeployed, and its goals, deadlines, beneficiaries, pledges and payouts are exactly
as before. The web app shows profiles on the campaign list and the campaign page.

Profiles are **asserted by the beneficiary, not verified**. Nothing checks that the organizer is
who they say. The beneficiary can replace a profile at any time; the old values stay in the
transaction history. See [SECURITY.md](SECURITY.md#campaign-profiles).

| | |
|---|---|
| CampaignProfiles | [`0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3`](https://explorer-test.qday.info/address/0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3) |
| Deploy tx | [`0x3ac70fd9…2a522d`](https://explorer-test.qday.info/tx/0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d), block 5087977, status 1, gas 763,906 |
| Constructor argument | Campaign [`0x69C55160949e1A3F3D343f1d56ea488486Eba5c4`](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4); `campaign()` on the deployed contract returns it |
| Source | `contracts/src/CampaignProfiles.sol` at commit `7383d6c6bfbd91caff7b27a248681516c2959f3f` (clean tree at deploy) |
| Deployer | `0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617` |

Not verified on the explorer (no verifier on Aevum yet). Instead, the deployed runtime code was
compared byte for byte with a local solc 0.8.24 / Shanghai build of the deploy commit, with the
immutable Campaign address filled in: identical (`runtimeMatchesBuild` in the record).

Before deploying: unit, fuzz and fork suites passing, `check-shanghai` passing, the keystore
resolving to the deployer address, and a gas estimate of 993,077 (doubled for margin) leaving the
deployer at no less than 0.8865 tQDAY and 3 tUSD8, above the 0.5 tQDAY / 1 tUSD8 floor. The
deployer ended at 0.887722309 tQDAY and 3 tUSD8.

### Profiles set

Sent with `pnpm example campaign-profiles set` from the beneficiary wallet (demo mnemonic index 3,
`0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE`), which `getCampaign` returns as the beneficiary of campaigns 1, 2 and 3.
All three ids exist, so none was blocked. Before sending, the script estimated each transaction
and checked the wallet could pay for all three with a 30% margin and still keep gas for one
later `withdraw` of campaign #3 (about 80k gas). Its balance went from 0.019920457 to
0.018696929 tQDAY.

| What | Block | Gas | Tx |
|---|---|---|---|
| Beneficiary sets the profile of campaign #1 | 5088144 | 445,923 | [`0xafcfc625…ab28b2`](https://explorer-test.qday.info/tx/0xafcfc625cefe031a98831e7b63017ef7ad1b3ae54a845aeaf3a18cc1edab28b2) |
| Beneficiary sets the profile of campaign #2 | 5088146 | 377,602 | [`0x52c80a31…46c388`](https://explorer-test.qday.info/tx/0x52c80a31ff8f7f333e490887f7e3f2722a17e76e68a78df608b7b13dd946c388) |
| Beneficiary sets the profile of campaign #3 | 5088150 | 400,003 | [`0xf370daae…351abd`](https://explorer-test.qday.info/tx/0xf370daae9fbb85478da55264c76bb38bbb05df84459c90d334e032b89a351abd) |

Each one: receipt status 1 from viem and from `cast receipt`, sent from the beneficiary, one
`ProfileSet(id, beneficiary)` event, and `getProfile(id)` read back afterwards with all four
fields equal to what was sent and `updatedAt` equal to the block time.
`pnpm example campaign-profiles verify` re-checks all of it.

After the profiles were set, `getCampaign` for ids 1 to 3 returned the same values as before,
and campaign #3 is still successful and not withdrawn: its 0.1 tUSD8 is still waiting for the
beneficiary. (Later withdrawn on 2026-12-09, see
[Video demo transactions](#video-demo-transactions).)

The profiles are demonstration data. Campaign #1's bio says plainly that it is a testnet
demonstration with test tokens and not a live fundraise, and it describes an expedition that has
not happened yet.

**Campaign #1**

| Field | Value |
|---|---|
| Title | EverestOrBust: Spring 2027 Everest summit |
| Organizer | Bhari |
| Bio | Preparing for a spring 2027 attempt on Everest (8,849 m). The plan covers endurance training, acclimatisation climbs, permits and logistics; the expedition has not happened yet. This campaign is a testnet demonstration on QDay Aevum using test tokens (tUSD8). It is not a live fundraise and pledges have no real-world value. |
| Link | https://github.com/BhariGowda |

**Campaign #2**

| Field | Value |
|---|---|
| Title | Demo campaign 2: the refund path |
| Organizer | SummitPay demo |
| Bio | Test campaign that shows the all-or-nothing refund path: it missed its 3 tUSD8 goal, so each backer took back exactly what they pledged. Testnet demonstration with test tokens only, not a real fundraise. |
| Link | https://github.com/BhariGowda/Summitpay-QDay |

**Campaign #3**

| Field | Value |
|---|---|
| Title | Demo campaign 3: a gasless pledge |
| Organizer | SummitPay demo |
| Bio | Test campaign used to check the web app's gasless pledge relay: the backer signed, a relayer paid the gas, and the pledge met the 0.1 tUSD8 goal. Testnet demonstration with test tokens only, not a real fundraise. |
| Link | https://github.com/BhariGowda/Summitpay-QDay |

## Video demo transactions

Recorded on 2026-12-09 for the demo video, on the live testnet, through a local production build
of the web app (`pnpm build`, then `pnpm start`). The browser was driven by Playwright with an
injected EIP-1193 test wallet. It signed in a separate Node process with demo mnemonic index 1
(backer 2) and index 3 (the beneficiary), and would only sign what the recording needed: one
`createCampaign` with a 0.2 tUSD8 goal, one `setProfile` for that campaign, one
`ReceiveWithAuthorization` of at most 0.2 tUSD8 payable to Campaign, and one `withdraw` of
campaign #3. Every transaction below was confirmed with receipt status 1 by viem and by
`cast receipt`.

| What | Block | Gas | Tx |
|---|---|---|---|
| Off camera: beneficiary sends backer 2 0.2 tUSD8 | 5283831 | 62,383 | [`0xfdae5a62…c6531a`](https://explorer-test.qday.info/tx/0xfdae5a62738dc35599b427ef4e10e568f3cf53836babc415a6ab1ee79bc6531a) |
| Beneficiary creates campaign #4: goal 0.2 tUSD8, deadline 1796908200 (2026-12-10 13:10:00 UTC), beneficiary itself | 5283940 | 76,785 | [`0xee3cb9a3…60d83c`](https://explorer-test.qday.info/tx/0xee3cb9a3967dc9e04c7c18d28d94b580c824e397b88850848aab21865d60d83c) |
| Beneficiary sets the profile of campaign #4 | 5283950 | 332,707 | [`0x09a81033…4277ba`](https://explorer-test.qday.info/tx/0x09a81033ace6d4e7e952be2c24f3cd365c819a519afa29c6365c1519784277ba) |
| Relay route submits backer 2's signed 0.2 tUSD8 pledge to campaign #4 | 5284060 | 136,728 | [`0xda5c661b…992950`](https://explorer-test.qday.info/tx/0xda5c661b56861af7ccf9ec390fabe6a548fbec1eb95798c717b371fab8992950) |
| Beneficiary withdraws 0.1 tUSD8 from campaign #3 | 5284122 | 62,443 | [`0x178be01a…f9b322`](https://explorer-test.qday.info/tx/0x178be01a32ad685a1c7428af952b976be3265ed8497972f724fd494bcbf9b322) |

What was checked:

- Backer 2 held 0 tUSD8 before the recording, so the beneficiary sent it exactly 0.2 tUSD8 off
  camera. Backer 2 still holds 0 tQDAY and its nonce is still 0: it sent nothing.
- The pledge was sent by the relayer (`0x469E8f4F8908820BAeddff14Bd334166CC29FB86`, demo mnemonic
  index 4) to Campaign with the `pledgeWithAuthorization` selector (`0x443986d3`). Its `Pledged`
  event credits backer 2 with 0.2 tUSD8 on campaign 4. `pledgeOf(4, backer2)` and
  `getCampaign(4).pledged` are both 200000, equal to the goal. The relayer paid
  0.0001640736 tQDAY.
- Campaign #4's deadline had not passed when this was written, so `isSuccessful(4)` still reads
  false. After 2026-12-10 13:10:00 UTC it is successful and its 0.2 tUSD8 waits for the
  beneficiary. It was not withdrawn.
- The `Withdrawn` event pays the beneficiary 0.1 tUSD8 from campaign 3, and
  `getCampaign(3).withdrawn` is true. This is the 0.1 tUSD8 left waiting after the relay check
  above.
- `getProfile(4)` returns the four fields below, with `updatedAt` 1796821806.
- Nothing else was withdrawn or refunded. The deployer was not used: 0.887722309 tQDAY and
  3 tUSD8, as before. Beneficiary after the recording: 0.0180557474 tQDAY, 1 tUSD8, nonce 8.
  Relayer: 0.0496513328 tQDAY, nonce 2.

**Campaign #4**

| Field | Value |
|---|---|
| Title | EverestOrBust: Base Camp Kit |
| Organizer | Bhari |
| Bio | Base camp kit for the EverestOrBust expedition plan. This is a testnet demonstration on QDay Aevum with test tokens (tUSD8). It is not a live fundraise and pledges have no real-world value. |
| Link | https://github.com/BhariGowda/Summitpay-QDay |

## Hosted web app

https://summitpay.vercel.app, deployed to Vercel production on 2026-12-09 from `web/`. Its relay
route uses its own relayer, a new wallet at demo mnemonic index 5,
`0xd0B4292021a1Fee28d864d020611A26Db9120Be9`, whose key is only a sensitive Vercel environment
variable. Why it holds so little, and what happens when it runs low, is in
[SECURITY.md](SECURITY.md#hosted-app-relayer).

| What | Block | Gas | Tx |
|---|---|---|---|
| Setup, not one of the 32 demo transactions: deployer sends the hosted relayer 0.05 tQDAY | 5295132 | 21,000 | [`0xf1ba5032…75d8e4`](https://explorer-test.qday.info/tx/0xf1ba503272a53e866693b8737ca57ad2e7fac18282c7b7c6a6d7bb43ed75d8e4) |

Receipt status 1. Deployer after it: 0.837701309 tQDAY and 3 tUSD8, above the
0.5 tQDAY / 1 tUSD8 floor.

Checked after the deploy with headless Chromium against the live URL. No wallet was connected and
no transaction or relay request was sent from the hosted site.

- `/campaigns` lists all four campaigns: #1 withdrawn, #2 failed, #3 withdrawn, #4 active at
  100% of its 0.2 tUSD8 goal.
- `/campaigns/1` shows the profile ("EverestOrBust: Spring 2027 Everest summit", organizer Bhari)
  and five history items: creation, the 0.6 tUSD8 pledge, the gasless 0.5 tUSD8 pledge, the
  withdrawal and the profile update.
- `/campaigns/4` offers both pledge modes, gasless enabled.
- `GET /api/relay/pledge?chainId=44005` returns `enabled: true` with the index 5 relayer and a
  balance of 0.05 tQDAY. `/api/relay` is the kit's Checkout relay and reports `not-configured`,
  as no Checkout is deployed for this app.

## Open campaign for judges

Campaign #5 is left open so anyone can try a pledge on the hosted app, in standard or gasless mode,
with tUSD8 from the QDay faucet. These are setup transactions, not part of the 32 demo
transactions, counted separately like the hosted relayer funding above. Both were sent on
2026-12-10 by the beneficiary (demo mnemonic index 3,
`0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE`) and confirmed with receipt status 1 by viem and by
`cast receipt`.

| What | Block | Gas | Tx |
|---|---|---|---|
| Setup, not one of the 32 demo transactions: beneficiary creates campaign #5, goal 5 tUSD8, deadline 1799539200 (2027-01-10 00:00:00 UTC), beneficiary itself | 5349992 | 76,773 | [`0x7a3ac0fd…0c4b1c`](https://explorer-test.qday.info/tx/0x7a3ac0fd347569c419be6a2165dee36269794b8f14412511add7e16ba70c4b1c) |
| Setup, not one of the 32 demo transactions: beneficiary sets the profile of campaign #5 | 5350025 | 490,660 | [`0x5688fda2…a06d52`](https://explorer-test.qday.info/tx/0x5688fda2bebd2166dbe9886936fe44c4f9bc2d700c8940994712317c17a06d52) |

What was checked:

- Before sending: `campaignCount` was 4, the deadline is inside `MAX_DURATION` (365 days), and the
  beneficiary held 0.0180557474 tQDAY against a worst case of about 0.0009 tQDAY for both
  transactions plus a reserve for withdrawing #4 later.
- The `CampaignCreated` event has id 5. `getCampaign(5)` returns goal 5000000, deadline
  1799539200, the beneficiary above, pledged 0 and not withdrawn. `campaignCount` is now 5.
- `getProfile(5)` returns the four fields below, each equal to what was sent, with `updatedAt`
  1796904880, the block's timestamp.
- Beneficiary after both: 0.0174883144 tQDAY, nonce 10. Nothing else was sent.
- https://summitpay.vercel.app/campaigns/5 shows #5 as active, 0 of 5 tUSD8, with both pledge
  modes offered and gasless enabled. Checked with headless Chromium, no wallet connected.

**Campaign #5**

| Field | Value |
|---|---|
| Title | SummitPay: try a pledge (testnet) |
| Organizer | SummitPay demo |
| Bio | An open testnet campaign for anyone who wants to try SummitPay. Pledge in standard mode (approve, then pledge, you pay gas) or gasless mode (sign once, a relayer pays gas) using tUSD8 from the QDay faucet. Test tokens only, no real funds. If the 5 tUSD8 goal is missed by the deadline, every backer can take their pledge back. |
| Link | https://github.com/BhariGowda/Summitpay-QDay |
