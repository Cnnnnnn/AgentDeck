import { describe, expect, it } from "vitest";

import { maskSecret } from "./mask-secret.js";

describe("maskSecret", () => {
  it("masks api keys while preserving a small tail", () => {
    expect(maskSecret("OPENAI_API_KEY", "sk-1234567890abcd")).toBe(
      "sk-****abcd",
    );
  });

  it("returns generic stars for short secrets", () => {
    expect(maskSecret("TOKEN", "abcd")).toBe("****");
  });

  it("returns original text for non secret keys", () => {
    expect(maskSecret("MODE", "development")).toBe("development");
  });

  it("matches access key style keys", () => {
    expect(maskSecret("ACCESS_KEY", "abcdefghi")).toBe("abc****fghi");
  });

  it("fully masks 5-char secrets to avoid overlap", () => {
    expect(maskSecret("TOKEN", "abcde")).toBe("****");
  });

  it("fully masks 6-char secrets to avoid overlap", () => {
    expect(maskSecret("TOKEN", "abcdef")).toBe("****");
  });

  it("fully masks 7-char secrets to avoid overlap", () => {
    expect(maskSecret("TOKEN", "abcdefg")).toBe("****");
  });

  it("fully masks 8-char secrets to avoid near-full reveal", () => {
    expect(maskSecret("TOKEN", "abcdefgh")).toBe("****");
  });

  it("masks authorization header values", () => {
    expect(maskSecret("Authorization", "692a550048474f3db738422524d73cb6")).toBe(
      "692****3cb6",
    );
  });
});
