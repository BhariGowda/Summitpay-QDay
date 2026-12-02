// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Campaign} from "../src/Campaign.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";

/// @dev Drives Campaign with random sequences of create / pledge / gasless pledge / time / settle,
///      and keeps ghost totals of every token movement in and out.
contract CampaignHandler is Test {
    Campaign public campaign;
    MockUSD8 public token;

    address[] public actors;
    uint256[] internal keys;
    address public beneficiary = makeAddr("inv-beneficiary");

    uint256 public ghostPledged;
    uint256 public ghostRefunded;
    uint256 public ghostWithdrawn;
    uint256 public ghostStranded; // tokens sent to Campaign outside pledge()
    mapping(uint256 id => uint256) public ghostRefundedOf;
    uint256 internal saltCounter;

    constructor(Campaign campaign_, MockUSD8 token_) {
        campaign = campaign_;
        token = token_;
        for (uint256 i; i < 4; ++i) {
            (address a, uint256 k) = makeAddrAndKey(string(abi.encodePacked("inv-actor-", vm.toString(i))));
            actors.push(a);
            keys.push(k);
            token.mint(a, 1e15);
            vm.prank(a);
            token.approve(address(campaign), type(uint256).max);
        }
    }

    function _campaignId(uint256 seed) internal view returns (uint256) {
        uint256 n = campaign.campaignCount();
        return n == 0 ? 0 : bound(seed, 1, n);
    }

    /// Few campaigns keep the per-call invariant loops cheap; pledges still spread across them.
    uint256 public constant MAX_CAMPAIGNS = 6;

    function create(uint256 goal, uint256 duration) external {
        if (campaign.campaignCount() >= MAX_CAMPAIGNS) return;
        goal = bound(goal, 1, 5_000e6);
        duration = bound(duration, 1, 30 days);
        campaign.createCampaign(goal, uint64(block.timestamp + duration), beneficiary);
    }

    function pledge(uint256 actorSeed, uint256 idSeed, uint256 amount) external {
        uint256 id = _campaignId(idSeed);
        if (id == 0) return;
        Campaign.CampaignInfo memory c = campaign.getCampaign(id);
        if (block.timestamp >= c.deadline) return;
        address a = actors[actorSeed % actors.length];
        amount = bound(amount, 1, 2_000e6);

        vm.prank(a);
        campaign.pledge(id, amount);
        ghostPledged += amount;
    }

    function pledgeGasless(uint256 actorSeed, uint256 idSeed, uint256 amount) external {
        uint256 id = _campaignId(idSeed);
        if (id == 0) return;
        Campaign.CampaignInfo memory c = campaign.getCampaign(id);
        if (block.timestamp >= c.deadline) return;
        uint256 i = actorSeed % actors.length;
        amount = bound(amount, 1, 2_000e6);
        bytes32 salt = bytes32(++saltCounter);
        uint256 vb = block.timestamp + 1 hours;

        Signing.Auth memory auth = Signing.Auth({
            from: actors[i],
            to: address(campaign),
            value: amount,
            validAfter: 0,
            validBefore: vb,
            nonce: campaign.authorizationNonce(id, actors[i], amount, salt)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, keys[i], token.DOMAIN_SEPARATOR(), auth);
        campaign.pledgeWithAuthorization(id, actors[i], amount, 0, vb, salt, v, r, s);
        ghostPledged += amount;
    }

    /// Tokens sent straight to the contract. Not a pledge, must not count toward anything.
    function strandByTransfer(uint256 actorSeed, uint256 amount) external {
        amount = bound(amount, 1, 1_000e6);
        vm.prank(actors[actorSeed % actors.length]);
        token.transfer(address(campaign), amount);
        ghostStranded += amount;
    }

    /// A backer signs the wrong EIP-3009 type (TransferWithAuthorization to Campaign) and a third
    /// party submits it on the token directly. Funds land in Campaign with no pledge recorded.
    function strandByTransferWithAuthorization(uint256 actorSeed, uint256 amount) external {
        uint256 i = actorSeed % actors.length;
        amount = bound(amount, 1, 1_000e6);
        bytes32 nonce = keccak256(abi.encode("wrong-type", ++saltCounter));
        uint256 vb = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(),
                actors[i],
                address(campaign),
                amount,
                0,
                vb,
                nonce
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(keys[i], keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
        vm.prank(makeAddr("griefer"));
        token.transferWithAuthorization(actors[i], address(campaign), amount, 0, vb, nonce, v, r, s);
        ghostStranded += amount;
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 10 days));
    }

    function withdraw(uint256 idSeed) external {
        uint256 id = _campaignId(idSeed);
        if (id == 0) return;
        Campaign.CampaignInfo memory c = campaign.getCampaign(id);
        if (block.timestamp < c.deadline || c.pledged < c.goal || c.withdrawn) return;

        vm.prank(beneficiary);
        campaign.withdraw(id);
        ghostWithdrawn += c.pledged;
    }

    function refund(uint256 actorSeed, uint256 idSeed) external {
        uint256 id = _campaignId(idSeed);
        if (id == 0) return;
        Campaign.CampaignInfo memory c = campaign.getCampaign(id);
        address a = actors[actorSeed % actors.length];
        uint256 owed = campaign.pledgeOf(id, a);
        if (block.timestamp < c.deadline || c.pledged >= c.goal || owed == 0) return;

        vm.prank(a);
        campaign.refund(id);
        ghostRefunded += owed;
        ghostRefundedOf[id] += owed;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }
}

