import { NextRequest, NextResponse } from "next/server";
import {
  buildWwwAuthenticateHeader,
  decodeProof,
  encodeChallenge,
  format14DecPriceToUsd,
  formatStroopsToToken,
  getStellarExpertTxUrl,
  type X402Challenge,
} from "@krest/agent-pay";
import { getRedeemedTxSet, getServerKrestContext } from "@/lib/server-krest";

export const dynamic = "force-dynamic";

const PRICE_STROOPS = 2_000_000n; // 0.2000000 XLM

export async function GET(req: NextRequest) {
  try {
    const { config, client } = getServerKrestContext();
    const paymentRef = `x402_${Date.now().toString(36).slice(-5)}`;

    const challenge: X402Challenge = {
      protocol: "x402/stellar-soroban",
      network: config.network,
      vaultContractId: config.agentVaultId,
      merchant: config.demoMerchantAddress,
      token: config.nativeXlmSacId,
      assetSymbol: "XLM",
      assetDecimals: 7,
      amountStroops: PRICE_STROOPS.toString(),
      oracleAssetSymbol: "XLM",
      paymentRef,
      resource: "/api/paid/market-brief",
      expiresAtUnix: Math.floor(Date.now() / 1000) + 300,
    };

    const rawProofHeader =
      req.headers.get("x-payment") ??
      req.headers.get("authorization")?.replace(/^MPP\s+/i, "");

    if (!rawProofHeader) {
      const encodedChallenge = encodeChallenge(challenge);
      return NextResponse.json(
        {
          error: "Payment Required",
          protocol: challenge.protocol,
          message:
            "Settle 0.2000000 XLM via Krest AgentVault and resubmit with X-Payment header.",
          challenge,
        },
        {
          status: 402,
          headers: {
            "Cache-Control": "no-store",
            "X-Payment-Required": encodedChallenge,
            "WWW-Authenticate": buildWwwAuthenticateHeader(challenge),
          },
        }
      );
    }

    const proof = decodeProof(rawProofHeader);
    const redeemed = getRedeemedTxSet();
    if (redeemed.has(proof.txHash)) {
      return NextResponse.json(
        { error: `Payment proof ${proof.txHash} has already been redeemed.` },
        { status: 409 }
      );
    }

    const verifiedReceipt = await client.verifyAgentPaymentTx(proof.txHash, {
      merchant: config.demoMerchantAddress,
      token: config.nativeXlmSacId,
      minAmountStroops: PRICE_STROOPS,
    });
    redeemed.add(proof.txHash);

    const [xlmGuarded, eurcGuarded, btcGuarded, rsXlm] = await Promise.all([
      client.getGuardedPrice("XLM"),
      client.getGuardedPrice("EURC"),
      client.getGuardedPrice("BTC"),
      client.getRedstonePrice("XLM"),
    ]);

    return NextResponse.json({
      unlocked: true,
      resource: "/api/paid/market-brief",
      settledBy: {
        txHash: proof.txHash,
        explorerUrl: getStellarExpertTxUrl(config.network, proof.txHash),
        paymentId: verifiedReceipt.payment_id,
        paidAmountXlm: formatStroopsToToken(verifiedReceipt.amount),
        oraclePriceUsdAtSettlement: format14DecPriceToUsd(
          verifiedReceipt.oracle_price_14dec
        ),
        agent: verifiedReceipt.agent,
        merchant: verifiedReceipt.merchant,
      },
      intelligenceBrief: {
        generatedAt: new Date().toISOString(),
        network: config.network,
        oracleGuardId: config.oracleGuardId,
        feeds: {
          XLM_USD: format14DecPriceToUsd(xlmGuarded.price),
          EURC_USD: format14DecPriceToUsd(eurcGuarded.price),
          BTC_USD: format14DecPriceToUsd(btcGuarded.price),
          REDSTONE_XLM_USD: rsXlm
            ? format14DecPriceToUsd(
                (BigInt(rsXlm.price) * 1_000_000n).toString()
              )
            : null,
        },
        summary: `Live Protocol 30 oracle snapshot settled autonomously via Krest AgentVault payment #${verifiedReceipt.payment_id}.`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
