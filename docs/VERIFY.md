# Verify the deployed contracts yourself

Copy-paste commands to check both SummitPay contracts on QDay Aevum testnet without trusting this
repo, the web app or the explorer. Everything here is a read: no wallet, no key, no transaction.

**Prerequisites:** Foundry (`cast`) only, and the public RPC `https://rpc-test.qday.info`, which
every command below passes directly. The bytecode match at the end also needs `git` and `forge`
(it ships with Foundry and installs solc 0.8.24 if it is missing).

Every command was run against the live RPC on 2026-12-09 at about block 5304473 (18:55 UTC), and
the output shown under it is the real output from that run, with long hex trimmed. `cast` was
version 1.7.1.

| Contract | Address | Deploy commit |
|---|---|---|
| Campaign | [`0x69C55160949e1A3F3D343f1d56ea488486Eba5c4`](https://explorer-test.qday.info/address/0x69C55160949e1A3F3D343f1d56ea488486Eba5c4) | [`a0b852d`](https://github.com/BhariGowda/Summitpay-QDay/commit/a0b852d95829beb608766c734b8799c8524ce4a7) |
| CampaignProfiles | [`0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3`](https://explorer-test.qday.info/address/0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3) | [`7383d6c`](https://github.com/BhariGowda/Summitpay-QDay/commit/7383d6c6bfbd91caff7b27a248681516c2959f3f) |

**Result:** every check below passed, and both contracts' deployed runtime code matches a local
build of its deploy commit byte for byte once the immutable is accounted for (see
[Bytecode match](#bytecode-match)).

## Campaign

### Code exists, right chain

```bash
cast chain-id --rpc-url https://rpc-test.qday.info
```
```
44005
```

```bash
cast code 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 --rpc-url https://rpc-test.qday.info | wc -c
```
```
6811
```

6811 characters is `0x`, 3404 bytes of runtime code as hex, and a newline. An address with no
code would print `0x` (3 characters).

### Token is tUSD8

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "token()(address)" --rpc-url https://rpc-test.qday.info
```
```
0x456569838f1d43009A91ebA4263147Afd7233483
```

```bash
cast call 0x456569838f1d43009A91ebA4263147Afd7233483 "symbol()(string)" --rpc-url https://rpc-test.qday.info
cast call 0x456569838f1d43009A91ebA4263147Afd7233483 "decimals()(uint8)" --rpc-url https://rpc-test.qday.info
```
```
"tUSD8"
6
```

So every amount below is in units of 0.000001 tUSD8: `1000000` is 1 tUSD8.

### Campaign count

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "campaignCount()(uint256)" --rpc-url https://rpc-test.qday.info
```
```
4
```

`createCampaign` is open to anyone, so a higher number later only means someone else created a
campaign. Ids 1 to 4 are the demo campaigns.

### getCampaign(1..4)

The tuple is `(beneficiary, deadline, withdrawn, goal, pledged)`. `pledged` is the total ever
pledged; refunds do not reduce it.

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "getCampaign(uint256)((address,uint64,bool,uint256,uint256))" 1 --rpc-url https://rpc-test.qday.info
```
```
(0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE, 1796462703 [1.796e9], true, 1000000 [1e6], 1100000 [1.1e6])
```

Campaign #1 succeeded: goal 1 tUSD8, 1.1 tUSD8 pledged by the deadline (2026-12-05 09:25:03 UTC),
and `withdrawn` is true, so the beneficiary has taken the 1.1 tUSD8.

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "getCampaign(uint256)((address,uint64,bool,uint256,uint256))" 2 --rpc-url https://rpc-test.qday.info
```
```
(0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE, 1796462709 [1.796e9], false, 3000000 [3e6], 800000 [8e5])
```

Campaign #2 failed: goal 3 tUSD8, only 0.8 tUSD8 pledged by the deadline (2026-12-05 09:25:09 UTC),
so nothing can be withdrawn and each backer can refund. The refunds are checked with `pledgeOf`
below.

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "getCampaign(uint256)((address,uint64,bool,uint256,uint256))" 3 --rpc-url https://rpc-test.qday.info
```
```
(0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE, 1796566196 [1.796e9], true, 100000 [1e5], 100000 [1e5])
```

Campaign #3 succeeded: goal 0.1 tUSD8, met exactly by one gasless pledge before the deadline
(2026-12-06 14:09:56 UTC), and withdrawn by the beneficiary.

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "getCampaign(uint256)((address,uint64,bool,uint256,uint256))" 4 --rpc-url https://rpc-test.qday.info
```
```
(0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE, 1796908200 [1.796e9], false, 200000 [2e5], 200000 [2e5])
```

Campaign #4 reached its goal: 0.2 tUSD8, met by one gasless pledge. Its deadline is
2026-12-10 13:10:00 UTC, after which it is successful and awaits withdrawal by the beneficiary.
It had not been withdrawn when this was run.

The outcome is only fixed at the deadline, which `isSuccessful` shows:

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "isSuccessful(uint256)(bool)" 1 --rpc-url https://rpc-test.qday.info
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "isSuccessful(uint256)(bool)" 2 --rpc-url https://rpc-test.qday.info
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "isSuccessful(uint256)(bool)" 3 --rpc-url https://rpc-test.qday.info
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "isSuccessful(uint256)(bool)" 4 --rpc-url https://rpc-test.qday.info
```
```
true
false
true
false
```

**If you run this after 2026-12-10 13:10 UTC**, campaign #4's deadline has passed and
`isSuccessful(4)` returns `true`. Its `getCampaign(4)` line stays the same unless more was pledged
before the deadline (a larger `pledged`) or the beneficiary has since withdrawn (`withdrawn` true).
Campaigns 1 to 3 are past their deadlines and settled, so their lines cannot change.

### pledgeOf for campaign 2: refunded backers hold 0

Campaign #2's two backers each pledged 0.4 tUSD8 and then called `refund`. A refund zeroes the
backer's `pledgeOf`, so both read 0 now:

```bash
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "pledgeOf(uint256,address)(uint256)" 2 0x5be1b40C3B74E461e150abA88Ea02D5c10Ffcb1d --rpc-url https://rpc-test.qday.info
cast call 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 "pledgeOf(uint256,address)(uint256)" 2 0x8FB119Bf2Da0D96eAaD6Ad96AD12cae10FEC241b --rpc-url https://rpc-test.qday.info
```
```
0
0
```

Together with `pledged` still reading 800000 above, this is the refund path: 0.8 tUSD8 came in, the
goal was missed, and nothing is owed any more. The refund transactions are listed in
[DEMO.md](DEMO.md#transactions).

## CampaignProfiles

### Code exists

```bash
cast code 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 --rpc-url https://rpc-test.qday.info | wc -c
```
```
6477
```

### It points at the Campaign above

`campaign` is an immutable set from the constructor argument, so this is the address the contract
was deployed with and it can never change:

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "campaign()(address)" --rpc-url https://rpc-test.qday.info
```
```
0x69C55160949e1A3F3D343f1d56ea488486Eba5c4
```

### getProfile(1..4)

The tuple is `(title, organizer, bio, link, updatedAt)`, and `cast` decodes the strings directly.

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "getProfile(uint256)((string,string,string,string,uint64))" 1 --rpc-url https://rpc-test.qday.info
```
```
("EverestOrBust: Spring 2027 Everest summit", "Bhari", "Preparing for a spring 2027 attempt on Everest (8,849 m). The plan covers endurance training, acclimatisation climbs, permits and logistics; the expedition has not happened yet. This campaign is a testnet demonstration on QDay Aevum using test tokens (tUSD8). It is not a live fundraise and pledges have no real-world value.", "https://github.com/BhariGowda", 1796623185 [1.796e9])
```

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "getProfile(uint256)((string,string,string,string,uint64))" 2 --rpc-url https://rpc-test.qday.info
```
```
("Demo campaign 2: the refund path", "SummitPay demo", "Test campaign that shows the all-or-nothing refund path: it missed its 3 tUSD8 goal, so each backer took back exactly what they pledged. Testnet demonstration with test tokens only, not a real fundraise.", "https://github.com/BhariGowda/Summitpay-QDay", 1796623188 [1.796e9])
```

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "getProfile(uint256)((string,string,string,string,uint64))" 3 --rpc-url https://rpc-test.qday.info
```
```
("Demo campaign 3: a gasless pledge", "SummitPay demo", "Test campaign used to check the web app's gasless pledge relay: the backer signed, a relayer paid the gas, and the pledge met the 0.1 tUSD8 goal. Testnet demonstration with test tokens only, not a real fundraise.", "https://github.com/BhariGowda/Summitpay-QDay", 1796623192 [1.796e9])
```

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "getProfile(uint256)((string,string,string,string,uint64))" 4 --rpc-url https://rpc-test.qday.info
```
```
("EverestOrBust: Base Camp Kit", "Bhari", "Base camp kit for the EverestOrBust expedition plan. This is a testnet demonstration on QDay Aevum with test tokens (tUSD8). It is not a live fundraise and pledges have no real-world value.", "https://github.com/BhariGowda/Summitpay-QDay", 1796821806 [1.796e9])
```

These are the same four profiles listed in [DEMO.md](DEMO.md#profiles-set). A profile is the
beneficiary's own claim, not verified identity. The beneficiary can replace it at any time, which
would change these lines and their `updatedAt`.

### Only the beneficiary can write a profile

`cast call --from` simulates a `setProfile` from any address without sending anything, so no key
is needed. From an address that is not campaign #1's beneficiary, it reverts:

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "setProfile(uint256,string,string,string,string)" 1 "Hijack" "" "" "" --from 0x000000000000000000000000000000000000dEaD --rpc-url https://rpc-test.qday.info
```
```
Error: server returned an error response: error code 3: execution reverted, data: "0xc8e7093a0000000000000000000000000000000000000000000000000000000000000001"
```

The revert data is the custom error `NotBeneficiary(1)`. Check the selector:

```bash
cast sig "NotBeneficiary(uint256)"
```
```
0xc8e7093a
```

As a control, the same simulation from the real beneficiary goes through (`0x` is the empty
return value of a call that did not revert). It is still only a simulation, nothing is written:

```bash
cast call 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 "setProfile(uint256,string,string,string,string)" 1 "Hijack" "" "" "" --from 0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE --rpc-url https://rpc-test.qday.info
```
```
0x
```

So the check is on the caller, not on the input.

## Bytecode match

The Aevum explorer cannot verify source yet, so this compares the deployed runtime code with a
local build of each deploy commit. Run it in an empty directory.

**How the immutable is handled.** Both contracts have one immutable: Campaign's `token` and
CampaignProfiles' `campaign`. solc leaves 32 zero bytes at every place the runtime code reads an
immutable, and the constructor writes the real value there at deploy time. So the deployed code
differs from the local build at exactly those places, and holds the 32-byte ABI-encoded
constructor argument in each. The steps below count those occurrences, check the count matches
the build's `immutableReferences`, replace them with zeros, and then require the whole file to be
identical. That includes the CBOR metadata at the end of the code, whose IPFS hash covers every
source file and the compiler settings, so a match means the same sources and the same settings.

### Campaign at a0b852d

```bash
git clone https://github.com/BhariGowda/Summitpay-QDay.git
cd Summitpay-QDay
git checkout a0b852d
git submodule update --init --recursive
cd contracts
forge inspect Campaign deployedBytecode > local.hex
cast code 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4 --rpc-url https://rpc-test.qday.info > chain.hex
wc -c local.hex chain.hex
cmp -s local.hex chain.hex && echo "identical as-is" || echo "differ as-is"
```
```
 6811 local.hex
 6811 chain.hex
13622 total
differ as-is
```

They differ only where the immutable `token` sits. The deployed code holds tUSD8's address,
ABI-encoded, at 4 places, and the build reports 4 immutable references:

```bash
grep -o 000000000000000000000000456569838f1d43009a91eba4263147afd7233483 chain.hex | wc -l
grep -o '"immutableReferences":{[^]]*\]}' out/Campaign.sol/Campaign.json
```
```
4
"immutableReferences":{"996":[{"start":642,"length":32},{"start":1082,"length":32},{"start":2044,"length":32},{"start":2644,"length":32}]}
```

(The `996` is an AST id and can differ between builds; the offsets are what matter.) Zero them
and compare the whole file:

```bash
sed 's/000000000000000000000000456569838f1d43009a91eba4263147afd7233483/0000000000000000000000000000000000000000000000000000000000000000/g' chain.hex > chain-masked.hex
cmp local.hex chain-masked.hex && echo MATCH
```
```
MATCH
```

### CampaignProfiles at 7383d6c

From the same `contracts` directory:

```bash
cd ..
git checkout 7383d6c
git submodule update --init --recursive
cd contracts
forge inspect CampaignProfiles deployedBytecode > local.hex
cast code 0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3 --rpc-url https://rpc-test.qday.info > chain.hex
wc -c local.hex chain.hex
cmp -s local.hex chain.hex && echo "identical as-is" || echo "differ as-is"
```
```
 6477 local.hex
 6477 chain.hex
12954 total
differ as-is
```

Here the immutable is `campaign`, holding the Campaign address at 2 places:

```bash
grep -o 00000000000000000000000069c55160949e1a3f3d343f1d56ea488486eba5c4 chain.hex | wc -l
grep -o '"immutableReferences":{[^]]*\]}' out/CampaignProfiles.sol/CampaignProfiles.json
```
```
2
"immutableReferences":{"1673":[{"start":179,"length":32},{"start":318,"length":32}]}
```

```bash
sed 's/00000000000000000000000069c55160949e1a3f3d343f1d56ea488486eba5c4/0000000000000000000000000000000000000000000000000000000000000000/g' chain.hex > chain-masked.hex
cmp local.hex chain-masked.hex && echo MATCH
```
```
MATCH
```

**Result: both match.** Campaign's deployed code is the build of `a0b852d` with tUSD8 as its token,
and CampaignProfiles' is the build of `7383d6c` with the Campaign above as its target. The
compiler settings come from `contracts/foundry.toml` at each commit (solc 0.8.24, Shanghai,
optimizer on with 200 runs).

The constructor arguments can also be read from the end of each deploy transaction's input:

```bash
cast tx 0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207 input --rpc-url https://rpc-test.qday.info | tail -c 65
cast tx 0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d input --rpc-url https://rpc-test.qday.info | tail -c 65
```
```
000000000000000000000000456569838f1d43009a91eba4263147afd7233483
00000000000000000000000069c55160949e1a3f3d343f1d56ea488486eba5c4
```

## Transactions

| What | Block | Tx |
|---|---|---|
| Deploy Campaign | 4929124 | [`0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207`](https://explorer-test.qday.info/tx/0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207) |
| Deploy CampaignProfiles | 5087977 | [`0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d`](https://explorer-test.qday.info/tx/0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d) |
| Set profile of campaign #1 | 5088144 | [`0xafcfc625cefe031a98831e7b63017ef7ad1b3ae54a845aeaf3a18cc1edab28b2`](https://explorer-test.qday.info/tx/0xafcfc625cefe031a98831e7b63017ef7ad1b3ae54a845aeaf3a18cc1edab28b2) |
| Set profile of campaign #2 | 5088146 | [`0x52c80a31ff8f7f333e490887f7e3f2722a17e76e68a78df608b7b13dd946c388`](https://explorer-test.qday.info/tx/0x52c80a31ff8f7f333e490887f7e3f2722a17e76e68a78df608b7b13dd946c388) |
| Set profile of campaign #3 | 5088150 | [`0xf370daae9fbb85478da55264c76bb38bbb05df84459c90d334e032b89a351abd`](https://explorer-test.qday.info/tx/0xf370daae9fbb85478da55264c76bb38bbb05df84459c90d334e032b89a351abd) |
| Set profile of campaign #4 | 5283950 | [`0x09a81033ace6d4e7e952be2c24f3cd365c819a519afa29c6365c1519784277ba`](https://explorer-test.qday.info/tx/0x09a81033ace6d4e7e952be2c24f3cd365c819a519afa29c6365c1519784277ba) |

Check any receipt's status (replace the hash with any from this page or from
[DEMO.md](DEMO.md#transactions)):

```bash
cast receipt 0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207 status --rpc-url https://rpc-test.qday.info
```
```
true
```

`cast` 1.x prints receipt status 1 as `true`. All six transactions
above return `true`. Each deploy receipt also names the contract it created:

```bash
cast receipt 0xb59e0baeaf493401247cd2a49dc916ea16cb1a71e6798f0c9e9a6df74384b207 contractAddress --rpc-url https://rpc-test.qday.info
cast receipt 0x3ac70fd9be10a1c52fcf4c5892ed3e4878dc6bcb9f7f6265ad878d0feb2a522d contractAddress --rpc-url https://rpc-test.qday.info
```
```
0x69C55160949e1A3F3D343f1d56ea488486Eba5c4
0x3D0E0Ad166CA0F6fB231644B11C38Ca4f9298ba3
```

Both were sent by the deployer `0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617`, and the four profile
transactions by the beneficiary `0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE` (check with the
`from` field in place of `status`). The full list of 32 demo transactions is in
[DEMO.md](DEMO.md#transactions).
