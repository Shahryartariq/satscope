/**
 * Ownership proofs: a message signed by a Bitcoin address, packed into a link.
 * Nothing is stored; the link carries the address, message and signature,
 * and the verify page checks the signature again every time it opens.
 */

export interface Proof {
  address: string;
  message: string;
  signature: string;
}

export const MAX_NOTE = 140;
const MAX_MESSAGE = 1000;
const MAX_SIGNATURE = 800;
/** The longest link Satscope can make is about 9,300 characters: 1,000 control characters, each escaped as six. */
const MAX_TOKEN = 10_000;

export function buildProofMessage(address: string, note: string, signedAt: Date): string {
  const lines = ["Satscope ownership proof", `I control this Bitcoin address: ${address}`];
  const clean = note
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NOTE)
    // The cut may land in the middle of an emoji: drop the half that is left.
    .replace(/[\uD800-\uDBFF]$/, "");
  if (clean) lines.push(`Note: ${clean}`);
  lines.push(`Signed: ${signedAt.toISOString()}`);
  return lines.join("\n");
}

/**
 * Reads the parts of a Satscope proof message. Returns null for anything that
 * isn't exactly in that format: an extra line would otherwise be signed text
 * that the proof page doesn't mention.
 */
export function parseProofMessage(message: string): { address: string; note?: string; signedAt: Date } | null {
  const m =
    /^Satscope ownership proof\nI control this Bitcoin address: (\S+)(?:\nNote: ([^\n]+))?\nSigned: (\S+)$/.exec(
      message,
    );
  if (!m) return null;
  const [, address, note, signed] = m;
  const signedAt = new Date(signed!);
  if (Number.isNaN(signedAt.getTime()) || signedAt.toISOString() !== signed) return null;
  return { address: address!, note, signedAt };
}

/** "today", "1 day ago", "40 days ago": an old proof says less about who holds the keys now. */
export function proofAge(signedAt: Date, now = Date.now()): string {
  // Allow for a clock that runs a few minutes fast.
  if (signedAt.getTime() - now > 10 * 60_000) return "a date in the future";
  const days = Math.floor((now - signedAt.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days.toLocaleString("en-US")} days ago`;
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeProof(p: Proof): string {
  return toBase64Url(JSON.stringify({ v: 1, a: p.address, m: p.message, s: p.signature }));
}

export function decodeProof(token: string): Proof | null {
  if (!token || token.length > MAX_TOKEN || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const raw = JSON.parse(fromBase64Url(token)) as { v?: number; a?: unknown; m?: unknown; s?: unknown };
    if (raw.v !== 1 || typeof raw.a !== "string" || typeof raw.m !== "string" || typeof raw.s !== "string") return null;
    return validateProof({ address: raw.a, message: raw.m, signature: raw.s });
  } catch {
    return null;
  }
}

/** Undoes what forms and copying add: Windows line ends, and spaces or line breaks inside the signature. */
function tidy(p: Proof): Proof {
  return {
    address: p.address.trim(),
    message: p.message.replace(/\r\n/g, "\n"),
    signature: p.signature.replace(/\s+/g, ""),
  };
}

/** Says in one sentence what is wrong with a filled-in proof, or null when it can be checked. */
export function proofProblem(p: Proof): string | null {
  const { address, message, signature } = tidy(p);
  if (!address) return "Fill in the Bitcoin address.";
  if (address.length > 100) return "That Bitcoin address is too long. Paste only the address.";
  if (!message) return "Fill in the message, exactly as it was signed.";
  if (message.length > MAX_MESSAGE) return "The message is too long. Satscope checks up to 1,000 characters.";
  if (!signature) return "Fill in the signature.";
  if (signature.length > MAX_SIGNATURE || !/^[A-Za-z0-9+/=]+$/.test(signature)) {
    return "That doesn't look like a signature. It should be base64 text: letters, numbers, + and /, often ending in =.";
  }
  return null;
}

export function validateProof(p: Proof): Proof | null {
  return proofProblem(p) ? null : tidy(p);
}
