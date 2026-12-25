import { describe, expect, it } from "vitest";
import { Signer } from "bip322-js";
import {
  buildProofMessage,
  decodeProof,
  encodeProof,
  parseProofMessage,
  proofAge,
  proofProblem,
  validateProof,
} from "@/lib/proof";
import { verifyProof } from "@/lib/verify";

// Published BIP-322 test vector (P2WPKH).
const VECTOR = {
  address: "bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l",
  message: "Hello World",
  signature:
    "AkcwRAIgZRfIY3p7/DoVTty6YZbWS71bc5Vct9p9Fia83eRmw2QCICK/ENGfwLtptFluMGs2KsqoNSk89pO7F29zJLUx9a/sASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI=",
};
// The private key from the BIP-322 test vectors, and the Taproot address it controls.
const TEST_KEY = "L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k";
const TAPROOT = "bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3";

describe("proof messages", () => {
  it("builds and reads a Satscope message", () => {
    const at = new Date("2026-11-06T10:00:00.000Z");
    const msg = buildProofMessage(TAPROOT, "  OTC deal   with @sam  ", at);
    expect(msg).toBe(
      `Satscope ownership proof\nI control this Bitcoin address: ${TAPROOT}\nNote: OTC deal with @sam\nSigned: 2026-11-06T10:00:00.000Z`,
    );
    expect(parseProofMessage(msg)).toEqual({ address: TAPROOT, note: "OTC deal with @sam", signedAt: at });
    expect(parseProofMessage("Hello World")).toBeNull();
  });

  it("leaves the note out when empty and caps its length", () => {
    expect(buildProofMessage(TAPROOT, "", new Date(0))).not.toContain("Note:");
    expect(buildProofMessage(TAPROOT, "x".repeat(500), new Date(0))).toContain(`Note: ${"x".repeat(140)}\n`);
  });

  it("round-trips through a link token, including non-ASCII text", () => {
    const p = { address: TAPROOT, message: "Satscope ownership proof\nNote: سلام 👋", signature: VECTOR.signature };
    const token = encodeProof(p);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeProof(token)).toEqual(p);
  });

  it("opens every link it can make, even the longest", () => {
    for (const ch of ["\u0001", "س", "👋"]) {
      const message = ch.repeat(1000 / ch.length);
      const p = { address: TAPROOT, message, signature: "A".repeat(800) };
      expect(decodeProof(encodeProof(p))).toEqual(p);
    }
  });

  it("only calls the exact Satscope format a proof", () => {
    const msg = buildProofMessage(TAPROOT, "for Sam", new Date("2026-11-06T10:00:00.000Z"));
    const lines = msg.split("\n");
    expect(parseProofMessage(`${msg}\nI also agree to pay 1 BTC`)).toBeNull();
    expect(parseProofMessage([...lines.slice(0, 2), "Hidden line", ...lines.slice(2)].join("\n"))).toBeNull();
    expect(parseProofMessage(lines.slice(0, 3).join("\n"))).toBeNull();
    expect(parseProofMessage(msg.replace(/Signed: .*/, "Signed: yesterday"))).toBeNull();
    expect(parseProofMessage(lines.filter((l) => !l.startsWith("Note")).join("\n"))).toMatchObject({ note: undefined });
  });

  it("never cuts an emoji in half", () => {
    const msg = buildProofMessage(TAPROOT, `${"x".repeat(139)}👋`, new Date(0));
    expect(msg).toContain(`Note: ${"x".repeat(139)}\n`);
  });

  it("ignores spaces and line breaks in a pasted signature", () => {
    const wrapped = ` ${VECTOR.signature.replace(/.{40}/g, "$&\r\n")} `;
    expect(validateProof({ ...VECTOR, signature: wrapped })?.signature).toBe(VECTOR.signature);
  });

  it("names the field that is wrong", () => {
    expect(proofProblem(VECTOR)).toBeNull();
    expect(proofProblem({ ...VECTOR, address: " " })).toMatch(/address/);
    expect(proofProblem({ ...VECTOR, message: "" })).toMatch(/message/);
    expect(proofProblem({ ...VECTOR, message: "x".repeat(1001) })).toMatch(/1,000 characters/);
    expect(proofProblem({ ...VECTOR, signature: "" })).toMatch(/signature/);
    expect(proofProblem({ ...VECTOR, signature: "not base64!" })).toMatch(/signature/);
  });

  it("rejects broken or oversized tokens", () => {
    expect(decodeProof("")).toBeNull();
    expect(decodeProof("not base64!")).toBeNull();
    expect(decodeProof("eyJ2IjoyfQ")).toBeNull(); // {"v":2}
    expect(validateProof({ address: TAPROOT, message: "x".repeat(1001), signature: "AA==" })).toBeNull();
    expect(validateProof({ address: TAPROOT, message: "hi", signature: "<script>" })).toBeNull();
  });
});

describe("proofAge", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it.each([
    ["2026-12-24T09:00:00Z", "today"],
    ["2026-12-23T09:00:00Z", "1 day ago"],
    ["2025-12-24T09:00:00Z", "365 days ago"],
    ["2026-12-24T12:05:00Z", "today"], // a clock a few minutes fast
    ["2027-06-01T00:00:00Z", "a date in the future"],
  ])("%s is %s", (at, age) => expect(proofAge(new Date(at), now)).toBe(age));
});

describe("verifyProof", () => {
  it("accepts the BIP-322 test vector", () => {
    expect(verifyProof(VECTOR)).toEqual({ ok: true });
  });

  it("rejects a changed message", () => {
    expect(verifyProof({ ...VECTOR, message: "Hello World!" }).ok).toBe(false);
  });

  it("accepts a Taproot signature over a Satscope message", () => {
    const message = buildProofMessage(TAPROOT, "portfolio check", new Date("2026-11-06T10:00:00Z"));
    const signature = Signer.sign(TEST_KEY, TAPROOT, message).toString();
    expect(verifyProof({ address: TAPROOT, message, signature })).toEqual({ ok: true });
    expect(verifyProof({ address: VECTOR.address, message, signature }).ok).toBe(false);
  });

  it("explains invalid input instead of throwing", () => {
    expect(verifyProof({ ...VECTOR, signature: "AAAA" })).toEqual({ ok: false, reason: expect.any(String) });
    expect(verifyProof({ ...VECTOR, address: "nope" })).toEqual({
      ok: false,
      reason: "That isn't a valid Bitcoin mainnet address.",
    });
  });
});
