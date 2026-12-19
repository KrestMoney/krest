# `krest-agent-pay`

**Give your AI agent a budget, not your keys.**

`krest-agent-pay` is the official TypeScript SDK, **x402 / MPP** CLI (`krest-pay`), **Protocol 30 ML-DSA-44** helper library, and **MCP server** (`krest-mcp`) for **Krest** — a smart vault for AI agents on Stellar where your main money stays locked (earning live yield via DeFindex / Blend v2), your agent only spends the yield under strict on-chain limits, and every payment is double-checked by two live price oracles (Reflector + RedStone).

- **Web App (My Treasury):** https://krest-k891.vercel.app/
- **1-Click Demo:** https://krest-k891.vercel.app/demo
- **Repository:** https://github.com/KrestMoney/krest

## Install

```bash
npm install krest-agent-pay
```

## Connect Directly via MCP (`krest-mcp`)

Add Krest to **Claude Desktop**, **Cursor**, **Windsurf**, or **Antigravity** `mcp.json`:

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
        "KREST_AGENT_SECRET_KEY": "<your-scoped-agent-secret-from-krest-app>"
      }
    }
  }
}
```

### MCP Tools Included
- `krest_treasury_status` — Inspect locked principal, live DeFindex/Blend v2 deployed & accrued yield, spendable yield, ML-DSA guard status, and agent limits.
- `krest_oracle_prices` — Read live 2-provider Reflector + RedStone guarded consensus prices & spreads.
- `krest_x402_pay` — Autonomously pay any HTTP `402` (`x402` / `MPP`) API from spendable yield under on-chain limits and return the unlocked data.
- `krest_recent_receipts` — List recent on-chain `PaymentReceipt`s recorded in `AgentVault`.

## TypeScript SDK

```ts
import { KrestVaultClient, loadKrestConfig, agentFetch } from "krest-agent-pay";

const client = new KrestVaultClient(loadKrestConfig(process.env));
const res = await agentFetch(
  "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC",
  {
    client,
    agentSecret: process.env.KREST_AGENT_SECRET_KEY!,
  }
);
```

## CLI

```bash
npx -y -p krest-agent-pay krest-pay status <your-wallet-address>
npx -y -p krest-agent-pay krest-pay pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC"
```
