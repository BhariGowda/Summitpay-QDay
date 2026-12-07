// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Campaign} from "./Campaign.sol";

/// @title CampaignProfiles
/// @notice Optional, human-readable metadata for campaigns on one deployed Campaign contract: a
///         title, an organizer name, a short bio and one link. Only a campaign's beneficiary, as
///         Campaign itself reports it, can set or change its profile, and can do so at any time.
/// @dev This contract only ever reads Campaign (`getCampaign`, `campaignCount`) and holds no
///      tokens, so a profile cannot change a campaign's goal, deadline, beneficiary, pledges or
///      payouts. There is no owner, admin or upgrade path.
///
///      Profiles are what the beneficiary says about themselves. Nothing here checks that the
///      organizer is who they claim to be. Front ends must render every field as plain text and
///      must validate `link` again before showing it as a link.
///
///      Validation, all on byte length (`bytes(value).length`), not characters:
///      - title: 1 to 80 bytes. Required, so a stored profile always has a name to show.
///      - organizer: 0 to 60 bytes. bio: 0 to 500 bytes. Empty means "not given".
///      - link: empty, or 0 to 200 bytes starting with exactly "https://" or "http://" (lowercase).
///        That prefix is the only URL check on chain.
contract CampaignProfiles {
    struct Profile {
        string title;
        string organizer;
        string bio;
        string link;
        uint64 updatedAt; // block.timestamp of the last setProfile; 0 means no profile was ever set
    }

    uint256 public constant MAX_TITLE = 80;
    uint256 public constant MAX_ORGANIZER = 60;
    uint256 public constant MAX_BIO = 500;
    uint256 public constant MAX_LINK = 200;

    Campaign public immutable campaign;

    mapping(uint256 id => Profile) private _profiles;

    event ProfileSet(uint256 indexed id, address indexed beneficiary);

    error InvalidCampaign(address campaign);
    error CampaignNotFound(uint256 id);
    error NotBeneficiary(uint256 id);
    error EmptyTitle();
    error TitleTooLong(uint256 length);
    error OrganizerTooLong(uint256 length);
    error BioTooLong(uint256 length);
    error LinkTooLong(uint256 length);
    error InvalidLinkScheme();

    constructor(Campaign campaign_) {
        address a = address(campaign_);
        if (a == address(0) || a.code.length == 0) revert InvalidCampaign(a);
        // Something with code that isn't a Campaign (tUSD8, a typo'd address) fails here.
        try campaign_.campaignCount() returns (uint256) {}
        catch {
            revert InvalidCampaign(a);
        }
        campaign = campaign_;
    }

    /// @notice Set or replace the profile of campaign `id`. Only its beneficiary can call this.
    function setProfile(
        uint256 id,
        string calldata title,
        string calldata organizer,
        string calldata bio,
        string calldata link
    ) external {
        address beneficiary = campaign.getCampaign(id).beneficiary;
        // Campaign returns an all-zero struct for ids it never created.
        if (beneficiary == address(0)) revert CampaignNotFound(id);
        if (msg.sender != beneficiary) revert NotBeneficiary(id);

        uint256 n = bytes(title).length;
        if (n == 0) revert EmptyTitle();
        if (n > MAX_TITLE) revert TitleTooLong(n);
        n = bytes(organizer).length;
        if (n > MAX_ORGANIZER) revert OrganizerTooLong(n);
        n = bytes(bio).length;
        if (n > MAX_BIO) revert BioTooLong(n);
        n = bytes(link).length;
        if (n > MAX_LINK) revert LinkTooLong(n);
        if (n != 0 && !_startsWith(link, "https://") && !_startsWith(link, "http://")) {
            revert InvalidLinkScheme();
        }

        _profiles[id] = Profile({
            title: title, organizer: organizer, bio: bio, link: link, updatedAt: uint64(block.timestamp)
        });
        emit ProfileSet(id, beneficiary);
    }

    /// @notice The stored profile of campaign `id`. All fields are empty and `updatedAt` is 0 if
    ///         none was set, including for ids Campaign never created.
    function getProfile(uint256 id) external view returns (Profile memory) {
        return _profiles[id];
    }

    function _startsWith(string calldata s, bytes memory prefix) private pure returns (bool) {
        bytes calldata b = bytes(s);
        if (b.length < prefix.length) return false;
        for (uint256 i; i < prefix.length; ++i) {
            if (b[i] != prefix[i]) return false;
        }
        return true;
    }
}
