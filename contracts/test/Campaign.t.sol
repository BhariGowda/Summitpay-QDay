// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Campaign} from "../src/Campaign.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";

contract CampaignTest is Test {
    MockUSD8 token;
    Campaign campaign;

    address creator = makeAddr("creator");
    address beneficiary = makeAddr("beneficiary");
    address relayer = makeAddr("relayer");
    address alice;
    uint256 aliceKey;
    address bob = makeAddr("bob");

    uint256 constant GOAL = 100e6; // 100 tUSD8
    uint64 deadline;
    uint256 id;

    function setUp() public {
        (alice, aliceKey) = makeAddrAndKey("alice");
        token = new MockUSD8();
        campaign = new Campaign(IERC20(address(token)));
        token.mint(alice, 1_000e6);
        token.mint(bob, 1_000e6);
        vm.prank(alice);
        token.approve(address(campaign), type(uint256).max);
        vm.prank(bob);
        token.approve(address(campaign), type(uint256).max);

        deadline = uint64(block.timestamp + 7 days);
        vm.prank(creator);
        id = campaign.createCampaign(GOAL, deadline, beneficiary);
    }

    // ---------------------------------------------------------------- helpers

    function _pledge(address who, uint256 amount) internal {
        vm.prank(who);
        campaign.pledge(id, amount);
    }

    function _sign(uint256 campaignId, uint256 amount, bytes32 salt, uint256 validBefore)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        Signing.Auth memory a = Signing.Auth({
            from: alice,
            to: address(campaign),
            value: amount,
            validAfter: 0,
            validBefore: validBefore,
            nonce: campaign.authorizationNonce(campaignId, alice, amount, salt)
        });
        return Signing.signReceive(vm, aliceKey, token.DOMAIN_SEPARATOR(), a);
    }

    function _endCampaign() internal {
        vm.warp(deadline);
    }

    // ---------------------------------------------------------------- constructor / create

    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(Campaign.ZeroAddress.selector);
        new Campaign(IERC20(address(0)));
    }

    function test_create_storesTermsAndEmits() public {
        uint64 dl = uint64(block.timestamp + 1 days);
        vm.expectEmit(true, true, true, true, address(campaign));
        emit Campaign.CampaignCreated(2, bob, alice, 5e6, dl);
        vm.prank(bob);
        uint256 newId = campaign.createCampaign(5e6, dl, alice);

        assertEq(newId, 2);
        assertEq(campaign.campaignCount(), 2);
        Campaign.CampaignInfo memory c = campaign.getCampaign(newId);
        assertEq(c.beneficiary, alice);
        assertEq(c.deadline, dl);
        assertEq(c.goal, 5e6);
        assertEq(c.pledged, 0);
        assertFalse(c.withdrawn);
    }

    function test_create_revertsOnZeroGoal() public {
        vm.expectRevert(Campaign.ZeroGoal.selector);
        campaign.createCampaign(0, deadline, beneficiary);
    }

    function test_create_revertsOnZeroBeneficiary() public {
        vm.expectRevert(Campaign.ZeroAddress.selector);
        campaign.createCampaign(GOAL, deadline, address(0));
    }

    function test_create_revertsOnDeadlineNowOrPast() public {
        uint64 nowTs = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(Campaign.InvalidDeadline.selector, nowTs));
        campaign.createCampaign(GOAL, nowTs, beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.InvalidDeadline.selector, nowTs - 1));
        campaign.createCampaign(GOAL, nowTs - 1, beneficiary);
    }

    function test_create_revertsOnDeadlineTooFar() public {
        uint64 tooFar = uint64(block.timestamp + campaign.MAX_DURATION() + 1);
        vm.expectRevert(abi.encodeWithSelector(Campaign.InvalidDeadline.selector, tooFar));
        campaign.createCampaign(GOAL, tooFar, beneficiary);

        // Milliseconds by mistake (Date.now() in JS), at a realistic current time.
        vm.warp(1_764_000_000);
        uint64 ms = uint64(block.timestamp * 1000);
        vm.expectRevert(abi.encodeWithSelector(Campaign.InvalidDeadline.selector, ms));
        campaign.createCampaign(GOAL, ms, beneficiary);
    }

    function test_create_acceptsMaxDuration() public {
        uint64 dl = uint64(block.timestamp + campaign.MAX_DURATION());
        uint256 newId = campaign.createCampaign(GOAL, dl, beneficiary);
        assertEq(campaign.getCampaign(newId).deadline, dl);
    }

    // ---------------------------------------------------------------- pledge

    function test_pledge_movesFundsAndRecords() public {
        vm.expectEmit(true, true, false, true, address(campaign));
        emit Campaign.Pledged(id, alice, 30e6, 30e6);
        _pledge(alice, 30e6);

        assertEq(token.balanceOf(address(campaign)), 30e6);
        assertEq(token.balanceOf(alice), 970e6);
        assertEq(campaign.pledgeOf(id, alice), 30e6);
        assertEq(campaign.getCampaign(id).pledged, 30e6);
    }

    function test_pledge_accumulatesAcrossCallsAndBackers() public {
        _pledge(alice, 10e6);
        _pledge(alice, 15e6);
        vm.expectEmit(true, true, false, true, address(campaign));
        emit Campaign.Pledged(id, bob, 5e6, 30e6);
        _pledge(bob, 5e6);

        assertEq(campaign.pledgeOf(id, alice), 25e6);
        assertEq(campaign.pledgeOf(id, bob), 5e6);
        assertEq(campaign.getCampaign(id).pledged, 30e6);
    }

    function test_pledge_canExceedGoal() public {
        _pledge(alice, GOAL + 1);
        assertEq(campaign.getCampaign(id).pledged, GOAL + 1);
    }

    function test_pledge_revertsOnZeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(Campaign.ZeroAmount.selector);
        campaign.pledge(id, 0);
    }

    function test_pledge_revertsOnUnknownCampaign() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotFound.selector, 0));
        campaign.pledge(0, 1e6);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotFound.selector, 2));
        campaign.pledge(2, 1e6);
        vm.stopPrank();
    }

    function test_pledge_allowedOneSecondBeforeDeadline() public {
        vm.warp(deadline - 1);
        _pledge(alice, 1e6);
        assertEq(campaign.pledgeOf(id, alice), 1e6);
    }

    function test_pledge_revertsAtAndAfterDeadline() public {
        vm.warp(deadline);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignEnded.selector, id));
        campaign.pledge(id, 1e6);

        vm.warp(deadline + 30 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignEnded.selector, id));
        campaign.pledge(id, 1e6);
    }

    function test_pledge_revertsWithoutApproval() public {
        address carol = makeAddr("carol");
        token.mint(carol, 10e6);
        vm.prank(carol);
        vm.expectRevert();
        campaign.pledge(id, 1e6);
        assertEq(campaign.pledgeOf(id, carol), 0);
        assertEq(campaign.getCampaign(id).pledged, 0);
    }

    function test_pledge_revertsWithoutBalance() public {
        address carol = makeAddr("carol");
        vm.startPrank(carol);
        token.approve(address(campaign), 1e6);
        vm.expectRevert();
        campaign.pledge(id, 1e6);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- pledgeWithAuthorization

    function test_pledgeWithAuth_relayerSubmitsAndBackerIsCredited() public {
        uint256 other = campaign.createCampaign(GOAL, deadline, makeAddr("other"));
        uint256 vb = block.timestamp + 1 hours;
        bytes32 salt = keccak256("p1");
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, salt, vb);

        vm.expectEmit(true, true, false, true, address(campaign));
        emit Campaign.Pledged(id, alice, 40e6, 40e6);
        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, salt, v, r, s);

        // Exactly the signed backer, campaign and amount. Nothing for the relayer, nothing elsewhere.
        assertEq(campaign.pledgeOf(id, alice), 40e6);
        assertEq(campaign.pledgeOf(id, relayer), 0);
        assertEq(campaign.getCampaign(id).pledged, 40e6);
        assertEq(campaign.getCampaign(other).pledged, 0);
        assertEq(campaign.pledgeOf(other, alice), 0);
        assertEq(token.balanceOf(address(campaign)), 40e6);
        assertEq(token.balanceOf(alice), 960e6);
        assertEq(token.balanceOf(relayer), 0);
        assertTrue(token.authorizationState(alice, campaign.authorizationNonce(id, alice, 40e6, salt)));
    }

    function test_pledgeWithAuth_multiplePledgesWithDifferentSalts() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v1, bytes32 r1, bytes32 s1) = _sign(id, 10e6, "a", vb);
        (uint8 v2, bytes32 r2, bytes32 s2) = _sign(id, 20e6, "b", vb);
        campaign.pledgeWithAuthorization(id, alice, 10e6, 0, vb, "a", v1, r1, s1);
        campaign.pledgeWithAuthorization(id, alice, 20e6, 0, vb, "b", v2, r2, s2);
        assertEq(campaign.pledgeOf(id, alice), 30e6);
    }

    function test_pledgeWithAuth_signatureIsBoundToCampaign() public {
        uint256 other = campaign.createCampaign(GOAL, deadline, makeAddr("attacker"));
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);

        // Same signature redirected to another campaign: derived nonce differs, so it fails.
        vm.prank(relayer);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        campaign.pledgeWithAuthorization(other, alice, 40e6, 0, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_signatureIsBoundToThisContract() public {
        Campaign twin = new Campaign(IERC20(address(token)));
        twin.createCampaign(GOAL, deadline, beneficiary); // same id (1) on another deployment
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);

        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        twin.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_cannotChangeAmountOrBacker() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);

        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        campaign.pledgeWithAuthorization(id, alice, 40e6 + 1, 0, vb, "x", v, r, s);

        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        campaign.pledgeWithAuthorization(id, bob, 40e6, 0, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_noReplay() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);

        vm.expectRevert(MockUSD8.AuthorizationUsedAlready.selector);
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);
        assertEq(campaign.pledgeOf(id, alice), 40e6);
    }

    function test_pledgeWithAuth_expired() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);
        vm.warp(vb);
        vm.expectRevert(MockUSD8.AuthorizationExpired.selector);
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_notYetValid() public {
        uint256 va = block.timestamp + 1 hours;
        uint256 vb = block.timestamp + 2 hours;
        Signing.Auth memory a = Signing.Auth({
            from: alice,
            to: address(campaign),
            value: 1e6,
            validAfter: va,
            validBefore: vb,
            nonce: campaign.authorizationNonce(id, alice, 1e6, "x")
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, aliceKey, token.DOMAIN_SEPARATOR(), a);
        vm.expectRevert(MockUSD8.AuthorizationNotYetValid.selector);
        campaign.pledgeWithAuthorization(id, alice, 1e6, va, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_revertsAfterDeadline() public {
        uint256 vb = uint256(deadline) + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);
        vm.warp(deadline);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignEnded.selector, id));
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);
    }

    function test_pledgeWithAuth_revertsOnZeroFromZeroAmountUnknownCampaign() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);

        vm.expectRevert(Campaign.ZeroAddress.selector);
        campaign.pledgeWithAuthorization(id, address(0), 40e6, 0, vb, "x", v, r, s);

        vm.expectRevert(Campaign.ZeroAmount.selector);
        campaign.pledgeWithAuthorization(id, alice, 0, 0, vb, "x", v, r, s);

        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotFound.selector, 9));
        campaign.pledgeWithAuthorization(9, alice, 40e6, 0, vb, "x", v, r, s);
    }

    /// The reason for ReceiveWithAuthorization: an observer who copies the signature out of the
    /// mempool cannot redeem it directly on the token, because only the payee may call it.
    function test_pledgeWithAuth_signatureCannotBeFrontRunOnToken() public {
        uint256 vb = block.timestamp + 1 hours;
        bytes32 nonce = campaign.authorizationNonce(id, alice, 40e6, "x");
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 40e6, "x", vb);

        address attacker = makeAddr("attacker");
        vm.startPrank(attacker);
        // Direct redemption: only the payee (the Campaign contract) may call it.
        vm.expectRevert(MockUSD8.CallerMustBePayee.selector);
        token.receiveWithAuthorization(alice, address(campaign), 40e6, 0, vb, nonce, v, r, s);
        // Same redemption with `to` pointed at the attacker: passes the payee check, but `to` is
        // part of the signed struct, so recovery yields a different signer.
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        token.receiveWithAuthorization(alice, attacker, 40e6, 0, vb, nonce, v, r, s);
        // Reinterpreting it as TransferWithAuthorization: different typehash, so the digest
        // differs and recovery fails, whatever `to` the attacker names.
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        token.transferWithAuthorization(alice, address(campaign), 40e6, 0, vb, nonce, v, r, s);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        token.transferWithAuthorization(alice, attacker, 40e6, 0, vb, nonce, v, r, s);
        vm.stopPrank();
        assertEq(token.balanceOf(attacker), 0);
        assertEq(token.balanceOf(address(campaign)), 0);

        // The honest relay still goes through afterwards.
        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 40e6, 0, vb, "x", v, r, s);
        assertEq(campaign.pledgeOf(id, alice), 40e6);
    }

    // ---------------------------------------------------------------- withdraw

    function test_withdraw_successPaysBeneficiaryOnce() public {
        _pledge(alice, 60e6);
        _pledge(bob, 50e6);
        _endCampaign();
        assertTrue(campaign.isSuccessful(id));

        vm.expectEmit(true, true, false, true, address(campaign));
        emit Campaign.Withdrawn(id, beneficiary, 110e6);
        vm.prank(beneficiary);
        campaign.withdraw(id);

        assertEq(token.balanceOf(beneficiary), 110e6);
        assertEq(token.balanceOf(address(campaign)), 0);
        assertTrue(campaign.getCampaign(id).withdrawn);

        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.AlreadyWithdrawn.selector, id));
        campaign.withdraw(id);
    }

    function test_withdraw_exactlyGoalCounts() public {
        _pledge(alice, GOAL);
        _endCampaign();
        vm.prank(beneficiary);
        campaign.withdraw(id);
        assertEq(token.balanceOf(beneficiary), GOAL);
    }

    function test_withdraw_revertsForNonBeneficiary() public {
        _pledge(alice, GOAL);
        _endCampaign();
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(Campaign.NotBeneficiary.selector, id));
        campaign.withdraw(id);
    }

    function test_withdraw_revertsBeforeDeadlineEvenIfGoalMet() public {
        _pledge(alice, GOAL);
        vm.warp(deadline - 1);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotEnded.selector, id));
        campaign.withdraw(id);
    }

    function test_withdraw_revertsIfGoalMissed() public {
        _pledge(alice, GOAL - 1);
        _endCampaign();
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.GoalNotReached.selector, id));
        campaign.withdraw(id);
    }

    function test_withdraw_revertsOnUnknownCampaign() public {
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotFound.selector, 5));
        campaign.withdraw(5);
    }

    function test_withdraw_onlyTakesItsOwnCampaignFunds() public {
        uint256 other = campaign.createCampaign(GOAL, deadline, makeAddr("other"));
        vm.prank(bob);
        campaign.pledge(other, 70e6);
        _pledge(alice, GOAL);
        _endCampaign();

        vm.prank(beneficiary);
        campaign.withdraw(id);
        assertEq(token.balanceOf(beneficiary), GOAL);
        assertEq(token.balanceOf(address(campaign)), 70e6); // the other campaign's money is untouched

        vm.prank(bob);
        campaign.refund(other);
        assertEq(token.balanceOf(address(campaign)), 0);
    }

    // ---------------------------------------------------------------- refund

    function test_refund_eachBackerGetsOwnAmount() public {
        _pledge(alice, 30e6);
        _pledge(bob, 20e6);
        _endCampaign();
        assertFalse(campaign.isSuccessful(id));

        vm.expectEmit(true, true, false, true, address(campaign));
        emit Campaign.Refunded(id, alice, 30e6);
        vm.prank(alice);
        campaign.refund(id);

        assertEq(token.balanceOf(alice), 1_000e6);
        assertEq(campaign.pledgeOf(id, alice), 0);
        assertEq(token.balanceOf(address(campaign)), 20e6); // bob's still there

        vm.prank(bob);
        campaign.refund(id);
        assertEq(token.balanceOf(bob), 1_000e6);
        assertEq(token.balanceOf(address(campaign)), 0);
    }

    function test_refund_cannotClaimTwice() public {
        _pledge(alice, 30e6);
        _endCampaign();
        vm.startPrank(alice);
        campaign.refund(id);
        vm.expectRevert(abi.encodeWithSelector(Campaign.NothingToRefund.selector, id));
        campaign.refund(id);
        vm.stopPrank();
    }

    function test_refund_revertsForNonBacker() public {
        _pledge(alice, 30e6);
        _endCampaign();
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Campaign.NothingToRefund.selector, id));
        campaign.refund(id);
    }

    function test_refund_revertsBeforeDeadline() public {
        _pledge(alice, 30e6);
        vm.warp(deadline - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotEnded.selector, id));
        campaign.refund(id);
    }

    function test_refund_revertsIfGoalMet() public {
        _pledge(alice, GOAL);
        _endCampaign();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.GoalReached.selector, id));
        campaign.refund(id);
    }

    function test_refund_revertsOnUnknownCampaign() public {
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotFound.selector, 3));
        campaign.refund(3);
    }

    function test_refund_gaslessPledgeRefundsToSignerNotRelayer() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, 25e6, "x", vb);
        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, 25e6, 0, vb, "x", v, r, s);
        _endCampaign();

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(Campaign.NothingToRefund.selector, id));
        campaign.refund(id);

        vm.prank(alice);
        campaign.refund(id);
        assertEq(token.balanceOf(alice), 1_000e6);
    }

    // ---------------------------------------------------------------- views

    function test_isSuccessful() public {
        assertFalse(campaign.isSuccessful(999)); // unknown
        _pledge(alice, GOAL);
        assertFalse(campaign.isSuccessful(id)); // goal met but still open
        _endCampaign();
        assertTrue(campaign.isSuccessful(id));
    }

    function test_authorizationNonce_matchesSpec() public view {
        assertEq(
            campaign.authorizationNonce(id, alice, 7e6, "s"),
            keccak256(abi.encode(address(campaign), block.chainid, id, alice, uint256(7e6), bytes32("s")))
        );
    }

    function test_authorizationNonce_dependsOnEveryInput() public {
        bytes32 n = campaign.authorizationNonce(id, alice, 7e6, "s");
        assertTrue(n != campaign.authorizationNonce(id + 1, alice, 7e6, "s"));
        assertTrue(n != campaign.authorizationNonce(id, bob, 7e6, "s"));
        assertTrue(n != campaign.authorizationNonce(id, alice, 7e6 + 1, "s"));
        assertTrue(n != campaign.authorizationNonce(id, alice, 7e6, "t"));
        vm.chainId(1);
        assertTrue(n != campaign.authorizationNonce(id, alice, 7e6, "s"));
    }

    // ---------------------------------------------------------------- stranded funds

    /// A backer who signs the WRONG EIP-3009 type (TransferWithAuthorization, to = Campaign) hands
    /// anyone the power to move those funds into the contract without a pledge being recorded.
    /// The funds can only go to the signed `to`, never to the submitter, but they are stranded:
    /// no pledge, no refund, no owner to sweep them. Campaign accounting is unaffected.
    function test_strandedFunds_transferWithAuthorizationCreditsNoPledge() public {
        _pledge(bob, 10e6);
        uint256 vb = block.timestamp + 1 hours;
        bytes32 nonce = keccak256("wrong-type");
        bytes32 structHash = keccak256(
            abi.encode(
                token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), alice, address(campaign), 5e6, 0, vb, nonce
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(aliceKey, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));

        address attacker = makeAddr("attacker");
        // Cannot redirect: `to` is signed.
        vm.prank(attacker);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        token.transferWithAuthorization(alice, attacker, 5e6, 0, vb, nonce, v, r, s);
        // Can submit as signed: funds land in Campaign, no pledge.
        vm.prank(attacker);
        token.transferWithAuthorization(alice, address(campaign), 5e6, 0, vb, nonce, v, r, s);

        assertEq(token.balanceOf(attacker), 0);
        assertEq(token.balanceOf(address(campaign)), 15e6);
        assertEq(campaign.pledgeOf(id, alice), 0);
        assertEq(campaign.getCampaign(id).pledged, 10e6);

        // Settlement only ever pays out recorded pledges; the 5e6 stays behind.
        _endCampaign();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.NothingToRefund.selector, id));
        campaign.refund(id);
        vm.prank(bob);
        campaign.refund(id);
        assertEq(token.balanceOf(address(campaign)), 5e6);
    }

    function test_strandedFunds_plainTransferDoesNotCountTowardGoal() public {
        vm.prank(alice);
        token.transfer(address(campaign), GOAL); // not a pledge
        _endCampaign();
        assertFalse(campaign.isSuccessful(id));
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.GoalNotReached.selector, id));
        campaign.withdraw(id);
    }

    // ---------------------------------------------------------------- outcome fixed at deadline

    /// Success is `pledged >= goal` at the deadline. Pledges stop there and refunds do not reduce
    /// `pledged`, so the outcome cannot flip afterwards, and nothing settles before it.
    function test_outcome_frozenAtDeadline() public {
        _pledge(alice, 30e6);
        _pledge(bob, 20e6);
        _endCampaign();
        vm.prank(alice);
        campaign.refund(id);
        assertEq(campaign.getCampaign(id).pledged, 50e6);
        assertFalse(campaign.isSuccessful(id));

        vm.warp(deadline + 400 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignEnded.selector, id));
        campaign.pledge(id, GOAL);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.GoalNotReached.selector, id));
        campaign.withdraw(id);
        vm.prank(bob);
        campaign.refund(id);
    }

    function test_outcome_noEarlyFinalizeEvenWhenGoalMet() public {
        _pledge(alice, GOAL * 2);
        assertFalse(campaign.isSuccessful(id));
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotEnded.selector, id));
        campaign.withdraw(id);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignNotEnded.selector, id));
        campaign.refund(id);
        // More pledges are still accepted until the deadline.
        _pledge(bob, 1e6);
        assertEq(campaign.getCampaign(id).pledged, GOAL * 2 + 1e6);
    }

    // ---------------------------------------------------------------- reentrancy

    function test_reentrancy_refundCannotReenter() public {
        ReentrantToken evil = new ReentrantToken();
        Campaign c = new Campaign(IERC20(address(evil)));
        uint256 cid = c.createCampaign(GOAL, deadline, beneficiary);
        evil.mint(address(evil), 10e6);
        evil.pledgeAs(c, cid, 10e6);
        _endCampaign();

        evil.arm(c, cid, ReentrantToken.Hook.Refund);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        evil.refundAs(c, cid);
    }

    function test_reentrancy_withdrawCannotReenter() public {
        ReentrantToken evil = new ReentrantToken();
        Campaign c = new Campaign(IERC20(address(evil)));
        uint256 cid = c.createCampaign(GOAL, deadline, address(evil));
        evil.mint(address(evil), GOAL);
        evil.pledgeAs(c, cid, GOAL);
        _endCampaign();

        evil.arm(c, cid, ReentrantToken.Hook.Withdraw);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        evil.withdrawAs(c, cid);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_create_deadlineWindow(uint64 dl) public {
        bool ok = dl > block.timestamp && dl <= block.timestamp + campaign.MAX_DURATION();
        if (!ok) vm.expectRevert(abi.encodeWithSelector(Campaign.InvalidDeadline.selector, dl));
        uint256 newId = campaign.createCampaign(GOAL, dl, beneficiary);
        if (ok) assertEq(campaign.getCampaign(newId).deadline, dl);
    }

    function testFuzz_pledge_onlyBeforeDeadline(uint256 warpTo, uint256 amount) public {
        warpTo = bound(warpTo, block.timestamp, uint256(deadline) + 365 days);
        amount = bound(amount, 1, 1_000e6);
        vm.warp(warpTo);
        vm.prank(alice);
        if (warpTo >= deadline) vm.expectRevert(abi.encodeWithSelector(Campaign.CampaignEnded.selector, id));
        campaign.pledge(id, amount);
        assertEq(campaign.pledgeOf(id, alice), warpTo < deadline ? amount : 0);
    }

    function testFuzz_settlement(uint256 a, uint256 b, uint256 goal, uint256 duration) public {
        goal = bound(goal, 1, 2_000e6);
        duration = bound(duration, 1, campaign.MAX_DURATION());
        a = bound(a, 1, 1_000e6);
        b = bound(b, 1, 1_000e6);
        uint64 dl = uint64(block.timestamp + duration);
        uint256 cid = campaign.createCampaign(goal, dl, beneficiary);

        vm.prank(alice);
        campaign.pledge(cid, a);
        vm.prank(bob);
        campaign.pledge(cid, b);
        vm.warp(dl);

        if (a + b >= goal) {
            vm.prank(alice);
            vm.expectRevert(abi.encodeWithSelector(Campaign.GoalReached.selector, cid));
            campaign.refund(cid);
            vm.prank(beneficiary);
            campaign.withdraw(cid);
            assertEq(token.balanceOf(beneficiary), a + b);
        } else {
            vm.prank(beneficiary);
            vm.expectRevert(abi.encodeWithSelector(Campaign.GoalNotReached.selector, cid));
            campaign.withdraw(cid);
            vm.prank(alice);
            campaign.refund(cid);
            vm.prank(bob);
            campaign.refund(cid);
            assertEq(token.balanceOf(alice), 1_000e6);
            assertEq(token.balanceOf(bob), 1_000e6);
        }
        assertEq(token.balanceOf(address(campaign)), 0);
    }

    function testFuzz_pledgeWithAuth(uint256 amount, bytes32 salt) public {
        amount = bound(amount, 1, 1_000e6);
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(id, amount, salt, vb);
        vm.prank(relayer);
        campaign.pledgeWithAuthorization(id, alice, amount, 0, vb, salt, v, r, s);
        assertEq(campaign.pledgeOf(id, alice), amount);
        assertEq(token.balanceOf(address(campaign)), amount);
    }
}

/// @dev ERC-20 that calls back into a Campaign from inside `transfer`, to exercise the guard.
contract ReentrantToken is ERC20 {
    enum Hook {
        None,
        Refund,
        Withdraw
    }

    Hook public hook;
    Campaign public target;
    uint256 public targetId;

    constructor() ERC20("Evil", "EVL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(Campaign c, uint256 id, Hook h) external {
        target = c;
        targetId = id;
        hook = h;
    }

    function pledgeAs(Campaign c, uint256 id, uint256 amount) external {
        _approve(address(this), address(c), amount);
        c.pledge(id, amount);
    }

    function refundAs(Campaign c, uint256 id) external {
        c.refund(id);
    }

    function withdrawAs(Campaign c, uint256 id) external {
        c.withdraw(id);
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        Hook h = hook;
        if (h != Hook.None) {
            hook = Hook.None;
            if (h == Hook.Refund) target.refund(targetId);
            else target.withdraw(targetId);
        }
        return super.transfer(to, amount);
    }
}
