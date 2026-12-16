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
    console.log("  krest-pay status");
    console.log("  krest-pay pay <url>");
    process.exit(0);
  }

  const config = loadKrestConfig(process.env);
  const client = new KrestVaultClient(config);

  if (command === "status") {
    const [vaultConfig, balances, xlmPrice, policy, receiptCount] = await Promise.all([
      client.getVaultConfig(),
      client.getVaultBalances(),
      client.getGuardedPrice("XLM"),
      client.getAgentPolicy(config.demoAgentAddress),
      client.getReceiptCount(),
    ]);

    console.log(
      JSON.stringify(
        {
          network: config.network,
          oracleGuardId: config.oracleGuardId,
          agentVaultId: config.agentVaultId,
          paused: vaultConfig.paused,
          principalLockedXlm: formatStroopsToToken(balances.principal_locked),
          spendableYieldXlm: formatStroopsToToken(balances.spendable_yield),
          xlmUsdGuarded: format14DecPriceToUsd(xlmPrice.price),
          demoAgent: {
            address: policy.agent,
            frozen: policy.frozen,
            maxPerTxXlm: formatStroopsToToken(policy.max_per_tx),
            dailyLimitXlm: formatStroopsToToken(policy.daily_limit),
            spentInWindowXlm: formatStroopsToToken(policy.spent_in_window),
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
