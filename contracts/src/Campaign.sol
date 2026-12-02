// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
// Storage-based guard. Do not swap for ReentrancyGuardTransient: Aevum runs Shanghai, which has no TSTORE.
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice The one EIP-3009 function this contract needs. tUSD8 on Aevum implements it.
interface IERC3009Receive {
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
}

/// @title Campaign
/// @notice All-or-nothing crowdfunding in one stablecoin. Anyone can open a campaign with a goal,
///         a deadline and a beneficiary. Backers pledge until the deadline. After it:
///         - total pledged >= goal: the beneficiary withdraws everything, once;
///         - otherwise: each backer pulls back exactly what they pledged.
/// @dev Pledges are held by this contract, never forwarded early. Campaign terms cannot change
///      after creation and there is no owner or admin, so the only ways tokens leave are
///      `withdraw` (to the beneficiary) and `refund` (to the backer who pledged).
///      The token must be a plain ERC-20 (no fee on transfer, no rebasing) that implements
///      EIP-3009 `receiveWithAuthorization`, like tUSD8.
contract Campaign is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct CampaignInfo {
        address beneficiary; // slot 0 (20 bytes)
        uint64 deadline; //     slot 0 (8 bytes)
        bool withdrawn; //      slot 0 (1 byte)
        uint256 goal;
        uint256 pledged; // running total; frozen once the deadline passes
    }

    /// @notice Longest a campaign can run. Catches a deadline given in milliseconds by mistake,
    ///         which would otherwise lock every pledge for thousands of years.
    uint256 public constant MAX_DURATION = 365 days;

    IERC20 public immutable token;

    /// @notice Number of campaigns created. Ids run from 1 to `campaignCount`; 0 is never used.
    uint256 public campaignCount;

    mapping(uint256 id => CampaignInfo) private _campaigns;
    mapping(uint256 id => mapping(address backer => uint256)) public pledgeOf;

    event CampaignCreated(
        uint256 indexed id,
        address indexed creator,
        address indexed beneficiary,
        uint256 goal,
        uint64 deadline
    );
    event Pledged(uint256 indexed id, address indexed backer, uint256 amount, uint256 totalPledged);
    event Withdrawn(uint256 indexed id, address indexed beneficiary, uint256 amount);
    event Refunded(uint256 indexed id, address indexed backer, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error ZeroGoal();
    error InvalidDeadline(uint64 deadline);
    error CampaignNotFound(uint256 id);
    error CampaignEnded(uint256 id);
    error CampaignNotEnded(uint256 id);
    error GoalNotReached(uint256 id);
    error GoalReached(uint256 id);
    error AlreadyWithdrawn(uint256 id);
    error NotBeneficiary(uint256 id);
    error NothingToRefund(uint256 id);

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    // ---------------------------------------------------------------- create

    /// @notice Open a campaign. `deadline` is a unix timestamp in seconds: pledges are accepted
    ///         while `block.timestamp < deadline`, settlement is possible from `deadline` on.
    /// @return id The new campaign's id. Read it from the return value or the `CampaignCreated`
    ///         event; do not predict it, another creation can land first.
    function createCampaign(uint256 goal, uint64 deadline, address beneficiary)
        external
        returns (uint256 id)
    {
        if (goal == 0) revert ZeroGoal();
        if (beneficiary == address(0)) revert ZeroAddress();
        if (deadline <= block.timestamp || deadline > block.timestamp + MAX_DURATION) {
            revert InvalidDeadline(deadline);
        }

        id = ++campaignCount;
        _campaigns[id] = CampaignInfo({
            beneficiary: beneficiary, deadline: deadline, withdrawn: false, goal: goal, pledged: 0
        });
        emit CampaignCreated(id, msg.sender, beneficiary, goal, deadline);
    }

    // ---------------------------------------------------------------- pledge

    /// @notice Pledge `amount` to campaign `id` from tokens you have approved to this contract.
    function pledge(uint256 id, uint256 amount) external nonReentrant {
        _recordPledge(id, msg.sender, amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Pledge with an EIP-3009 `ReceiveWithAuthorization` signed by `from`. Anyone can
    ///         submit it (a relayer pays the gas); the pledge is always credited to `from`.
    /// @param salt Any value the backer picks, unique per pledge. The caller never supplies the
    ///        EIP-3009 nonce: this contract derives it as `authorizationNonce(id, from, amount, salt)`
    ///        and passes that to the token. A signature made for campaign A therefore fails
    ///        signature recovery if submitted for campaign B (or another chain or deployment).
    /// @dev `receiveWithAuthorization` only lets the payee (`to`, which must be this contract)
    ///      redeem the signature, so it can't be front-run into a plain transfer.
    function pledgeWithAuthorization(
        uint256 id,
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 salt,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        if (from == address(0)) revert ZeroAddress();
        _recordPledge(id, from, amount);
        _receive(from, amount, validAfter, validBefore, authorizationNonce(id, from, amount, salt), v, r, s);
    }

    /// @notice The EIP-3009 nonce `from` signs to pledge `amount` to campaign `id` through this contract.
    /// @dev Same idea as `Checkout.authorizationNonce`, extended. `address(this)` and `block.chainid`
    ///      are already in tUSD8's EIP-712 domain, and `from`/`amount` already in the signed struct;
    ///      repeating them here costs little and keeps the binding explicit if the token's domain
    ///      handling ever differs.
    function authorizationNonce(uint256 id, address from, uint256 amount, bytes32 salt)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(address(this), block.chainid, id, from, amount, salt));
    }

    // ---------------------------------------------------------------- settle

    /// @notice After the deadline, if the goal was met, the beneficiary takes the full amount. Once.
    function withdraw(uint256 id) external nonReentrant {
        CampaignInfo storage c = _existing(id);
        if (msg.sender != c.beneficiary) revert NotBeneficiary(id);
        if (block.timestamp < c.deadline) revert CampaignNotEnded(id);
        if (c.pledged < c.goal) revert GoalNotReached(id);
        if (c.withdrawn) revert AlreadyWithdrawn(id);

        c.withdrawn = true;
        uint256 amount = c.pledged;
        emit Withdrawn(id, msg.sender, amount);

        token.safeTransfer(msg.sender, amount);
    }

    /// @notice After the deadline, if the goal was missed, take back what you pledged.
    function refund(uint256 id) external nonReentrant {
        CampaignInfo storage c = _existing(id);
        if (block.timestamp < c.deadline) revert CampaignNotEnded(id);
        if (c.pledged >= c.goal) revert GoalReached(id);
        uint256 amount = pledgeOf[id][msg.sender];
        if (amount == 0) revert NothingToRefund(id);

        pledgeOf[id][msg.sender] = 0;
        emit Refunded(id, msg.sender, amount);

        token.safeTransfer(msg.sender, amount);
    }

    // ---------------------------------------------------------------- views

    function getCampaign(uint256 id) external view returns (CampaignInfo memory) {
        return _campaigns[id];
    }

    /// @notice True once the deadline has passed and the goal was met.
    function isSuccessful(uint256 id) external view returns (bool) {
        CampaignInfo storage c = _campaigns[id];
        return c.beneficiary != address(0) && block.timestamp >= c.deadline && c.pledged >= c.goal;
    }

    // ---------------------------------------------------------------- internal

    function _recordPledge(uint256 id, address backer, uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        CampaignInfo storage c = _existing(id);
        if (block.timestamp >= c.deadline) revert CampaignEnded(id);

        pledgeOf[id][backer] += amount;
        uint256 total = c.pledged + amount;
        c.pledged = total;
        emit Pledged(id, backer, amount, total);
    }

    /// @dev Split out of `pledgeWithAuthorization` to stay under the stack limit without via-IR.
    function _receive(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) private {
        IERC3009Receive(address(token))
            .receiveWithAuthorization(from, address(this), amount, validAfter, validBefore, nonce, v, r, s);
    }

    function _existing(uint256 id) private view returns (CampaignInfo storage c) {
        c = _campaigns[id];
        if (c.beneficiary == address(0)) revert CampaignNotFound(id);
    }
}
