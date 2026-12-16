import { describe, expect, it } from "vitest";
import { loadKrestConfig } from "../src/config.js";
import { parseSorobanContractError } from "../src/errors.js";
import {
  buildWwwAuthenticateHeader,
  decodeChallenge,
  decodeProof,
  encodeChallenge,
  encodeProof,
  format14DecPriceToUsd,
  format7DecUsd,
  formatStroopsToToken,
} from "../src/x402.js";

describe("@krest/agent-pay", () => {
  it("encodes and decodes x402 payment challenges and proofs", () => {
    const challenge = {
      protocol: "x402/stellar-soroban" as const,
      network: "testnet" as const,
      vaultContractId: "CBFQGC3WRGBF2QSOROH3R4I2Y27DQME4R5TQADMZFYWWPSMHNE4674XF",
      merchant: "GC3HPPCDS72MZS3AFCUKQ4TS3OGLGV7BPLSRFOP4VYV63WGTPDFAK23O",
      token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      assetSymbol: "XLM",
      assetDecimals: 7,
      amountStroops: "2000000",
      oracleAssetSymbol: "XLM",
      paymentRef: "x402_test",
      resource: "/api/paid/market-brief",
      expiresAtUnix: 1800000000,
    };

    const encoded = encodeChallenge(challenge);
    expect(decodeChallenge(encoded)).toEqual(challenge);
    expect(buildWwwAuthenticateHeader(challenge)).toContain('amount="2000000"');

    const proof = {
      txHash: "abc123",
      paymentId: 42,
      agent: "GAUVQ5GM7IXPIGDUIU4H6YIDQTIQ3K7AOO23TJWGACOLIHW4SQ3GXYCP",
      vaultContractId: challenge.vaultContractId,
      network: "testnet" as const,
      protocol: "x402/stellar-soroban" as const,
    };
    expect(decodeProof(encodeProof(proof))).toEqual(proof);
  });

  it("maps Soroban AgentVault and OracleGuard error codes cleanly", () => {
    const overspend = parseSorobanContractError("HostError: Error(Contract, #10)", "vault");
    expect(overspend.code).toBe(10);
    expect(overspend.errorName).toBe("ExceedsPerTxLimit");

    const frozen = parseSorobanContractError("Error(Contract, #5)", "vault");
    expect(frozen.errorName).toBe("AgentFrozen");

    const deviation = parseSorobanContractError("Error(Contract, #7)", "oracle");
    expect(deviation.errorName).toBe("PriceDeviationExceeded");
  });

  it("requires explicit environment variables without hardcode fallbacks", () => {
    expect(() => loadKrestConfig({})).toThrow(/NEXT_PUBLIC_STELLAR_NETWORK/);
  });

  it("formats fixed-point stroops, 14-dec oracle prices, and 7-dec USD values", () => {
    expect(formatStroopsToToken("2000000")).toBe("0.2000000");
    expect(format14DecPriceToUsd("12280337698730")).toBe("0.1228");
    expect(format7DecUsd("50000000")).toBe("5.00");
  });
});
