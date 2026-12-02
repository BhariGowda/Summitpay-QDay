// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Campaign} from "../../src/Campaign.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8Full is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
    function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() external view returns (bytes32);
    function TRANSFER_WITH_AUTHORIZATION_TYPEHASH() external view returns (bytes32);
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
    function transferWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
    function pauser() external view returns (address);
    function blacklister() external view returns (address);
    function pause() external;
    function unpause() external;
    function blacklist(address) external;
}

/// @notice Runs Campaign against the REAL tUSD8 on a local fork of Aevum testnet. No funds needed:
///         `deal` writes balances into the fork only.
///         Run with: forge test --match-path 'test/fork/*' --fork-url aevum
contract CampaignForkTest is Test {
    ITUSD8Full constant TUSD8 = ITUSD8Full(0x456569838f1d43009A91ebA4263147Afd7233483);

    Campaign campaign;
    address beneficiary = makeAddr("beneficiary");
    address relayer = makeAddr("relayer");
    address bob = makeAddr("bob");
    address alice;
    uint256 aliceKey;
    uint256 id;
    uint64 deadline;

    function setUp() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        (alice, aliceKey) = makeAddrAndKey("alice");
        campaign = new Campaign(TUSD8);
        deal(address(TUSD8), alice, 100e6);
        deal(address(TUSD8), bob, 100e6);
        deadline = uint64(block.timestamp + 3 days);
        id = campaign.createCampaign(50e6, deadline, beneficiary);
    }

    function _sign(uint256 campaignId, uint256 amount, bytes32 salt, uint256 vb)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        Signing.Auth memory a = Signing.Auth({
            from: alice,
            to: address(campaign),
            value: amount,
            validAfter: 0,
            validBefore: vb,
            nonce: campaign.authorizationNonce(campaignId, alice, amount, salt)
        });
        return Signing.signReceive(vm, aliceKey, TUSD8.DOMAIN_SEPARATOR(), a);
    }

    function test_fork_typehashesMatchSigningHelper() public view {
        assertEq(TUSD8.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(), Signing.RECEIVE_TYPEHASH);
    }

    function test_fork_relayedPledgeCreditsExactlyTheSigner() public {
        uint256 other = campaign.createCampaign(50e6, deadline, makeAddr("other"));
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 30e6, "fork", vb);

        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 30e6, 0, vb, "fork", v, r, s);

        assertEq(campaign.pledgeOf(id, alice), 30e6);
        assertEq(campaign.pledgeOf(id, relayer), 0);
        assertEq(campaign.getCampaign(other).pledged, 0);
        assertEq(TUSD8.balanceOf(address(campaign)), 30e6);
        assertEq(TUSD8.balanceOf(alice), 70e6);
        assertTrue(TUSD8.authorizationState(alice, campaign.authorizationNonce(id, alice, 30e6, "fork")));
    }

    function test_fork_signatureBoundToCampaign() public {
        uint256 other = campaign.createCampaign(50e6, deadline, makeAddr("attacker"));
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 30e6, "fork", vb);

        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        campaign.pledgeWithAuthorization(other, alice, 30e6, 0, vb, "fork", v, r, s);
        assertEq(TUSD8.balanceOf(alice), 100e6);
    }

    function test_fork_capturedSignatureCannotBeRedirected() public {
        uint256 vb = block.timestamp + 1 hours;
        bytes32 nonce = campaign.authorizationNonce(id, alice, 30e6, "fork");
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 30e6, "fork", vb);
        address attacker = makeAddr("attacker");

        vm.startPrank(attacker);
        vm.expectRevert(bytes("FiatTokenV2: caller must be the payee"));
        TUSD8.receiveWithAuthorization(alice, address(campaign), 30e6, 0, vb, nonce, v, r, s);
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        TUSD8.receiveWithAuthorization(alice, attacker, 30e6, 0, vb, nonce, v, r, s);
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        TUSD8.transferWithAuthorization(alice, address(campaign), 30e6, 0, vb, nonce, v, r, s);
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        TUSD8.transferWithAuthorization(alice, attacker, 30e6, 0, vb, nonce, v, r, s);
        vm.stopPrank();

        assertEq(TUSD8.balanceOf(attacker), 0);
        assertEq(TUSD8.balanceOf(alice), 100e6);

        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 30e6, 0, vb, "fork", v, r, s);
        assertEq(campaign.pledgeOf(id, alice), 30e6);
    }

    function test_fork_successfulCampaignPaysBeneficiary() public {
        vm.startPrank(bob);
        TUSD8.approve(address(campaign), 50e6);
        campaign.pledge(id, 50e6);
        vm.stopPrank();

        vm.warp(deadline);
        vm.prank(beneficiary);
        campaign.withdraw(id);
        assertEq(TUSD8.balanceOf(beneficiary), 50e6);
        assertEq(TUSD8.balanceOf(address(campaign)), 0);
    }

    function test_fork_failedCampaignRefundsEachBacker() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 20e6, "fork", vb);
        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 20e6, 0, vb, "fork", v, r, s);
        vm.startPrank(bob);
        TUSD8.approve(address(campaign), 10e6);
        campaign.pledge(id, 10e6);
        vm.stopPrank();

        vm.warp(deadline);
        vm.prank(alice);
        campaign.refund(id);
        vm.prank(bob);
        campaign.refund(id);
        assertEq(TUSD8.balanceOf(alice), 100e6);
        assertEq(TUSD8.balanceOf(bob), 100e6);
        assertEq(TUSD8.balanceOf(address(campaign)), 0);
    }

    /// A wrongly typed TransferWithAuthorization (to = Campaign) can be submitted by anyone on the
    /// real token. Funds land in Campaign but no pledge is recorded: they are stranded.
    function test_fork_wrongTypeAuthorizationStrandsFunds() public {
        uint256 vb = block.timestamp + 1 hours;
        bytes32 nonce = keccak256("wrong-type");
        bytes32 structHash = keccak256(
            abi.encode(
                TUSD8.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), alice, address(campaign), 5e6, 0, vb, nonce
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(aliceKey, keccak256(abi.encodePacked("\x19\x01", TUSD8.DOMAIN_SEPARATOR(), structHash)));

        address attacker = makeAddr("attacker");
        vm.prank(attacker);
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        TUSD8.transferWithAuthorization(alice, attacker, 5e6, 0, vb, nonce, v, r, s);
        vm.prank(attacker);
        TUSD8.transferWithAuthorization(alice, address(campaign), 5e6, 0, vb, nonce, v, r, s);

        assertEq(TUSD8.balanceOf(address(campaign)), 5e6);
        assertEq(campaign.pledgeOf(id, alice), 0);
        assertEq(campaign.getCampaign(id).pledged, 0);
    }

    /// tUSD8 is pausable. While paused, settlement reverts; nothing is lost, it resumes on unpause.
    function test_fork_pausedTokenDelaysSettlement() public {
        vm.startPrank(bob);
        TUSD8.approve(address(campaign), 10e6);
        campaign.pledge(id, 10e6);
        vm.stopPrank();
        vm.warp(deadline);

        vm.prank(TUSD8.pauser());
        TUSD8.pause();
        vm.prank(bob);
        vm.expectRevert(bytes("Pausable: paused"));
        campaign.refund(id);
        assertEq(campaign.pledgeOf(id, bob), 10e6);

        vm.prank(TUSD8.pauser());
        TUSD8.unpause();
        vm.prank(bob);
        campaign.refund(id);
        assertEq(TUSD8.balanceOf(bob), 100e6);
    }

    /// tUSD8 has a blacklist. A blacklisted backer cannot get a refund, but nobody else is affected,
    /// because refunds are pulled one backer at a time.
    function test_fork_blacklistedBackerOnlyBlocksThemselves() public {
        vm.startPrank(bob);
        TUSD8.approve(address(campaign), 10e6);
        campaign.pledge(id, 10e6);
        vm.stopPrank();
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 5e6, "fork", vb);
        campaign.pledgeWithAuthorization(id, alice, 5e6, 0, vb, "fork", v, r, s);
        vm.warp(deadline);

        vm.prank(TUSD8.blacklister());
        TUSD8.blacklist(bob);

        vm.prank(bob);
        vm.expectRevert(bytes("Blacklistable: account is blacklisted"));
        campaign.refund(id);
        vm.prank(alice);
        campaign.refund(id);
        assertEq(TUSD8.balanceOf(alice), 100e6);
        assertEq(TUSD8.balanceOf(address(campaign)), 10e6);
    }
}
