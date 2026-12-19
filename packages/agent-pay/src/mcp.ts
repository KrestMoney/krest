#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { loadKrestConfig } from "./config.js";
import { KrestVaultClient } from "./stellar.js";
import { agentFetch, format14DecPriceToUsd, formatStroopsToToken } from "./x402.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const SERVER_INFO = {
  name: "krest-mcp",
  version: "0.2.0",
};

const TOOLS: McpToolDefinition[] = [
  {
    name: "krest_treasury_status",
    description:
      "Inspect a Stellar owner's isolated Krest AgentVault treasury: locked principal, spendable yield (USDC & XLM), pause state, Protocol 30 ML-DSA quantum guard status, and registered agent spending limits.",
    inputSchema: {
      type: "object",
      properties: {
        ownerAddress: {
          type: "string",
          description:
            "Stellar G... public key of the treasury owner. Defaults to NEXT_PUBLIC_DEPLOYER_ADDRESS from environment.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "krest_oracle_prices",
    description:
      "Read live 2-provider on-chain consensus USD prices (Reflector + RedStone via OracleGuard) including source count and cross-provider spread in basis points.",
    inputSchema: {
      type: "object",
      properties: {
        symbols: {
          type: "array",
          items: { type: "string" },
          description:
            'Asset symbols to query (e.g. ["USDC", "XLM", "BTC"]). Defaults to ["USDC", "XLM", "BTC"].',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "krest_x402_pay",
    description:
      "Autonomously fetch a paid HTTP 402 (x402 / MPP) endpoint using KREST_AGENT_SECRET_KEY. Settles strictly from the owner's spendable yield under on-chain AgentVault caps and 2-provider OracleGuard verification, then returns the unlocked API payload and Stellar Expert tx link.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description:
            "Full URL of the HTTP 402 paid API endpoint (for example, https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "krest_recent_receipts",
    description:
      "List recent on-chain x402 / MPP PaymentReceipts recorded in Krest AgentVault storage, optionally filtered by treasury owner address.",
    inputSchema: {
      type: "object",
      properties: {
        ownerAddress: {
          type: "string",
          description: "Optional Stellar G... owner address to filter receipts.",
        },
        limit: {
          type: "number",
          description: "Maximum number of recent receipts to return (1-50, default 10).",
        },
      },
      additionalProperties: false,
    },
  },
];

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

function sendResponse(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function resolveAgentSecret(): string {
  const own = process.env.KREST_AGENT_SECRET_KEY?.trim();
  if (own) return own;
  const demo = process.env.KREST_DEMO_AGENT_SECRET_KEY?.trim();
  if (demo) return demo;
  throw new Error(
    "Missing KREST_AGENT_SECRET_KEY in MCP environment. Create a scoped agent key in Krest My Treasury (https://krest-k891.vercel.app/) and add it to your MCP server env."
  );
}

async function handleToolCall(
  name: string,
  args: Record<string, unknown> = {}
): Promise<unknown> {
  const config = loadKrestConfig(process.env);
  const client = new KrestVaultClient(config);

  if (name === "krest_treasury_status") {
    const owner =
      typeof args.ownerAddress === "string" && args.ownerAddress.trim()
        ? args.ownerAddress.trim()
        : config.deployerAddress;

    const [treasury, usdcBalances, xlmBalances, agentAddresses] = await Promise.all([
      client.getTreasury(owner),
      client.getVaultBalances(owner, config.usdcSacId),
      client.getVaultBalances(owner, config.nativeXlmSacId),
      client.listAgents(owner),
    ]);

    const agents = await Promise.all(
      agentAddresses.map((addr) => client.getAgentPolicy(addr))
    );

    return {
      network: config.network,
      agentVaultId: config.agentVaultId,
      owner,
      paused: treasury.paused,
      pqGuardEnabled: treasury.pq_guard_enabled,
      pqNonce: treasury.pq_nonce,
      balances: {
        USDC: {
          principalLocked: formatStroopsToToken(usdcBalances.principal_locked),
          spendableYield: formatStroopsToToken(usdcBalances.spendable_yield),
          accruedYield: formatStroopsToToken(usdcBalances.accrued_yield),
          deployedInStrategy: formatStroopsToToken(usdcBalances.deployed_in_strategy),
        },
        XLM: {
          principalLocked: formatStroopsToToken(xlmBalances.principal_locked),
          spendableYield: formatStroopsToToken(xlmBalances.spendable_yield),
          accruedYield: formatStroopsToToken(xlmBalances.accrued_yield),
          deployedInStrategy: formatStroopsToToken(xlmBalances.deployed_in_strategy),
        },
      },
      agents: agents.map((a) => ({
        address: a.agent,
        label: a.label,
        frozen: a.frozen,
        maxPerTx: formatStroopsToToken(a.max_per_tx),
        dailyLimit: formatStroopsToToken(a.daily_limit),
        spentInWindow: formatStroopsToToken(a.spent_in_window),
        maxUsdPerTx: formatStroopsToToken(a.max_usd_per_tx_7dec),
        txCount: a.tx_count,
        allowedMerchants: a.allowed_merchants,
      })),
    };
  }

  if (name === "krest_oracle_prices") {
    const symbols =
      Array.isArray(args.symbols) && args.symbols.length > 0
        ? args.symbols.map((s) => String(s).toUpperCase())
        : ["USDC", "XLM", "BTC"];

    const [oracleConfig, prices] = await Promise.all([
      client.getOracleConfig(),
      Promise.all(
        symbols.map(async (symbol) => {
          try {
            const p = await client.getGuardedPrice(symbol);
            return {
              symbol,
              usd: format14DecPriceToUsd(p.price),
              sourcesUsed: p.sources_used,
              spreadBps: p.spread_bps,
              timestamp: p.timestamp,
            };
          } catch (err) {
            return {
              symbol,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        })
      ),
    ]);

    return {
      network: config.network,
      oracleGuardId: config.oracleGuardId,
      redstoneSep40AdapterId: config.redstoneSep40AdapterId,
      minSources: oracleConfig.min_sources,
      maxDeviationBps: oracleConfig.max_deviation_bps,
      maxStalenessSecs: oracleConfig.max_staleness_secs,
      prices,
    };
  }

  if (name === "krest_x402_pay") {
    const url = typeof args.url === "string" ? args.url.trim() : "";
    if (!url) {
      throw new Error("Missing required parameter: url");
    }
    const agentSecret = resolveAgentSecret();
    return agentFetch(url, { client, agentSecret });
  }

  if (name === "krest_recent_receipts") {
    const ownerFilter =
      typeof args.ownerAddress === "string" && args.ownerAddress.trim()
        ? args.ownerAddress.trim()
        : null;
    const rawLimit = typeof args.limit === "number" ? args.limit : 10;
    const limit = Math.max(1, Math.min(50, Math.trunc(rawLimit)));

    const receipts = await client.listReceipts(ownerFilter ? 100 : limit);
    const filtered = receipts
      .filter((r) => !ownerFilter || r.owner === ownerFilter)
      .slice(0, limit)
      .map((r) => ({
        paymentId: r.payment_id,
        owner: r.owner,
        agent: r.agent,
        merchant: r.merchant,
        asset: r.token === config.usdcSacId ? "USDC" : "XLM",
        amount: formatStroopsToToken(r.amount),
        paymentRef: r.payment_ref,
        oracleUsdPrice: format14DecPriceToUsd(r.oracle_price_14dec),
        timestamp: r.timestamp,
      }));

    return {
      network: config.network,
      agentVaultId: config.agentVaultId,
      count: filtered.length,
      receipts: filtered,
    };
  }

  throw new Error(`Unknown tool "${name}".`);
}

export async function handleRpcMessage(
  msg: JsonRpcRequest
): Promise<Record<string, unknown> | null> {
  const { id, method, params } = msg;

  // Notifications have no id and expect no reply.
  if (id === undefined && method.startsWith("notifications/")) {
    return null;
  }

  try {
    if (method === "initialize") {
      const requestedVersion =
        typeof params?.protocolVersion === "string"
          ? params.protocolVersion
          : "2024-11-05";
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          protocolVersion: requestedVersion,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: id ?? null, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: { tools: TOOLS },
      };
    }

    if (method === "tools/call") {
      const toolName = typeof params?.name === "string" ? params.name : "";
      const toolArgs =
        params?.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false,
          },
        };
      } catch (toolErr) {
        const message =
          toolErr instanceof Error ? toolErr.message : String(toolErr);
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: {
            content: [{ type: "text", text: message }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

function startStdioServer(): void {
  loadDotEnvIfPresent();
  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });

  rl.on("line", (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(line) as JsonRpcRequest;
    } catch {
      sendResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }

    void handleRpcMessage(parsed).then((response) => {
      if (response) {
        sendResponse(response);
      }
    });
  });
}

// Run stdio server only when executed directly as a CLI/MCP binary.
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("mcp.js") || process.argv[1].endsWith("mcp.ts"));
if (isDirectRun) {
  startStdioServer();
}
