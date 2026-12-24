import { fromBase64, toBase64 } from "./bytes";
import type { Identity, PublicIdentity } from "./identity";
import { announcePacket, decode, encode, hasUsableKey, parseAnnounce } from "./packet";

/**
 * A contact card shown as a QR code: a signed announce, the same bytes a phone sends over
 * the radio. Scanning it from someone's screen gives you their real keys, so nobody can
 * sit in the middle and no safety number needs comparing.
 */
export const CONTACT_PREFIX = "FERRYID1:";

export function contactCode(me: Identity, now = Date.now()): string {
  return CONTACT_PREFIX + toBase64(encode(announcePacket(me, now)));
}

/** The person behind a scanned code, or null if it isn't a valid, correctly signed Ferry contact. */
export function parseContactCode(text: string): PublicIdentity | null {
  if (!text.startsWith(CONTACT_PREFIX)) return null;
  try {
    const who = parseAnnounce(decode(fromBase64(text.slice(CONTACT_PREFIX.length))));
    return who && hasUsableKey(who) ? who : null;
  } catch {
    return null;
  }
}
