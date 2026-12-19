import { NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import {
  format14DecPriceToUsd,
  formatStroopsToToken,
  getStellarExpertContractUrl,
  getStellarLabContractUrl,
} from "krest-agent-pay";
import { getServerKrestContext } from "@/lib/server-krest";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { config, client } = getServerKrestContext();
    const ownerParam = req.nextUrl.searchParams.get("owner")?.trim() || null;
    if (ownerParam && !StrKey.isValidEd25519PublicKey(ownerParam)) {
      return NextResponse.json(
        { error: "Invalid owner address. Expected a Stellar G... public key." },
        { status: 400 }
      );
    }
    const owner = ownerParam ?? config.deployerAddress;

    const [
      oracleConfig,
      oracleFeeds,
      vaultConfig,
      treasury,
      xlmBalances,
      usdcBalances,
      xlmStrategyId,
      usdcStrategyId,
      agentAddresses,
      receiptCount,
      receipts,
      usdcGuarded,
      xlmGuarded,
      btcGuarded,
      rsUsdc,
      rsXlm,
      rsBtc,
    ] = await Promise.all([
      client.getOracleConfig(),
      client.getOracleFeeds(),
      client.getVaultConfig(),
      client.getTreasury(owner),
      client.getVaultBalances(owner, config.nativeXlmSacId),
      client.getVaultBalances(owner, config.usdcSacId),
      client.getYieldStrategy(config.nativeXlmSacId).catch(() => null),
      client.getYieldStrategy(config.usdcSacId).catch(() => null),
      client.listAgents(owner),
      client.getReceiptCount(),
      client.listReceipts(ownerParam ? 200 : 30),
      client.getGuardedPrice("USDC").catch(() => null),
      client.getGuardedPrice("XLM").catch(() => null),
      client.getGuardedPrice("BTC").catch(() => null),
      client.getRedstonePrice("USDC"),
      client.getRedstonePrice("XLM"),
      client.getRedstonePrice("BTC"),
    ]);

    const agents = await Promise.all(
      agentAddresses.map((addr) => client.getAgentPolicy(addr))
    );

    const enrichedReceipts = receipts
      .filter((r) => !ownerParam || r.owner === ownerParam)
      .slice(0, 30)
      .map((r) => ({
      ...r,
      assetSymbol: r.token === config.usdcSacId ? "USDC" : "XLM",
    }));

    const xlmVolumeStroops = enrichedReceipts
      .filter((r) => r.assetSymbol === "XLM")
      .reduce((sum, r) => sum + BigInt(r.amount), 0n);
    const usdcVolumeStroops = enrichedReceipts
      .filter((r) => r.assetSymbol === "USDC")
      .reduce((sum, r) => sum + BigInt(r.amount), 0n);

    return NextResponse.json({
      network: config.network,
      rpcUrl: config.rpcUrl,
      horizonUrl: config.horizonUrl,
      contracts: {
        oracleGuardId: config.oracleGuardId,
        redstoneSep40AdapterId: config.redstoneSep40AdapterId,
        agentVaultId: config.agentVaultId,
        nativeXlmSacId: config.nativeXlmSacId,
        usdcSacId: config.usdcSacId,
        usdcIssuerAddress: config.usdcIssuerAddress,
        oracleGuardExplorerUrl: getStellarExpertContractUrl(
          config.network,
          config.oracleGuardId
        ),
        redstoneAdapterExplorerUrl: getStellarExpertContractUrl(
          config.network,
          config.redstoneSep40AdapterId
        ),
        agentVaultExplorerUrl: getStellarExpertContractUrl(
          config.network,
          config.agentVaultId
        ),
        oracleGuardLabUrl: getStellarLabContractUrl(
          config.network,
          config.oracleGuardId
        ),
        agentVaultLabUrl: getStellarLabContractUrl(
          config.network,
          config.agentVaultId
        ),
      },
      accounts: {
        deployerAddress: config.deployerAddress,
        demoAgentAddress: config.demoAgentAddress,
        demoMerchantAddress: config.demoMerchantAddress,
      },
      oracle: {
        config: oracleConfig,
        feeds: oracleFeeds,
        redstoneContractId: config.redstoneOracle,
        redstoneAdapterId: config.redstoneSep40AdapterId,
        assets: [
          {
            symbol: "USDC",
            guarded: usdcGuarded
              ? {
                  ...usdcGuarded,
                  formattedUsd: format14DecPriceToUsd(usdcGuarded.price),
                }
              : null,
            redstone: rsUsdc
              ? {
                  ...rsUsdc,
                  formattedUsd: format14DecPriceToUsd(
                    (BigInt(rsUsdc.price) * 1_000_000n).toString()
                  ),
                }
              : null,
          },
          {
            symbol: "XLM",
            guarded: xlmGuarded
              ? {
                  ...xlmGuarded,
                  formattedUsd: format14DecPriceToUsd(xlmGuarded.price),
                }
              : null,
            redstone: rsXlm
              ? {
                  ...rsXlm,
                  formattedUsd: format14DecPriceToUsd(
                    (BigInt(rsXlm.price) * 1_000_000n).toString()
                  ),
                }
              : null,
          },
          {
            symbol: "BTC",
            guarded: btcGuarded
              ? {
                  ...btcGuarded,
                  formattedUsd: format14DecPriceToUsd(btcGuarded.price),
                }
              : null,
            redstone: rsBtc
              ? {
                  ...rsBtc,
                  formattedUsd: format14DecPriceToUsd(
                    (BigInt(rsBtc.price) * 1_000_000n).toString()
                  ),
                }
              : null,
          },
        ],
      },
      owner,
      vault: {
        config: {
          admin: vaultConfig.admin,
          oracle_guard: vaultConfig.oracle_guard,
          paused: treasury.paused,
          pqGuardEnabled: treasury.pq_guard_enabled,
          pqNonce: treasury.pq_nonce,
        },
        balancesByCurrency: {
          USDC: {
            tokenId: config.usdcSacId,
            strategyId: usdcStrategyId,
            strategyExplorerUrl: usdcStrategyId
              ? getStellarExpertContractUrl(config.network, usdcStrategyId)
              : null,
            ...usdcBalances,
            principalFormatted: formatStroopsToToken(usdcBalances.principal_locked),
            yieldFormatted: formatStroopsToToken(usdcBalances.spendable_yield),
            accruedFormatted: formatStroopsToToken(usdcBalances.accrued_yield),
            deployedFormatted: formatStroopsToToken(usdcBalances.deployed_in_strategy),
            totalFormatted: formatStroopsToToken(usdcBalances.total_balance),
          },
          XLM: {
            tokenId: config.nativeXlmSacId,
            strategyId: xlmStrategyId,
            strategyExplorerUrl: xlmStrategyId
              ? getStellarExpertContractUrl(config.network, xlmStrategyId)
              : null,
            ...xlmBalances,
            principalFormatted: formatStroopsToToken(xlmBalances.principal_locked),
            yieldFormatted: formatStroopsToToken(xlmBalances.spendable_yield),
            accruedFormatted: formatStroopsToToken(xlmBalances.accrued_yield),
            deployedFormatted: formatStroopsToToken(xlmBalances.deployed_in_strategy),
            totalFormatted: formatStroopsToToken(xlmBalances.total_balance),
          },
        },
        agents,
      },
      explorer: {
        receiptCount,
        usdcVolumeStroops: usdcVolumeStroops.toString(),
        xlmVolumeStroops: xlmVolumeStroops.toString(),
        receipts: enrichedReceipts,
      },
      fetchedAtUnix: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
