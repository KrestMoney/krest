#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadKrestConfig } from "./config.js";
import { KrestVaultClient } from "./stellar.js";
import { agentFetch, format14DecPriceToUsd, formatStroopsToToken } from "./x402.js";

function loadDotEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const content = fs.readFileSync(candidate, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
    break;
  }
}

function resolveAgentSecret(): string {
  // Any user's own agent key (generated in the Krest app) takes priority over the demo agent key.
  const own = process.env.KREST_AGENT_SECRET_KEY?.trim();
  if (own) return own;
  const fromEnv = process.env.KREST_DEMO_AGENT_SECRET_KEY?.trim();
  if (fromEnv) return fromEnv;

  const tomlPath = path.join(
    os.homedir(),
    ".config",
    "stellar",
    "identity",
    "krest-agent-demo.toml"
  );
  if (fs.existsSync(tomlPath)) {
    const content = fs.readFileSync(tomlPath, "utf8");
    const match = content.match(/secret_key\s*=\s*["']([^"']+)["']/);
    if (match?.[1]) return match[1].trim();
  }

  throw new Error(
    "No agent secret key found. Set KREST_DEMO_AGENT_SECRET_KEY in your environment or create the krest-agent-demo Stellar CLI identity."
  );
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const [, , command, arg] = process.argv;

  if (!command || command === "--help" || command === "-h") {
    console.log("Krest x402 / MPP CLI");
    console.log("Usage:");
    console.log("  krest-pay status [ownerAddress]");
    console.log("  krest-pay pay <url>");
    process.exit(0);
  }

  const config = loadKrestConfig(process.env);
  const client = new KrestVaultClient(config);

  if (command === "status") {
    // `krest-pay status [ownerAddress]` — any owner's treasury can be inspected; defaults to the demo owner.
    const owner = arg?.trim() || config.deployerAddress;
    const [
      treasury,
      usdcBalances,
      xlmBalances,
      usdcPrice,
      xlmPrice,
      policy,
      receiptCount,
    ] = await Promise.all([
      client.getTreasury(owner),
      client.getVaultBalances(owner, config.usdcSacId),
      client.getVaultBalances(owner, config.nativeXlmSacId),
      client.getGuardedPrice("USDC"),
      client.getGuardedPrice("XLM"),
      client.getAgentPolicy(config.demoAgentAddress),
      client.getReceiptCount(),
    ]);

    console.log(
      JSON.stringify(
        {
          network: config.network,
          oracleGuardId: config.oracleGuardId,
          redstoneSep40AdapterId: config.redstoneSep40AdapterId,
          agentVaultId: config.agentVaultId,
          paused: treasury.paused,
          owner,
          pqGuardEnabled: treasury.pq_guard_enabled,
          vaultBalances: {
            USDC: {
              tokenId: config.usdcSacId,
              principalLocked: formatStroopsToToken(usdcBalances.principal_locked),
              spendableYield: formatStroopsToToken(usdcBalances.spendable_yield),
            },
            XLM: {
              tokenId: config.nativeXlmSacId,
              principalLocked: formatStroopsToToken(xlmBalances.principal_locked),
              spendableYield: formatStroopsToToken(xlmBalances.spendable_yield),
            },
          },
          oracleConsensus: {
            USDC: {
              usd: format14DecPriceToUsd(usdcPrice.price),
              sourcesUsed: usdcPrice.sources_used,
              spreadBps: usdcPrice.spread_bps,
            },
            XLM: {
              usd: format14DecPriceToUsd(xlmPrice.price),
              sourcesUsed: xlmPrice.sources_used,
              spreadBps: xlmPrice.spread_bps,
            },
          },
          demoAgent: {
            address: policy.agent,
            frozen: policy.frozen,
            maxPerTx: formatStroopsToToken(policy.max_per_tx),
            dailyLimit: formatStroopsToToken(policy.daily_limit),
            spentInWindow: formatStroopsToToken(policy.spent_in_window),
            allowedTokens: policy.allowed_tokens.length,
          },
          receiptCount,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "pay") {
    if (!arg) {
      throw new Error("Missing target URL. Usage: krest-pay pay <url>");
    }
    const agentSecret = resolveAgentSecret();
    const result = await agentFetch(arg, { client, agentSecret });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(`Unknown command "${command}". Expected "status" or "pay".`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