contract CampaignInvariantTest is Test {
    Campaign campaign;
    MockUSD8 token;
    CampaignHandler handler;

    function setUp() public {
        token = new MockUSD8();
        campaign = new Campaign(IERC20(address(token)));
        handler = new CampaignHandler(campaign, token);
        targetContract(address(handler));
    }

    function _liabilities() internal view returns (uint256) {
        return handler.ghostPledged() - handler.ghostRefunded() - handler.ghostWithdrawn();
    }

    /// Headline invariant. `>=` because anyone can push tokens in without pledging (a plain
    /// transfer, or a wrongly typed TransferWithAuthorization). Those are stranded, never owed.
    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_balanceCoversPledgesMinusRefundsMinusWithdrawals() public view {
        assertGe(token.balanceOf(address(campaign)), _liabilities());
    }

    /// The surplus over liabilities is exactly what was stranded: nothing owed has leaked out.
    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_surplusIsExactlyStranded() public view {
        assertEq(token.balanceOf(address(campaign)) - _liabilities(), handler.ghostStranded());
    }

    /// Per campaign: what the contract owes adds up exactly to the ghost liabilities, and no campaign both paid the
    /// beneficiary and refunded a backer.
    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_perCampaignSolvency() public view {
        uint256 n = campaign.campaignCount();
        uint256 owed;
        for (uint256 id = 1; id <= n; ++id) {
            Campaign.CampaignInfo memory c = campaign.getCampaign(id);
            uint256 refunded = handler.ghostRefundedOf(id);
            if (c.withdrawn) {
                assertEq(refunded, 0, "withdrawn and refunded");
                assertGe(c.pledged, c.goal, "withdrawn below goal");
            } else {
                owed += c.pledged - refunded;
            }

            // Outstanding per-backer pledges never exceed what the campaign still holds.
            uint256 sumBackers;
            for (uint256 i; i < handler.actorCount(); ++i) {
                sumBackers += campaign.pledgeOf(id, handler.actors(i));
            }
            if (!c.withdrawn) assertEq(sumBackers, c.pledged - refunded, "backer sum mismatch");
        }
        // Exact check on internal accounting, independent of the token balance.
        assertEq(owed, _liabilities(), "internal accounting drift");
    }
}
