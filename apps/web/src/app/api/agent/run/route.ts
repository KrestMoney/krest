import { NextRequest, NextResponse } from "next/server";
import { Keypair } from "@stellar/stellar-sdk";
import {
  agentFetch,
  KrestContractError,
  parseSorobanContractError,
} from "@krest/agent-pay";
import { getDemoAgentSecretKey, getServerKrestContext } from "@/lib/server-krest";

export const dynamic = "force-dynamic";

type Scenario =
  | "allowed_x402"
  | "attack_overspend"
  | "attack_rogue_merchant"
  | "attack_oracle_fail";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      scenario?: Scenario;
      currency?: "USDC" | "XLM";
    };
    const scenario = body.scenario;
    const currency = body.currency === "XLM" ? "XLM" : "USDC";

    if (!scenario) {
      return NextResponse.json(
        { error: "Missing scenario field." },
        { status: 400 }
      );
    }

    const { config, client } = getServerKrestContext();
    const agentSecret = getDemoAgentSecretKey();
    const tokenId = currency === "USDC" ? config.usdcSacId : config.nativeXlmSacId;

    if (scenario === "allowed_x402") {
      const origin = new URL(req.url).origin;
      const targetUrl = `${origin}/api/paid/market-brief?currency=${currency}`;
      const result = await agentFetch(targetUrl, {
        client,
        agentSecret,
      });
      return NextResponse.json({
        scenario,
        currency,
        allowed: result.finalStatus === 200,
        blockedOnChain: false,
        result,
      });
    }

    try {
      if (scenario === "attack_overspend") {
        await client.executeAgentPayment({
          agentSecret,
          tokenId,
          merchant: config.demoMerchantAddress,
          amountStroops: 25_000_000n, // 2.50 > 1.00 max_per_tx
          oracleSymbol: currency,
          assetDecimals: 7,
          paymentRef: "atk_cap",
        });
      } else if (scenario === "attack_rogue_merchant") {
        const rogueMerchant = Keypair.random().publicKey();
        await client.executeAgentPayment({
          agentSecret,
          tokenId,
          merchant: rogueMerchant,
          amountStroops: 2_500_000n,
          oracleSymbol: currency,
          assetDecimals: 7,
          paymentRef: "atk_mrc",
        });
      } else if (scenario === "attack_oracle_fail") {
        // EURC only has 1 feed on Testnet -> fails 2-provider min_sources quorum on-chain!
        await client.executeAgentPayment({
          agentSecret,
          tokenId,
          merchant: config.demoMerchantAddress,
          amountStroops: 2_500_000n,
          oracleSymbol: "EURC",
          assetDecimals: 7,
          paymentRef: "atk_orc",
        });
      } else {
        return NextResponse.json(
          { error: `Unknown scenario "${scenario}".` },
          { status: 400 }
        );
      }

      return NextResponse.json(
        {
          scenario,
          currency,
          allowed: true,
          blockedOnChain: false,
          warning: "Transaction unexpectedly succeeded.",
        },
        { status: 200 }
      );
    } catch (contractErr) {
      const parsed =
        contractErr instanceof KrestContractError
          ? contractErr.parsed
          : parseSorobanContractError(contractErr, "vault");
      return NextResponse.json({
        scenario,
        currency,
        allowed: false,
        blockedOnChain: true,
        parsed,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
