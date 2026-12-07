// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Campaign} from "../src/Campaign.sol";
import {CampaignProfiles} from "../src/CampaignProfiles.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract CampaignProfilesTest is Test {
    MockUSD8 token;
    Campaign campaign;
    CampaignProfiles profiles;

    address creator = makeAddr("creator");
    address beneficiary = makeAddr("beneficiary");
    address alice = makeAddr("alice");

    uint256 constant GOAL = 100e6;
    uint64 deadline;
    uint256 id;

    // A 4-byte UTF-8 character (U+1F3D4 SNOW CAPPED MOUNTAIN) and a 2-byte one (U+00E9).
    string constant MOUNTAIN = unicode"🏔";
    string constant E_ACUTE = unicode"é";

    function setUp() public {
        token = new MockUSD8();
        campaign = new Campaign(IERC20(address(token)));
        profiles = new CampaignProfiles(campaign);
        deadline = uint64(block.timestamp + 7 days);
        vm.prank(creator);
        id = campaign.createCampaign(GOAL, deadline, beneficiary);
        token.mint(alice, 1_000e6);
        vm.prank(alice);
        token.approve(address(campaign), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    /// `n` bytes of "a".
    function _str(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i; i < n; ++i) {
            b[i] = "a";
        }
        return string(b);
    }

    /// `unit` repeated `n` times.
    function _repeat(string memory unit, uint256 n) internal pure returns (string memory s) {
        for (uint256 i; i < n; ++i) {
            s = string.concat(s, unit);
        }
    }

    /// An https link of exactly `n` bytes (n >= 8).
    function _link(uint256 n) internal pure returns (string memory) {
        return string.concat("https://", _str(n - 8));
    }

    function _set(string memory title, string memory organizer, string memory bio, string memory link)
        internal
    {
        vm.prank(beneficiary);
        profiles.setProfile(id, title, organizer, bio, link);
    }

    function _assertProfile(
        uint256 campaignId,
        string memory title,
        string memory organizer,
        string memory bio,
        string memory link
    ) internal view {
        CampaignProfiles.Profile memory p = profiles.getProfile(campaignId);
        assertEq(p.title, title, "title");
        assertEq(p.organizer, organizer, "organizer");
        assertEq(p.bio, bio, "bio");
        assertEq(p.link, link, "link");
    }

    // ---------------------------------------------------------------- constructor

    function test_constructor_storesCampaign() public view {
        assertEq(address(profiles.campaign()), address(campaign));
    }

    function test_constructor_campaignIsImmutable() public view {
        // An immutable lives in the runtime code, not in storage. The contract's only storage
        // variable is the profiles mapping at slot 0, whose slot itself is never written.
        assertEq(vm.load(address(profiles), bytes32(0)), bytes32(0));
        bytes memory code = address(profiles).code;
        bytes20 needle = bytes20(address(campaign));
        bool found;
        for (uint256 i; i + 20 <= code.length && !found; ++i) {
            bytes20 window;
            assembly {
                window := mload(add(add(code, 32), i))
            }
            found = window == needle;
        }
        assertTrue(found, "campaign address not embedded in runtime code");
    }

    function test_constructor_rejectsZeroAddress() public {
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.InvalidCampaign.selector, address(0)));
        new CampaignProfiles(Campaign(address(0)));
    }

    function test_constructor_rejectsAddressWithoutCode() public {
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.InvalidCampaign.selector, alice));
        new CampaignProfiles(Campaign(alice));
    }

    function test_constructor_rejectsContractThatIsNotACampaign() public {
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.InvalidCampaign.selector, address(token)));
        new CampaignProfiles(Campaign(address(token)));
    }

    // ---------------------------------------------------------------- set / update

    function test_set_storesAndEmits() public {
        vm.expectEmit(true, true, false, true, address(profiles));
        emit CampaignProfiles.ProfileSet(id, beneficiary);
        _set("Summit", "Bhari", "Training for an 8,000m peak.", "https://github.com/BhariGowda");

        _assertProfile(id, "Summit", "Bhari", "Training for an 8,000m peak.", "https://github.com/BhariGowda");
        assertEq(profiles.getProfile(id).updatedAt, block.timestamp);
    }

    function test_set_beneficiaryCanUpdate() public {
        _set("First", "Org A", "Bio A", "https://a.example");
        vm.warp(block.timestamp + 1 hours);
        _set("Second", "", "", "http://b.example");

        _assertProfile(id, "Second", "", "", "http://b.example");
        assertEq(profiles.getProfile(id).updatedAt, block.timestamp);
    }

    function test_set_allowedAfterDeadlineAndAfterWithdraw() public {
        vm.prank(alice);
        campaign.pledge(id, GOAL);
        vm.warp(deadline);
        _set("After deadline", "", "", "");
        vm.prank(beneficiary);
        campaign.withdraw(id);
        _set("After withdraw", "", "", "");
        _assertProfile(id, "After withdraw", "", "", "");
    }

    function test_set_profilesAreIndependentPerCampaign() public {
        address other = makeAddr("other");
        uint256 id2 = campaign.createCampaign(GOAL, deadline, other);
        _set("One", "", "", "");
        vm.prank(other);
        profiles.setProfile(id2, "Two", "", "", "");

        _assertProfile(id, "One", "", "", "");
        _assertProfile(id2, "Two", "", "", "");
        // The beneficiary of one campaign has no say over another.
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, id2));
        profiles.setProfile(id2, "Hijack", "", "", "");
    }

    function test_getProfile_emptyWhenNeverSet() public view {
        CampaignProfiles.Profile memory p = profiles.getProfile(id);
        assertEq(bytes(p.title).length, 0);
        assertEq(p.updatedAt, 0);
        // Unknown ids read as empty too; getProfile never reverts.
        assertEq(profiles.getProfile(0).updatedAt, 0);
        assertEq(profiles.getProfile(type(uint256).max).updatedAt, 0);
    }

    // ---------------------------------------------------------------- authorization

    function test_set_revertsForNonBeneficiary() public {
        // The creator is not the beneficiary and gets no rights over the profile.
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, id));
        profiles.setProfile(id, "x", "", "", "");

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, id));
        profiles.setProfile(id, "x", "", "", "");
    }

    function test_update_revertsForNonBeneficiary() public {
        _set("Original", "Org", "Bio", "https://ok.example");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, id));
        profiles.setProfile(id, "Replaced", "", "", "");
        _assertProfile(id, "Original", "Org", "Bio", "https://ok.example");
    }

    function test_set_revertsForNonexistentCampaign() public {
        vm.startPrank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, 0));
        profiles.setProfile(0, "x", "", "", "");
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, 2));
        profiles.setProfile(2, "x", "", "", "");
        vm.stopPrank();
        // Not even the zero address, which every unknown id "has" as beneficiary.
        vm.prank(address(0));
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, 2));
        profiles.setProfile(2, "x", "", "", "");
    }

    // ---------------------------------------------------------------- length limits

    function test_limits_constants() public view {
        assertEq(profiles.MAX_TITLE(), 80);
        assertEq(profiles.MAX_ORGANIZER(), 60);
        assertEq(profiles.MAX_BIO(), 500);
        assertEq(profiles.MAX_LINK(), 200);
    }

    function test_title_maxAcceptedMaxPlusOneRejected() public {
        _set(_str(80), "", "", "");
        assertEq(bytes(profiles.getProfile(id).title).length, 80);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.TitleTooLong.selector, 81));
        profiles.setProfile(id, _str(81), "", "", "");
    }

    function test_organizer_maxAcceptedMaxPlusOneRejected() public {
        _set("t", _str(60), "", "");
        assertEq(bytes(profiles.getProfile(id).organizer).length, 60);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.OrganizerTooLong.selector, 61));
        profiles.setProfile(id, "t", _str(61), "", "");
    }

    function test_bio_maxAcceptedMaxPlusOneRejected() public {
        _set("t", "", _str(500), "");
        assertEq(bytes(profiles.getProfile(id).bio).length, 500);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.BioTooLong.selector, 501));
        profiles.setProfile(id, "t", "", _str(501), "");
    }

    function test_link_maxAcceptedMaxPlusOneRejected() public {
        _set("t", "", "", _link(200));
        assertEq(bytes(profiles.getProfile(id).link).length, 200);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.LinkTooLong.selector, 201));
        profiles.setProfile(id, "t", "", "", _link(201));
    }

    function test_limits_countBytesNotCharacters() public {
        // 20 four-byte characters = 80 bytes: fits the title. 21 = 84 bytes: does not.
        _set(_repeat(MOUNTAIN, 20), "", "", "");
        assertEq(bytes(profiles.getProfile(id).title).length, 80);
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.TitleTooLong.selector, 84));
        profiles.setProfile(id, _repeat(MOUNTAIN, 21), "", "", "");

        // 30 two-byte characters = 60 bytes: fits the organizer. 31 = 62 bytes: does not.
        _set("t", _repeat(E_ACUTE, 30), "", "");
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.OrganizerTooLong.selector, 62));
        profiles.setProfile(id, "t", _repeat(E_ACUTE, 31), "", "");
    }

    // ---------------------------------------------------------------- empty strings

    /// Title is required; organizer, bio and link are optional and may be empty.
    function test_empty_titleRejectedOthersAllowed() public {
        vm.prank(beneficiary);
        vm.expectRevert(CampaignProfiles.EmptyTitle.selector);
        profiles.setProfile(id, "", "Org", "Bio", "https://ok.example");

        _set("Only a title", "", "", "");
        _assertProfile(id, "Only a title", "", "", "");
        assertGt(profiles.getProfile(id).updatedAt, 0);
    }

    function test_update_canClearOptionalFields() public {
        _set("t", "Org", "Bio", "https://ok.example");
        _set("t", "", "", "");
        _assertProfile(id, "t", "", "", "");
    }

    // ---------------------------------------------------------------- link scheme

    function test_link_acceptsHttpAndHttps() public {
        _set("t", "", "", "https://example.com/path?q=1");
        _set("t", "", "", "http://example.com");
    }

    function test_link_rejectsOtherSchemes() public {
        string[9] memory bad = [
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "ftp://example.com",
            "HTTPS://example.com",
            "Http://example.com",
            "https:/example.com",
            " https://example.com",
            "//example.com",
            "example.com"
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(beneficiary);
            vm.expectRevert(CampaignProfiles.InvalidLinkScheme.selector);
            profiles.setProfile(id, "t", "", "", bad[i]);
        }
        // A bare "https://" with nothing after it passes the on-chain prefix check. The front end
        // refuses to render it as a link because it has no host.
        _set("t", "", "", "https://");
    }

    // ---------------------------------------------------------------- no effect on Campaign

    function test_profiles_doNotAffectCampaignState() public {
        vm.prank(alice);
        campaign.pledge(id, 40e6);
        Campaign.CampaignInfo memory before = campaign.getCampaign(id);
        uint256 countBefore = campaign.campaignCount();
        uint256 balBefore = token.balanceOf(address(campaign));
        uint256 pledgeBefore = campaign.pledgeOf(id, alice);
        uint256 benBefore = token.balanceOf(beneficiary);

        _set("t", "o", "b", "https://ok.example");
        _set("t2", "", "", "");

        Campaign.CampaignInfo memory afterSet = campaign.getCampaign(id);
        assertEq(afterSet.beneficiary, before.beneficiary);
        assertEq(afterSet.deadline, before.deadline);
        assertEq(afterSet.withdrawn, before.withdrawn);
        assertEq(afterSet.goal, before.goal);
        assertEq(afterSet.pledged, before.pledged);
        assertEq(campaign.campaignCount(), countBefore);
        assertEq(token.balanceOf(address(campaign)), balBefore);
        assertEq(campaign.pledgeOf(id, alice), pledgeBefore);
        assertEq(token.balanceOf(beneficiary), benBefore);
        assertEq(token.balanceOf(address(profiles)), 0);

        // Settlement still works exactly as without a profile: goal missed, alice refunds in full.
        vm.warp(deadline);
        vm.prank(alice);
        campaign.refund(id);
        assertEq(token.balanceOf(alice), 1_000e6);
    }

    function test_profiles_holdNoEtherOrTokens() public {
        (bool ok,) = address(profiles).call{value: 1 ether}("");
        assertFalse(ok, "accepted ether");
    }

    // ---------------------------------------------------------------- fuzz

    /// Each field accepts exactly the lengths up to its limit (title also needs at least 1 byte).
    function testFuzz_fieldLengths(uint8 field, uint16 len) public {
        field = uint8(bound(field, 0, 3));
        uint256 n = bound(len, 0, 600);
        string memory title = "t";
        string memory organizer;
        string memory bio;
        string memory link;
        bytes memory err;
        if (field == 0) {
            title = _str(n);
            if (n == 0) err = abi.encodeWithSelector(CampaignProfiles.EmptyTitle.selector);
            else if (n > 80) err = abi.encodeWithSelector(CampaignProfiles.TitleTooLong.selector, n);
        } else if (field == 1) {
            organizer = _str(n);
            if (n > 60) err = abi.encodeWithSelector(CampaignProfiles.OrganizerTooLong.selector, n);
        } else if (field == 2) {
            bio = _str(n);
            if (n > 500) err = abi.encodeWithSelector(CampaignProfiles.BioTooLong.selector, n);
        } else {
            n = bound(n, 8, 600);
            link = _link(n);
            if (n > 200) err = abi.encodeWithSelector(CampaignProfiles.LinkTooLong.selector, n);
        }

        vm.prank(beneficiary);
        if (err.length > 0) vm.expectRevert(err);
        profiles.setProfile(id, title, organizer, bio, link);
        if (err.length == 0) _assertProfile(id, title, organizer, bio, link);
        else assertEq(profiles.getProfile(id).updatedAt, 0);
    }

    /// Multibyte UTF-8: the limit is on bytes, so k-byte characters fit max / k times.
    function testFuzz_multibyteLengths(uint8 width, uint8 count, uint8 field) public {
        string[4] memory units = ["a", E_ACUTE, unicode"€", MOUNTAIN]; // 1, 2, 3 and 4 bytes
        uint256 w = bound(width, 0, 3);
        string memory unit = units[w];
        assertEq(bytes(unit).length, w + 1);
        uint256 c = bound(count, 1, 170);
        string memory s = _repeat(unit, c);
        uint256 n = c * (w + 1);

        field = uint8(bound(field, 0, 2));
        uint256 max = field == 0 ? 80 : field == 1 ? 60 : 500;
        vm.prank(beneficiary);
        if (n > max) {
            bytes4 sel = field == 0
                ? CampaignProfiles.TitleTooLong.selector
                : field == 1
                    ? CampaignProfiles.OrganizerTooLong.selector
                    : CampaignProfiles.BioTooLong.selector;
            vm.expectRevert(abi.encodeWithSelector(sel, n));
        }
        if (field == 0) profiles.setProfile(id, s, "", "", "");
        else if (field == 1) profiles.setProfile(id, "t", s, "", "");
        else profiles.setProfile(id, "t", "", s, "");

        if (n <= max) {
            CampaignProfiles.Profile memory p = profiles.getProfile(id);
            assertEq(field == 0 ? p.title : field == 1 ? p.organizer : p.bio, s);
        }
    }

    function testFuzz_unauthorizedCaller(address caller) public {
        vm.assume(caller != beneficiary);
        _set("Original", "", "", "");
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.NotBeneficiary.selector, id));
        profiles.setProfile(id, "Changed", "", "", "");
        _assertProfile(id, "Original", "", "", "");
    }

    function testFuzz_nonexistentCampaign(uint256 badId, address caller) public {
        vm.assume(badId == 0 || badId > campaign.campaignCount());
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(CampaignProfiles.CampaignNotFound.selector, badId));
        profiles.setProfile(badId, "t", "", "", "");
        assertEq(profiles.getProfile(badId).updatedAt, 0);
    }

    function testFuzz_repeatedUpdatesKeepLatest(bytes32 seed, uint8 rounds) public {
        uint256 r = bound(rounds, 1, 12);
        string memory title;
        string memory organizer;
        string memory bio;
        string memory link;
        for (uint256 i; i < r; ++i) {
            bytes32 h = keccak256(abi.encode(seed, i));
            title = _str(1 + uint8(h[0]) % 80);
            organizer = _str(uint8(h[1]) % 61);
            bio = _str(uint16(bytes2(h << 16)) % 501);
            link = uint8(h[4]) % 3 == 0 ? "" : _link(8 + uint8(h[5]) % 193);
            vm.warp(block.timestamp + 1);
            _set(title, organizer, bio, link);
        }
        _assertProfile(id, title, organizer, bio, link);
        assertEq(profiles.getProfile(id).updatedAt, block.timestamp);
    }
}
