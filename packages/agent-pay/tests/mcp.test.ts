import { describe, expect, it } from "vitest";
import { handleRpcMessage } from "../src/mcp.js";

describe("krest-mcp stdio JSON-RPC handler", () => {
  it("handles initialize handshake", async () => {
    const res = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect(res).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "krest-mcp", version: "0.2.0" },
      },
    });
  });

  it("exposes all four Krest MCP tools", async () => {
    const res = (await handleRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    })) as { result: { tools: Array<{ name: string }> } };

    const names = res.result.tools.map((t) => t.name);
    expect(names).toEqual([
      "krest_treasury_status",
      "krest_oracle_prices",
      "krest_x402_pay",
      "krest_recent_receipts",
    ]);
  });

  it("ignores notifications without replying", async () => {
    const res = await handleRpcMessage({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(res).toBeNull();
  });

  it("returns method not found error for unknown methods", async () => {
    const res = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 99,
      method: "unknown/method",
    });
    expect(res).toMatchObject({
      jsonrpc: "2.0",
      id: 99,
      error: { code: -32601 },
    });
  });
});
