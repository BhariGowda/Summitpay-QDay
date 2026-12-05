# Campaign on Aevum testnet: demo run

Two campaigns on the live Aevum testnet (chain 44005), one that reaches its goal and one that
doesn't. Every transaction below was confirmed over RPC with receipt status 1 before it was
recorded. The machine-readable record is [`deployments/aevum-testnet.json`](../deployments/aevum-testnet.json).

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
