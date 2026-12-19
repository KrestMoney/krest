# Krest

**Give your AI agent a budget, not your keys.**

Krest is a smart vault for AI agents on Stellar: your main money stays locked, your AI agent can only spend the yield under strict rules, and every payment is double-checked by two live price oracles on-chain before a cent leaves.

- **Live App (My Treasury):** [https://krest-k891.vercel.app](https://krest-k891.vercel.app/)
- **1-Click Judge Demo (no wallet needed):** [https://krest-k891.vercel.app/demo](https://krest-k891.vercel.app/demo)
- **npm Package (SDK, CLI & MCP Server):** [`krest-agent-pay`](https://www.npmjs.com/package/krest-agent-pay)
- **Live Paid x402 API (returns HTTP `402`):** [`/api/paid/market-brief?currency=USDC`](https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC)
- **For AI Agents & MCP Setup:** [`AGENTS.md`](./AGENTS.md)

---

## Why Krest Exists

AI agents can now pay for APIs, data, and compute on their own over **x402** and **MPP**. The catch is simple: handing an AI agent your wallet's private key is dangerous. One bad prompt, runaway loop, or spoofed price feed can empty your entire account in seconds.

Krest gives any user a safe, self-service way to fund their own AI agents without ever risking their main balance:

1. **Your main money stays locked — and earns live yield.** Connect your Stellar wallet, open your own isolated on-chain treasury, and deposit `XLM` or `USDC` as locked principal. Locked `XLM` principal is automatically deployed into **DeFindex's Blend v2 lending strategy**, earning real on-chain yield that you can harvest straight into your agent's spendable budget. No agent key can ever touch your principal.
2. **Hard spending limits enforced on-chain.** Generate a scoped key for your AI agent right in your browser (the secret never touches a server) and set its rules: max per payment, rolling 24-hour cap, USD cap, allowed tokens, and approved merchants. One click freezes or revokes the agent at any time.
3. **Double-checked by two independent price oracles.** Every agent payment checks **Reflector** and **RedStone** on-chain via `OracleGuard` (`min_sources = 2`). Because RedStone Multi-Feed doesn't speak SEP-40 natively, Krest includes `RedStoneSep40Adapter` so both providers are medianized on-chain. If a feed is missing, stale, or disagrees beyond the allowed spread, the payment is blocked automatically.
4. **Optional post-quantum lock on your principal (Protocol 30).** Turn on Krest's **ML-DSA-44** guard to bind a post-quantum key to your treasury. Once enabled, locked principal can only be withdrawn (and the guard can only be turned off) with both your wallet signature and an ML-DSA-44 signature verified natively by Stellar Protocol 30.
5. **Plug straight into any AI agent.** Connect Claude Desktop, Cursor, Windsurf, or Antigravity directly with `krest-mcp` (MCP server), or drop `krest-agent-pay` into any Node.js agent or terminal.

---

## Stellar 2026 Tracks Connected

1. **Agents got wallets (`x402` & `MPP`):** Live HTTP `402` endpoint with on-chain proof verification, `krest-agent-pay` SDK, `krest-pay` CLI, `krest-mcp` MCP server, and a live payments explorer.
2. **Better data (`Reflector` + `RedStone`):** On-chain 2-provider median consensus (`OracleGuard` + `RedStoneSep40Adapter`).
3. **More to plug into (`DeFindex` + `Blend v2`):** Locked `XLM` principal automatically deploys into DeFindex's live Blend v2 strategy (`CDVLOS…3HPM` → Blend v2 Pool `CCEBVD…4HGF`), accrues live interest, harvests into `spendable_yield`, and unwinds automatically on withdrawal.
4. **Protocol 30 ("Bell"):** Native on-chain **ML-DSA-44** post-quantum signature verification protecting locked principal, built with `soroban-sdk 30.0.0` and Protocol 30 `#[contractevent]` receipts.
5. **Wider reach:** Real wallet connection with **Varial** (formerly Freighter), plus a browser-only Local Testnet Wallet with 1-click Friendbot funding.

*(Honest scope: Krest currently runs on Stellar Testnet with `XLM` and `USDC`. `AgentVault` supports any Stellar Asset Contract and any DeFindex strategy via `set_yield_strategy`, though MetaMask, ZK proofs, smart-account `__check_auth` delegation, cross-chain bridges, and 2026 new-dollar assets like USDT0/USDe/MGUSD/YLDS are not wired in yet.)*

---

## Live Stellar Testnet Verification

Click any contract ID or transaction hash below to inspect it directly on **Stellar Expert (Testnet)**.

| What to Verify | Live Testnet Link |
| :--- | :--- |
| **`AgentVault` v3** (multi-user, DeFindex/Blend v2 auto-yield, ML-DSA guard) | [`CDINU4RFIJG3IEBXQFKHYYG5C53RKOFMG5HGO2PQFKMCEYRZJEMJ2U2U`](https://stellar.expert/explorer/testnet/contract/CDINU4RFIJG3IEBXQFKHYYG5C53RKOFMG5HGO2PQFKMCEYRZJEMJ2U2U) |
| **DeFindex XLM Blend v2 Strategy** | [`CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM`](https://stellar.expert/explorer/testnet/contract/CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM) |
| **Blend v2 Lending Pool (`TestnetV2`)** | [`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) |
| **`OracleGuard`** (2-provider SEP-40 medianizer, `min_sources = 2`) | [`CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6`](https://stellar.expert/explorer/testnet/contract/CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6) |
| **`RedStoneSep40Adapter`** (bridges RedStone Multi-Feed to SEP-40) | [`CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA`](https://stellar.expert/explorer/testnet/contract/CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA) |
| **Reflector Crypto / FX / DEX Feeds** | [`CCYOZJ…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) · [`CCSSOH…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) · [`CAVLP5…6HLP`](https://stellar.expert/explorer/testnet/contract/CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP) |
| **RedStone Multi-Feed Oracle** | [`CBIHT4…5BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Testnet USDC SAC / Native XLM SAC** | [`CD7724…X73V`](https://stellar.expert/explorer/testnet/contract/CD7724ZI6PJFZQQBHZEXIHIQCE5ZVW6ODTIX3VLLHKIXHWLPLPQDX73V) · [`CDLZFC…GCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Fresh wallet deposits 20 XLM principal (auto-deployed to DeFindex → Blend v2)** | [`7861f6bc…2dd02f`](https://stellar.expert/explorer/testnet/tx/7861f6bc9b566348df1a9bcd33a69417ab05eefd438907e12ed574206e2dd02f) |
| **Live DeFindex / Blend v2 yield harvest (`+2,846` stroops moved into `spendable_yield`)** | [`1571ed99…4894db`](https://stellar.expert/explorer/testnet/tx/1571ed9924ab8015d427d820a8304a800ea1fa056317986a5d279004234894db) |
| **ML-DSA-44 post-quantum key bound on-chain** | [`f1553e91…41038f`](https://stellar.expert/explorer/testnet/tx/f1553e91aecb059b36982ce0b020d50f2192744cf4dfe54d5e6692a56b41038f) |
| **Principal unwound from DeFindex → Blend v2 with native ML-DSA-44 verification** | [`f7627be8…352271`](https://stellar.expert/explorer/testnet/tx/f7627be894ecb9e98c2b5fde836f2db3e3db7f41c24b93226f9f5d1fdd352271) |
| **Post-quantum guard disabled (also ML-DSA signed)** | [`d3a27c4e…98ffcc`](https://stellar.expert/explorer/testnet/tx/d3a27c4e7ead7c55d883fa494508f4d54a3f572599e32d50c67daa344198ffcc) |
| **Live USDC x402 checkout guarded by 2-provider consensus (receipt #2)** | [`d2a64846…6fe6e4`](https://stellar.expert/explorer/testnet/tx/d2a64846357f6f0421e5100d672c68cbd39791f093a285a0d25f53621c6fe6e4) |

Want to verify the live DeFindex auto-yield and Protocol 30 ML-DSA-44 flow yourself with a brand-new throwaway wallet (no secret keys required)?

```bash
npm run live-check -w krest-agent-pay
```

---

## How to Run

### Prerequisites
- **Node.js 22+** and **npm**
- *(Only needed if rebuilding Soroban contracts)* Rust (`wasm32v1-none` target) and `stellar-cli 30.0.1`

### 1. Clone and Copy Environment Config
All public Testnet contract IDs are pre-filled in `.env.example` (zero secrets included):

```bash
git clone https://github.com/KrestMoney/krest.git
cd krest
cp .env.example .env
```
*(Windows PowerShell: `Copy-Item .env.example .env`)*

### 2. Install and Start (One Command)
```bash
npm install
npm run dev
```
Open **http://localhost:3000**. This automatically builds `krest-agent-pay` first and starts the app.

- **`/` (My Treasury):** Connect **Varial / Freighter** or launch the **Local Testnet Wallet**, get free Testnet XLM, deposit locked principal into DeFindex / Blend v2, create an AI agent key, and copy your MCP / SDK / CLI snippet.
- **`/demo` (1-Click Demo):** Pre-funded sandbox where you can test a compliant `USDC`/`XLM` HTTP `402` checkout plus live on-chain blocks for Overspend (`#10`), Rogue Merchant (`#9`), and Oracle Quorum Failure (`#13`).

### 3. Secret Keys (Optional)
You do **not** need any secret keys to use the main app — real users sign directly with their own wallet, and read-only views + HTTP `402` challenges work out of the box. The two blank variables in `.env.example` are only needed locally if you want to trigger write buttons on `/demo` or run the CLI against the demo treasury:
- `KREST_SPONSOR_SECRET_KEY` — owner key for the public demo treasury
- `KREST_DEMO_AGENT_SECRET_KEY` — demo agent key

---

## Connect Your Own AI Agent

### Option 1: Directly via MCP (`krest-mcp`)
Any MCP client (**Claude Desktop**, **Cursor**, **Windsurf**, **Antigravity**) can connect straight to Krest via `npx -y -p krest-agent-pay krest-mcp`. See [`AGENTS.md`](./AGENTS.md) for the ready-to-paste `mcp.json` configuration and full list of exposed tools (`krest_treasury_status`, `krest_oracle_prices`, `krest_x402_pay`, `krest_recent_receipts`).

### Option 2: TypeScript SDK (`krest-agent-pay`)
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

### Option 3: Command Line (`krest-pay`)
```bash
npx -y -p krest-agent-pay krest-pay status <your-wallet-address>
KREST_AGENT_SECRET_KEY="S..." npx -y -p krest-agent-pay krest-pay pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC"
```

---

## Running Tests

```bash
npm test                                        # 8 Vitest SDK & MCP tests
cargo test -p krest-integration-tests --offline # 21 Soroban contract tests
npm run build                                   # Full production build
powershell -File scripts/e2e-verify.ps1         # Live Stellar Testnet E2E suite
```

---

## Architecture

```text
User Wallet (Varial / Freighter or Local Testnet Wallet)
   │
   ├── Deposit Locked Principal ──▶ AgentVault v3 ──▶ DeFindex Blend v2 Strategy ──▶ Blend v2 Pool (earns live APY)
   │                                    │  ▲
   │   Withdraw Principal ◀─────────────┘  │ harvest_strategy_yield()
   │   (optional Protocol 30 ML-DSA-44)    │ moves real yield into spendable_yield
   │                                       ▼
   └── Issue Scoped Agent Key ──▶ AI Agent (krest-agent-pay SDK / CLI / krest-mcp)
                                           │
                                           ├── 1. Hits paid API ──▶ HTTP 402 (x402 / MPP invoice)
                                           ├── 2. Calls AgentVault.execute_agent_payment()
                                           │        ├── Checks per-tx, 24h cap, merchant & token allowlist
                                           │        └── Queries OracleGuard (min_sources = 2)
                                           │              ├── Reflector SEP-40 Feeds
                                           │              └── RedStoneSep40Adapter ──▶ RedStone Multi-Feed
                                           └── 3. Sends tx proof ──▶ HTTP 200 unlocked API + on-chain receipt
```

1. **`contracts/agent-vault` (v3 — Multi-User + Auto-Yield + Post-Quantum Guard)**
   - Isolates every wallet's treasury on-chain by `(owner, token)` using ERC-4626-style share accounting.
   - Locked `XLM` principal automatically deploys into DeFindex's live Blend v2 Autocompound Strategy (`set_yield_strategy`), accrues live interest, harvests directly into `spendable_yield` (`harvest_strategy_yield`), and unwinds automatically when the owner withdraws principal.
   - Enforces per-agent limits (`max_per_tx`, rolling 24h `daily_limit`, `allowed_merchants`, `allowed_tokens`, oracle USD cap), instant freeze/revoke, and per-owner pause. Agent keys belong to one owner and cannot be hijacked.
   - Optional **Protocol 30 ML-DSA-44** guard (`enable_pq_guard` / `withdraw_principal_pq` / `disable_pq_guard`) verified natively by the Soroban host (`verify_sig_ml_dsa_44`) with an anti-replay nonce.
   - Persistent entries extend their own TTL, and every payment emits a Protocol 30 `#[contractevent]` (`KrestPaidEvent`) plus an on-chain `PaymentReceipt`.
2. **`contracts/oracle-guard`**
   - Reusable SEP-40 price medianizer and circuit breaker (`min_sources = 2` live on Testnet). Normalizes mixed decimals (`7`, `8`, `14`) to 14 decimals, drops stale feeds, computes the median, and reverts if cross-provider spread exceeds `max_deviation_bps`.
3. **`contracts/redstone-sep40-adapter`**
   - Lightweight adapter translating RedStone Multi-Feed (`read_price_data_for_feed`) into standard SEP-40 (`lastprice` / `decimals`) so `OracleGuard` can combine Reflector and RedStone natively on-chain.
4. **`packages/agent-pay` (`krest-agent-pay` on npm)**
   - Isomorphic TypeScript SDK (`KrestVaultClient`, `TxSigner`, `agentFetch`, ML-DSA-44 helpers via `@noble/post-quantum`), `krest-pay` CLI, and zero-dependency stdio MCP server (`krest-mcp`).
5. **`apps/web`**
   - Next.js 15 Titanium Orange interface (`/` My Treasury wallet app, `/demo` 1-click judge sandbox, and live paid HTTP `402` endpoint `/api/paid/market-brief`).

---

## Mainnet Migration

1. Build contracts with `stellar contract build` and deploy `oracle_guard`, `redstone_sep40_adapter`, and `agent_vault` to Mainnet.
2. Initialize `OracleGuard` with Mainnet Reflector & RedStone contracts and bind Mainnet DeFindex strategies via `set_yield_strategy`.
3. Switch `.env` to `NEXT_PUBLIC_STELLAR_NETWORK=mainnet` with Mainnet RPC/Horizon URLs, contract IDs, and Circle Mainnet USDC SAC.
