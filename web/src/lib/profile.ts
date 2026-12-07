import { PROFILE_LIMITS } from "@aevum-kit/aevum";

/**
 * Campaign profiles: optional metadata from CampaignProfiles.sol, written by each campaign's
 * beneficiary. It is not verified by anyone. Everything that decides how profile data is checked
 * or turned into a link lives here, so the list, the detail page and the forms agree.
 *
 * Rules for rendering (see docs/SECURITY.md, "Campaign Profiles"):
 *  - every field is plain React text, never HTML;
 *  - a link is only clickable if `safeLink` accepts it, and its full host is always shown.
 */

export { PROFILE_LIMITS };

/** What `CampaignProfiles.getProfile(id)` returns. */
export interface CampaignProfile {
  title: string;
  organizer: string;
  bio: string;
  link: string;
  updatedAt: bigint;
}

/** A stored profile, or null when the beneficiary never set one (`updatedAt == 0`). */
export function toProfile(raw: CampaignProfile | undefined | null): CampaignProfile | null {
  if (!raw || raw.updatedAt === 0n || !raw.title) return null;
  return raw;
}

/** UTF-8 byte length, the unit the contract's limits use (`bytes(value).length`). */
export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

export interface SafeLink {
  /** Normalised URL to put in href. */
  href: string;
  /** Full host (with port, if any) as the URL parser sees it. Internationalised names stay in xn-- form. */
  host: string;
  secure: boolean;
}

// Whitespace, C0/C1 control characters, and invisible or direction-changing format characters
// that can make a URL read differently from where it goes.
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/;

/**
 * A link that is safe to render as <a href>, or null. Accepts only absolute http(s) URLs that
 * start with a lowercase "https://" or "http://" (the same prefix the contract requires), have a
 * host, carry no username or password, and contain no whitespace, control or invisible characters.
 * On-chain data is not trusted: this runs on every render, whatever the contract accepted.
 */
export function safeLink(raw: string | null | undefined): SafeLink | null {
  if (!raw || raw.length > 2048) return null;
  if (UNSAFE_CHARS.test(raw)) return null;
  if (!raw.startsWith("https://") && !raw.startsWith("http://")) return null;
  // Parsers repair "https:///host" and backslashes in ways a reader wouldn't expect. Refuse them.
  if (/^https?:\/\/\//.test(raw) || raw.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname) return null;
  // "https://yourbank.com@evil.example" goes to evil.example; refuse anything with credentials.
  if (url.username || url.password) return null;
  return { href: url.href, host: url.host, secure: url.protocol === "https:" };
}

export interface ProfileInput {
  title: string;
  organizer: string;
  bio: string;
  link: string;
}

export interface ProfileCheck {
  title?: string;
  organizer?: string;
  bio?: string;
  link?: string;
  /** Trimmed values, present only when every field passes. */
  parsed?: ProfileInput;
}

/**
 * The checks `setProfile` makes, run before the wallet opens, plus a stricter link check (a link
 * the app would refuse to render is refused here too). Values are trimmed first.
 */
export function checkProfile(input: ProfileInput): ProfileCheck {
  const v: ProfileInput = {
    title: input.title.trim(),
    organizer: input.organizer.trim(),
    bio: input.bio.trim(),
    link: input.link.trim(),
  };
  const out: ProfileCheck = {};
  const over = (field: keyof ProfileInput) => {
    const n = byteLength(v[field]);
    const max = PROFILE_LIMITS[field];
    return n > max ? `${n} bytes; the limit is ${max} bytes (accented letters and emoji take 2 to 4 bytes each).` : undefined;
  };
  out.title = v.title ? over("title") : "A title is required.";
  out.organizer = over("organizer");
  out.bio = over("bio");
  out.link = over("link");
  if (!out.link && v.link) {
    if (!v.link.startsWith("https://") && !v.link.startsWith("http://")) out.link = "Use a full address starting with https:// (or http://).";
    else if (!safeLink(v.link)) out.link = "This isn't a usable web address: it needs a host, and no spaces, login details or hidden characters.";
  }
  if (!out.title && !out.organizer && !out.bio && !out.link) out.parsed = v;
  return out;
}
