import { NextRequest, NextResponse } from "next/server";
import {
  KrestContractError,
  keypairSigner,
  parseSorobanContractError,
} from "@krest/agent-pay";
import { getOwnerSecretKey, getServerKrestContext } from "@/lib/server-krest";

export const dynamic = "force-dynamic";

type VaultActionBody =
  | { action: "freeze_agent"; agentAddress?: string }
  | { action: "unfreeze_agent"; agentAddress?: string }
  | { action: "pause_vault" }
  | { action: "unpause_vault" }
  | { action: "harvest_yield"; amountStroops?: string; currency?: "USDC" | "XLM" }
  | {
      action: "update_policy";
      agentAddress?: string;
      maxPerTxStroops: string;
      dailyLimitStroops: string;
      maxUsdPerTx7Dec: string;
    };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as VaultActionBody;
    const { config, client } = getServerKrestContext();
    // 1-click demo sandbox only: the public demo treasury is signed by the server-held demo owner key.
    // Real users sign their own treasury transactions with their wallet in the browser.
    const signer = keypairSigner(getOwnerSecretKey());

    if (body.action === "freeze_agent" || body.action === "unfreeze_agent") {
      const targetAgent = body.agentAddress?.trim() || config.demoAgentAddress;
      const res = await client.setAgentFrozen({
        signer,
        agentAddress: targetAgent,
        frozen: body.action === "freeze_agent",
      });
      return NextResponse.json({
        ok: true,
        action: body.action,
        txHash: res.txHash,
        explorerUrl: res.explorerUrl,
      });
    }

    if (body.action === "pause_vault" || body.action === "unpause_vault") {
      const res = await client.setVaultPaused({
        signer,
        paused: body.action === "pause_vault",
      });
      return NextResponse.json({
        ok: true,
        action: body.action,
        txHash: res.txHash,
        explorerUrl: res.explorerUrl,
      });
    }

    if (body.action === "harvest_yield") {
      const amount = BigInt(body.amountStroops ?? "10000000"); // default +1.0 token
      const tokenId =
        body.currency === "XLM" ? config.nativeXlmSacId : config.usdcSacId;
      const res = await client.harvestYield({
        signer,
        tokenId,
        amountStroops: amount,
      });
      return NextResponse.json({
        ok: true,
        action: body.action,
        txHash: res.txHash,
        explorerUrl: res.explorerUrl,
      });
    }

    if (body.action === "update_policy") {
      const targetAgent = body.agentAddress?.trim() || config.demoAgentAddress;
      const existing = await client.getAgentPolicy(targetAgent);
      const res = await client.registerAgent({
        signer,
        agentAddress: targetAgent,
        label: existing.label,
        maxPerTx: BigInt(body.maxPerTxStroops),
        dailyLimit: BigInt(body.dailyLimitStroops),
        allowedMerchants: existing.allowed_merchants,
        allowedTokens: existing.allowed_tokens,
        requireOracleGuard: existing.require_oracle_guard,
        maxUsdPerTx7Dec: BigInt(body.maxUsdPerTx7Dec),
      });
      return NextResponse.json({
        ok: true,
        action: body.action,
        txHash: res.txHash,
        explorerUrl: res.explorerUrl,
      });
    }

    return NextResponse.json({ error: "Unsupported vault action." }, { status: 400 });
  } catch (err) {
    const parsed =
      err instanceof KrestContractError
        ? err.parsed
        : parseSorobanContractError(err, "vault");
    return NextResponse.json({ error: parsed.message, parsed }, { status: 400 });
  }
}
