// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Campaign} from "../src/Campaign.sol";

/// @notice Deploys Campaign on Aevum testnet (chain 44005) against the real tUSD8. Nowhere else.
///
///   cd contracts && forge script script/DeployCampaign.s.sol --rpc-url aevum --legacy \
///     --account <keystore> --password-file <file> --broadcast
///
///   Leave out --broadcast (and pass --sender <address> instead of the keystore) for a dry run
///   that only simulates and estimates gas.
///   Afterwards, `pnpm example campaign-demo record-deploy` checks the receipt and contract
///   state over RPC and writes deployments/aevum-testnet.json.
contract DeployCampaign is Script {
    uint256 constant AEVUM_CHAIN = 44005;
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (Campaign campaign) {
        require(block.chainid == AEVUM_CHAIN, "Not Aevum testnet (44005). Check the RPC.");
        require(AEVUM_TUSD8.code.length > 0, "tUSD8 has no code at the expected address.");

        vm.startBroadcast();
        campaign = new Campaign(IERC20(AEVUM_TUSD8));
        vm.stopBroadcast();

        require(address(campaign.token()) == AEVUM_TUSD8, "token() does not match tUSD8");
        require(campaign.campaignCount() == 0, "fresh deployment should have no campaigns");

        console.log("chainId  ", block.chainid);
        console.log("token    ", AEVUM_TUSD8);
        console.log("Campaign ", address(campaign));
    }
}
