// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {Campaign} from "../src/Campaign.sol";
import {CampaignProfiles} from "../src/CampaignProfiles.sol";

/// @notice Deploys CampaignProfiles on Aevum testnet (chain 44005), pointed at the Campaign
///         already deployed there. Nowhere else, and never a new Campaign.
///
///   cd contracts && forge script script/DeployCampaignProfiles.s.sol --rpc-url aevum --legacy \
///     --account <keystore> --password-file <file> --broadcast
///
///   Leave out --broadcast (and pass --sender <address> instead of the keystore) for a dry run
///   that only simulates and estimates gas.
///   Afterwards, `pnpm example campaign-profiles record-deploy` checks the receipt and contract
///   state over RPC and adds the record to deployments/aevum-testnet.json.
contract DeployCampaignProfiles is Script {
    uint256 constant AEVUM_CHAIN = 44005;
    /// deployments/aevum-testnet.json -> contract.address
    address constant AEVUM_CAMPAIGN = 0x69C55160949e1A3F3D343f1d56ea488486Eba5c4;

    function run() external returns (CampaignProfiles profiles) {
        require(block.chainid == AEVUM_CHAIN, "Not Aevum testnet (44005). Check the RPC.");
        require(AEVUM_CAMPAIGN.code.length > 0, "Campaign has no code at the expected address.");

        vm.startBroadcast();
        profiles = new CampaignProfiles(Campaign(AEVUM_CAMPAIGN));
        vm.stopBroadcast();

        require(address(profiles.campaign()) == AEVUM_CAMPAIGN, "campaign() does not match");

        console.log("chainId          ", block.chainid);
        console.log("Campaign         ", AEVUM_CAMPAIGN);
        console.log("CampaignProfiles ", address(profiles));
    }
}
