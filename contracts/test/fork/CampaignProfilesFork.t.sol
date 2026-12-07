// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Campaign} from "../../src/Campaign.sol";
import {CampaignProfiles} from "../../src/CampaignProfiles.sol";

/// @notice Points a fresh CampaignProfiles at the Campaign already DEPLOYED on Aevum testnet and
///         checks it against real campaigns. Writes happen in the local fork only.
///         Run with: forge test --match-path 'test/fork/*' --fork-url aevum
contract CampaignProfilesForkTest is Test {
    /// deployments/aevum-testnet.json -> contract.address
    Campaign constant CAMPAIGN = Campaign(0x69C55160949e1A3F3D343f1d56ea488486Eba5c4);
    IERC20 constant TUSD8 = IERC20(0x456569838f1d43009A91ebA4263147Afd7233483);
    /// Beneficiary of campaigns 1, 2 and 3 on chain (demo mnemonic index 3).
    address constant DEMO_BENEFICIARY = 0xAd77111961d6A359df3982C1fb4D0DEC77fA2fdE;

    CampaignProfiles profiles;

    function setUp() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        profiles = new CampaignProfiles(CAMPAIGN);
    }

    function test_fork_readsDeployedCampaign() public view {
        assertGt(address(CAMPAIGN).code.length, 0);
        assertEq(address(profiles.campaign()), address(CAMPAIGN));
        assertEq(address(CAMPAIGN.token()), address(TUSD8));
        assertGe(CAMPAIGN.campaignCount(), 3);
    }

    /// The struct layout CampaignProfiles decodes matches what the deployed contract returns.
    function test_fork_getCampaignAbiMatchesDeployment() public view {
        for (uint256 i = 1; i <= 3; ++i) {
            (bool ok, bytes memory raw) =
                address(CAMPAIGN).staticcall(abi.encodeWithSelector(Campaign.getCampaign.selector, i));
            assertTrue(ok);
            assertEq(raw.length, 5 * 32, "five static words");
            Campaign.CampaignInfo memory c = abi.decode(raw, (Campaign.CampaignInfo));
            assertEq(c.beneficiary, DEMO_BENEFICIARY);
            assertGt(c.goal, 0);
            assertGt(c.deadline, 0);
        }
        // Unknown ids come back as an all-zero struct, which is what CampaignNotFound keys on.
        Campaign.CampaignInfo memory none = CAMPAIGN.getCampaign(CAMPAIGN.campaignCount() + 1);
        assertEq(none.beneficiary, address(0));
    }

    function test_fork_beneficiarySetsProfileOnRealCampaigns() public {
        for (uint256 i = 1; i <= 3; ++i) {
            vm.prank(DEMO_BENEFICIARY);
            profiles.setProfile(i, "Fork title", "Fork org", "Fork bio", "https://example.com");
            CampaignProfiles.Profile memory p = profiles.getProfile(i);
            assertEq(p.title, "Fork title");
            assertEq(p.organizer, "Fork org");
            assertEq(p.bio, "Fork bio");
            assertEq(p.link, "https://example.com");
            assertEq(p.updatedAt, block.timestamp);
        }
    }

    function test_fork_nonBeneficiaryRejectedOnRealCampaigns() public {
        // The deployer created these campaigns but is not their beneficiary.
        address deployer = 0xCdDabEAE7882bfF844d4feB5676f55e4F75FC617;
        for (uint256 i = 1; i <= 3; ++i) {
            vm.prank(deployer);
            vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, i));
            profiles.setProfile(i, "x", "", "", "");
        }
    }

    function test_fork_unknownIdRejected() public {
        uint256 next = CAMPAIGN.campaignCount() + 1;
        vm.prank(DEMO_BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, next));
        profiles.setProfile(next, "x", "", "", "");
        vm.prank(DEMO_BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, 0));
        profiles.setProfile(0, "x", "", "", "");
    }

    function test_fork_profilesLeaveCampaignStateUntouched() public {
        uint256 n = 3;
        Campaign.CampaignInfo[] memory before = new Campaign.CampaignInfo[](n + 1);
        for (uint256 i = 1; i <= n; ++i) {
            before[i] = CAMPAIGN.getCampaign(i);
        }
        uint256 count = CAMPAIGN.campaignCount();
        uint256 held = TUSD8.balanceOf(address(CAMPAIGN));
        bool success3 = CAMPAIGN.isSuccessful(3);

        for (uint256 i = 1; i <= n; ++i) {
            vm.prank(DEMO_BENEFICIARY);
            profiles.setProfile(i, "t", "o", "b", "https://example.com");
        }

        for (uint256 i = 1; i <= n; ++i) {
            Campaign.CampaignInfo memory c = CAMPAIGN.getCampaign(i);
            assertEq(c.beneficiary, before[i].beneficiary);
            assertEq(c.deadline, before[i].deadline);
            assertEq(c.withdrawn, before[i].withdrawn);
            assertEq(c.goal, before[i].goal);
            assertEq(c.pledged, before[i].pledged);
        }
        assertEq(CAMPAIGN.campaignCount(), count);
        assertEq(TUSD8.balanceOf(address(CAMPAIGN)), held);
        assertEq(CAMPAIGN.isSuccessful(3), success3);
    }

    function test_fork_constructorRejectsRealNonCampaignContract() public {
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.InvalidCampaign.selector, address(TUSD8)));
        new CampaignProfiles(Campaign(address(TUSD8)));
    }
}
