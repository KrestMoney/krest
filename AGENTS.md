# AGENTS.md — Krest Developer & MCP Agent Guide

Krest is a multi-user autonomous AI agent treasury with **live DeFindex / Blend v2 auto-yield**, an **x402 / MPP** payment firewall, a **2-provider SEP-40 oracle guard (`Reflector + RedStone`)**, and a **Protocol 30 ML-DSA-44 post-quantum principal vault** on Stellar.

- **Live App (My Treasury):** https://krest-k891.vercel.app/
- **1-Click Judge Demo:** https://krest-k891.vercel.app/demo
- **npm Package:** [`krest-agent-pay`](https://www.npmjs.com/package/krest-agent-pay) (SDK + `krest-pay` CLI + `krest-mcp` MCP server)

---

## Connect Any AI Agent Directly via MCP (`krest-mcp`)

Krest ships a zero-dependency stdio **Model Context Protocol (MCP)** server inside `krest-agent-pay` so **Claude Desktop**, **Cursor**, **Windsurf**, **Antigravity**, and custom MCP clients can query treasuries, read live 2-provider oracle consensus, and execute policy-capped **x402 / MPP** checkouts directly.

### Option A: Published npm Package (`mcp.json`)

```json
{
  "mcpServers": {
    "krest": {
      "command": "npx",
      "args": ["-y", "-p", "krest-agent-pay", "krest-mcp"],
      "env": {
        "NEXT_PUBLIC_STELLAR_NETWORK": "testnet",
        "NEXT_PUBLIC_STELLAR_RPC_URL": "https://soroban-testnet.stellar.org",
        "NEXT_PUBLIC_STELLAR_HORIZON_URL": "https://horizon-testnet.stellar.org",
        "NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID": "CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6",
        "NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID": "CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA",
        "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID": "CDINU4RFIJG3IEBXQFKHYYG5C53RKOFMG5HGO2PQFKMCEYRZJEMJ2U2U",
        "NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE": "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
        "NEXT_PUBLIC_REFLECTOR_FX_ORACLE": "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
        "NEXT_PUBLIC_REFLECTOR_DEX_ORACLE": "CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP",
        "NEXT_PUBLIC_REDSTONE_ORACLE": "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
        "NEXT_PUBLIC_NATIVE_XLM_SAC_ID": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        "NEXT_PUBLIC_USDC_SAC_ID": "CD7724ZI6PJFZQQBHZEXIHIQCE5ZVW6ODTIX3VLLHKIXHWLPLPQDX73V",
        "NEXT_PUBLIC_USDC_ISSUER_ADDRESS": "GDYGMQ42OMLNV6U7DI34EX5IYKZVYDEV5DPPLF3INYDVRVDTU4E6FBTU",
        "NEXT_PUBLIC_DEPLOYER_ADDRESS": "GAFN6RDC7VVP6IA4SKFNUJCA73A36KNV5FCAVB3VBEL6KFSW7V27QDYQ",
        "NEXT_PUBLIC_DEMO_AGENT_ADDRESS": "GAUVQ5GM7IXPIGDUIU4H6YIDQTIQ3K7AOO23TJWGACOLIHW4SQ3GXYCP",
        "NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS": "GC3HPPCDS72MZS3AFCUKQ4TS3OGLGV7BPLSRFOP4VYV63WGTPDFAK23O",
        "KREST_AGENT_SECRET_KEY": "<paste-your-scoped-agent-secret-key-from-krest-app>"
      }
    }
  }
}
```

### Option B: Local Clone (`mcp.json`)

```json
{
  "mcpServers": {
    "krest": {
      "command": "npm",
      "args": ["--prefix", "/path/to/krest", "run", "--silent", "mcp"]
    }
  }
}
```
*(Automatically loads `.env` from the repository root.)*

### MCP Tools Exposed by `krest-mcp`

| Tool | Inputs | What It Does |
| :--- | :--- | :--- |
| `krest_treasury_status` | `{ ownerAddress?: string }` | Reads isolated `USDC` & `XLM` locked principal, live DeFindex/Blend v2 `deployedInStrategy` & `accruedYield`, spendable yield, pause state, Protocol 30 ML-DSA guard status, and all registered agent policies for an owner. |
| `krest_oracle_prices` | `{ symbols?: string[] }` | Queries live 2-provider `OracleGuard` consensus (`Reflector + RedStone`) returning USD price, `sourcesUsed`, and `spreadBps`. |
| `krest_x402_pay` | `{ url: string }` | Calls any HTTP `402` (`x402` / `MPP`) API with `agentFetch`, settles on-chain strictly from spendable yield under `AgentVault` limits + 2-provider oracle verification, and returns the unlocked response + Stellar Expert tx link. |
| `krest_recent_receipts` | `{ ownerAddress?: string, limit?: number }` | Lists recent on-chain `PaymentReceipt`s stored in `AgentVault`. |

### Security Model for Autonomous Agents
- **Principal isolation:** `KREST_AGENT_SECRET_KEY` can **never** withdraw or spend `principal_locked` — even if prompt-injected.
- **Hard on-chain guardrails:** Every `krest_x402_pay` call is checked on-chain against `max_per_tx`, rolling 24h `daily_limit`, `allowed_merchants`, `allowed_tokens`, oracle USD cap, `OracleGuard` 2-provider consensus, and owner freeze/pause switches.
- **No custody by Krest:** Owners connect their own wallet at https://krest-k891.vercel.app/, fund their own isolated treasury, generate scoped agent keys client-side, and optionally enable the **Protocol 30 ML-DSA-44** post-quantum principal guard.

---

## Project Structure

- `contracts/agent-vault/` — Multi-user `AgentVault` v3 (`soroban-sdk 30.0.0`): per-owner isolated treasuries (`principal_locked` auto-deployed into live **DeFindex + Blend v2** yield strategies vs `spendable_yield`), per-agent policy firewall, Protocol 30 `#[contractevent]` receipts, and native **ML-DSA-44 (`verify_sig_ml_dsa_44`)** post-quantum principal guard.
- `contracts/oracle-guard/` — Reusable SEP-40 multi-oracle medianizer & deviation guard (`min_sources = 2` live on Testnet).
- `contracts/redstone-sep40-adapter/` — SEP-40 adapter wrapping RedStone Multi-Feed (`read_price_data_for_feed`) for true 2-provider on-chain consensus with Reflector.
- `contracts/integration-tests/` — Rust test suite (`21` tests covering multi-user isolation, live DeFindex/Blend v2 auto-yield deployment & harvesting, agent hijack prevention, ML-DSA-44 verification, `OracleGuard`, and `RedStoneSep40Adapter`).
- `packages/agent-pay/` — `krest-agent-pay` npm package: TypeScript SDK (`KrestVaultClient`, `TxSigner`, `agentFetch`, ML-DSA helpers), `krest-pay` CLI, `krest-mcp` stdio MCP server, and Vitest suite.
- `apps/web/` — Next.js 15 Titanium Orange app: `/` (`My Treasury` wallet app with Varial / Freighter + Local Testnet Wallet), `/demo` (1-click judge sandbox), and live `/api/state`, `/api/config`, `/api/paid/market-brief?currency=USDC|XLM` (HTTP `402`), `/api/agent/run`, and `/api/vault/action` routes.
- `design/` — Locked Titanium Orange Kinetic Fold brand assets (`tokens.json`, `tokens.css`, logos, icons).
- `scripts/` — PowerShell Testnet deployment (`deploy-testnet.ps1`, `upgrade-testnet-v2.ps1`, `deploy-vault-v2.ps1`, `deploy-vault-v3.ps1`) and live E2E verification (`e2e-verify.ps1`).

## How to Run (One Command)

```bash
cp .env.example .env
npm install
npm run dev
```

## Developer Commands

- `npm run dev` — Build `krest-agent-pay` and start the web app + paid x402 API on `http://localhost:3000`.
- `npm test` — Run `krest-agent-pay` Vitest suite (x402/MPP + MCP server tests).
- `npm run build` — Compile `krest-agent-pay` and `apps/web` production build.
- `npm run cli -- status [ownerAddress]` / `npm run cli -- pay <url>` — Run the `krest-pay` x402 CLI.
- `npm run mcp` — Start the `krest-mcp` stdio MCP server locally.
- `npm run live-check -w krest-agent-pay` — Run the live Testnet multi-user + DeFindex/Blend v2 auto-yield + Protocol 30 ML-DSA-44 proof with a fresh throwaway wallet.
- `cargo test -p krest-integration-tests --offline` — Run all 21 Soroban contract tests.

## Engineering Constraints

- Never hardcode contract IDs, oracle addresses, or fallback mock data. Load strictly from environment variables via `loadKrestConfig()`.
- Never use CSS or SVG gradients; follow `design/tokens.css` solid flat Titanium Orange tokens.
- Never commit `.env`, `.env.local`, or secret keys.
