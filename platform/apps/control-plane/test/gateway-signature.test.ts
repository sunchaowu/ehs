import { describe, expect, it } from "vitest";
import { ENTRY_SIGNATURE_HEADER, ENTRY_TIMESTAMP_HEADER, entrySignatureHeaders, verifyEntryRequest } from "../src/gateway-signature.js";

const base = { method: "GET", path: "/p/demo/%E8%AF%B7%E5%81%87%E5%8D%95", user: "zhang-san", roles: "dept-lead" };

describe("entry request signature", () => {
  it("accepts a freshly signed request", () => {
    const headers = entrySignatureHeaders("secret", base);
    expect(
      verifyEntryRequest("secret", {
        ...base,
        timestamp: headers[ENTRY_TIMESTAMP_HEADER],
        signature: headers[ENTRY_SIGNATURE_HEADER],
      }),
    ).toBe(true);
  });

  it("rejects a tampered identity, path or secret", () => {
    const headers = entrySignatureHeaders("secret", base);
    const fields = { timestamp: headers[ENTRY_TIMESTAMP_HEADER], signature: headers[ENTRY_SIGNATURE_HEADER] };
    expect(verifyEntryRequest("secret", { ...base, ...fields, user: "admin" })).toBe(false);
    expect(verifyEntryRequest("secret", { ...base, ...fields, roles: "admin" })).toBe(false);
    expect(verifyEntryRequest("secret", { ...base, ...fields, path: "/p/demo/%E5%85%AC%E5%91%8A" })).toBe(false);
    expect(verifyEntryRequest("other-secret", { ...base, ...fields })).toBe(false);
  });

  it("rejects a signature outside the replay window", () => {
    const stale = entrySignatureHeaders("secret", { ...base, now: Date.now() - 120_000 });
    expect(
      verifyEntryRequest("secret", {
        ...base,
        timestamp: stale[ENTRY_TIMESTAMP_HEADER],
        signature: stale[ENTRY_SIGNATURE_HEADER],
      }),
    ).toBe(false);
  });

  it("rejects malformed timestamp and signature shapes", () => {
    const headers = entrySignatureHeaders("secret", base);
    const signature = headers[ENTRY_SIGNATURE_HEADER];
    expect(verifyEntryRequest("secret", { ...base, timestamp: "not-a-number", signature })).toBe(false);
    expect(verifyEntryRequest("secret", { ...base, timestamp: headers[ENTRY_TIMESTAMP_HEADER], signature: "zz" })).toBe(false);
    expect(verifyEntryRequest("secret", { ...base, timestamp: headers[ENTRY_TIMESTAMP_HEADER], signature: "0".repeat(64) })).toBe(false);
  });
});
