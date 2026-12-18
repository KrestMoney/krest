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

export async function GET(req: NextRequest) {
  try {
    const { config, client } = getServerKrestContext();
    const currencyParam = (
      req.nextUrl.searchParams.get("currency") ?? "USDC"
    ).toUpperCase();
    const isUsdc = currencyParam !== "XLM";

    const assetSymbol = isUsdc ? "USDC" : "XLM";
    const tokenId = isUsdc ? config.usdcSacId : config.nativeXlmSacId;
    const priceStroops = isUsdc ? 2_500_000n : 2_000_000n; // 0.25 USDC or 0.20 XLM
    const paymentRef = `${isUsdc ? "usdc" : "xlm"}_${Date.now().toString(36).slice(-4)}`;

    const challenge: X402Challenge = {
      protocol: "x402/stellar-soroban",
      network: config.network,
      vaultContractId: config.agentVaultId,
      merchant: config.demoMerchantAddress,
      token: tokenId,
      assetSymbol,
      assetDecimals: 7,
      amountStroops: priceStroops.toString(),
      oracleAssetSymbol: assetSymbol,
      paymentRef,
      resource: `/api/paid/market-brief?currency=${assetSymbol}`,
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
          message: `Settle ${formatStroopsToToken(priceStroops)} ${assetSymbol} via Krest AgentVault (2-provider Reflector + RedStone oracle guard) and resubmit with X-Payment header.`,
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
      token: tokenId,
      minAmountStroops: priceStroops,
    });
    redeemed.add(proof.txHash);

    const [usdcGuarded, xlmGuarded, btcGuarded] = await Promise.all([
      client.getGuardedPrice("USDC"),
      client.getGuardedPrice("XLM"),
      client.getGuardedPrice("BTC"),
    ]);

    return NextResponse.json({
      unlocked: true,
      resource: challenge.resource,
      settledBy: {
        txHash: proof.txHash,
        explorerUrl: getStellarExpertTxUrl(config.network, proof.txHash),
        paymentId: verifiedReceipt.payment_id,
        assetSymbol,
        paidAmount: `${formatStroopsToToken(verifiedReceipt.amount)} ${assetSymbol}`,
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
        consensusQuorum: "2/2 Live Providers (Reflector + RedStone)",
        feeds: {
          USDC_USD: {
            price: format14DecPriceToUsd(usdcGuarded.price),
            sources: usdcGuarded.sources_used,
            spreadBps: usdcGuarded.spread_bps,
          },
          XLM_USD: {
            price: format14DecPriceToUsd(xlmGuarded.price),
            sources: xlmGuarded.sources_used,
            spreadBps: xlmGuarded.spread_bps,
          },
          BTC_USD: {
            price: format14DecPriceToUsd(btcGuarded.price),
            sources: btcGuarded.sources_used,
            spreadBps: btcGuarded.spread_bps,
          },
        },
        summary: `Live 2-provider Protocol 30 oracle intelligence settled autonomously in ${assetSymbol} via Krest AgentVault receipt #${verifiedReceipt.payment_id}.`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
