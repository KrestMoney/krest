import { NextResponse } from "next/server";
import {
  format14DecPriceToUsd,
  formatStroopsToToken,
  getStellarExpertContractUrl,
  getStellarLabContractUrl,
} from "@krest/agent-pay";
import { getServerKrestContext } from "@/lib/server-krest";

export const dynamic = "force-dynamic";

function computeCrossSpreadBps(
  reflectorPrice14Dec: string | null,
  redstonePrice8Dec: string | null
): number | null {
  if (!reflectorPrice14Dec || !redstonePrice8Dec) return null;
  const r14 = BigInt(reflectorPrice14Dec);
  const rs14 = BigInt(redstonePrice8Dec) * 1_000_000n;
  if (r14 <= 0n || rs14 <= 0n) return null;
  const diff = r14 > rs14 ? r14 - rs14 : rs14 - r14;
  const avg = (r14 + rs14) / 2n;
  return Number((diff * 10_000n) / avg);
}

export async function GET() {
  try {
    const { config, client } = getServerKrestContext();

    const [
      oracleConfig,
      oracleFeeds,
      vaultConfig,
      balances,
      agentAddresses,
      receiptCount,
      receipts,
      xlmGuarded,
      eurcGuarded,
      btcGuarded,
      rsXlm,
      rsUsdc,
      rsBtc,
    ] = await Promise.all([
      client.getOracleConfig(),
      client.getOracleFeeds(),
      client.getVaultConfig(),
      client.getVaultBalances(config.nativeXlmSacId),
      client.listAgents(),
      client.getReceiptCount(),
      client.listReceipts(30),
      client.getGuardedPrice("XLM").catch(() => null),
      client.getGuardedPrice("EURC").catch(() => null),
      client.getGuardedPrice("BTC").catch(() => null),
      client.getRedstonePrice("XLM"),
      client.getRedstonePrice("USDC"),
      client.getRedstonePrice("BTC"),
    ]);

    const agents = await Promise.all(
      agentAddresses.map((addr) => client.getAgentPolicy(addr))
    );

    const totalVolumeStroops = receipts.reduce(
      (sum, r) => sum + BigInt(r.amount),
      0n
    );

    return NextResponse.json({
      network: config.network,
      rpcUrl: config.rpcUrl,
      horizonUrl: config.horizonUrl,
      contracts: {
        oracleGuardId: config.oracleGuardId,
        agentVaultId: config.agentVaultId,
        nativeXlmSacId: config.nativeXlmSacId,
        oracleGuardExplorerUrl: getStellarExpertContractUrl(
          config.network,
          config.oracleGuardId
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
        assets: [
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
            crossProviderSpreadBps: computeCrossSpreadBps(
              xlmGuarded?.price ?? null,
              rsXlm?.price ?? null
            ),
          },
          {
            symbol: "EURC",
            guarded: eurcGuarded
              ? {
                  ...eurcGuarded,
                  formattedUsd: format14DecPriceToUsd(eurcGuarded.price),
                }
              : null,
            redstone: null,
            crossProviderSpreadBps: null,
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
            crossProviderSpreadBps: computeCrossSpreadBps(
              btcGuarded?.price ?? null,
              rsBtc?.price ?? null
            ),
          },
        ],
        redstoneUsdc: rsUsdc
          ? {
              ...rsUsdc,
              formattedUsd: format14DecPriceToUsd(
                (BigInt(rsUsdc.price) * 1_000_000n).toString()
              ),
            }
          : null,
      },
      vault: {
        config: vaultConfig,
        balances: {
          ...balances,
          principalFormatted: formatStroopsToToken(balances.principal_locked),
          yieldFormatted: formatStroopsToToken(balances.spendable_yield),
          totalFormatted: formatStroopsToToken(balances.total_balance),
        },
        agents,
      },
      explorer: {
        receiptCount,
        totalVolumeStroops: totalVolumeStroops.toString(),
        totalVolumeFormatted: formatStroopsToToken(totalVolumeStroops),
        receipts,
      },
      fetchedAtUnix: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
