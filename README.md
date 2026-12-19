# Krest — A Budget for Your AI Agent, Not Your Keys

**Lock the principal. Spend the yield. Guard every agent payment on-chain.**

Krest is a self-service treasury for AI agents on Stellar. Connect a wallet, open **your own** on-chain treasury, lock your principal, fund a yield budget, and issue a scoped key to **your own** agent. The agent can pay any **x402 / MPP** API, but only from that budget, only at merchants you approve, only within your per-payment and rolling 24h limits, and only while **two independent price oracles (Reflector + RedStone) agree**. One click freezes it.

- **Live app (My Treasury):** [https://krest-k891.vercel.app](https://krest-k891.vercel.app/)
- **1-click demo (no wallet needed):** [https://krest-k891.vercel.app/demo](https://krest-k891.vercel.app/demo)
- **Published npm package (SDK + CLI + MCP):** [`krest-agent-pay`](https://www.npmjs.com/package/krest-agent-pay)
- **Live paid x402 API (returns HTTP `402`):** [`/api/paid/market-brief?currency=USDC`](https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC)

---

## What is real and verified

| Capability | Status |
| :--- | :--- |
| Multi-user treasuries: every wallet gets an isolated on-chain treasury, agents, and kill switch | Live on Testnet, covered by contract tests and a live E2E isolation check |
| **Live Stellar yield deployment (DeFindex + Blend v2):** XLM locked principal automatically deploys into DeFindex's Blend v2 Autocompound Strategy and accrues live APY harvestable into `spendable_yield` | Live on Testnet |
| Wallet connect with **Varial / Freighter** (plus a browser-only Local Testnet Wallet) | In the app |
| x402 and MPP HTTP `402` payments in `USDC` or `XLM` (`krest-agent-pay` SDK + `krest-pay` CLI + `krest-mcp` MCP server) | Live on Testnet |
| 2-provider on-chain oracle consensus (`min_sources = 2`, Reflector + RedStone via `RedStoneSep40Adapter`) | Live on Testnet |
| **Protocol 30 post-quantum guard**: ML-DSA-44 (FIPS 204) signatures verified natively by the Soroban host protect locked principal | Live on Testnet |

Not included (to be precise): MetaMask connect, ZK proofs, smart-account `__check_auth` delegation, CCTP / LayerZero / Axelar, new-dollar assets (USDT0 / USDe / MGUSD / YLDS). `AgentVault` is token-agnostic (any SAC), so those assets plug in without contract changes, but only `USDC` and `XLM` are wired and tested.

### Stellar 2026 tracks this connects

1. **Agents got wallets (x402 and MPP):** HTTP `402` challenge and on-chain proof verification, SDK, CLI, MCP server, payments explorer.
2. **Better data (Reflector + RedStone):** `OracleGuard` plus our `RedStoneSep40Adapter` give true two-provider consensus before any settlement.
3. **More to plug into (DeFindex + Blend v2):** Locked XLM principal automatically deploys into DeFindex's Blend v2 Autocompound Strategy (`CDVLOS…3HPM` → Blend v2 Pool `CCEBVD…4HGF`), earning live Stellar yield harvestable into `spendable_yield`.
4. **Protocol 30 "Bell":** native ML-DSA-44 verification guards principal withdrawals; `soroban-sdk 30.0.0` and Protocol 30 `#[contractevent]` receipts.
5. **Wider reach:** real wallet connection through Varial (formerly Freighter).

---

## Live Stellar Testnet verification

Click any ID to verify on **Stellar Expert (Testnet)**.

| Component | Contract ID / Tx |
| :--- | :--- |
| **`AgentVault` v3** (multi-user, DeFindex/Blend v2 auto-yield, ML-DSA guard) | [`CDINU4RFIJG3IEBXQFKHYYG5C53RKOFMG5HGO2PQFKMCEYRZJEMJ2U2U`](https://stellar.expert/explorer/testnet/contract/CDINU4RFIJG3IEBXQFKHYYG5C53RKOFMG5HGO2PQFKMCEYRZJEMJ2U2U) |
| **DeFindex XLM Blend v2 Autocompound Strategy** | [`CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM`](https://stellar.expert/explorer/testnet/contract/CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM) |
| **Blend v2 Lending Pool (TestnetV2)** | [`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) |
| **`OracleGuard`** (`min_sources = 2`) | [`CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6`](https://stellar.expert/explorer/testnet/contract/CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6) |
| **`RedStoneSep40Adapter`** | [`CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA`](https://stellar.expert/explorer/testnet/contract/CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA) |
| Reflector Crypto / FX / DEX feeds | [`CCYOZJ…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) · [`CCSSOH…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) · [`CAVLP5…6HLP`](https://stellar.expert/explorer/testnet/contract/CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP) |
| RedStone Multi-Feed | [`CBIHT4…5BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| Testnet USDC SAC / Native XLM SAC | [`CD7724…X73V`](https://stellar.expert/explorer/testnet/contract/CD7724ZI6PJFZQQBHZEXIHIQCE5ZVW6ODTIX3VLLHKIXHWLPLPQDX73V) · [`CDLZFC…GCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| Brand-new wallet deposits 20 XLM principal (auto-deployed into **DeFindex → Blend v2**) | [`7861f6bc…2dd02f`](https://stellar.expert/explorer/testnet/tx/7861f6bc9b566348df1a9bcd33a69417ab05eefd438907e12ed574206e2dd02f) |
| Live **DeFindex / Blend v2 yield harvest** (`+2,846` stroops moved from Blend v2 into `spendable_yield`) | [`1571ed99…4894db`](https://stellar.expert/explorer/testnet/tx/1571ed9924ab8015d427d820a8304a800ea1fa056317986a5d279004234894db) |
| Binds an ML-DSA-44 public key (Protocol 30 guard) | [`f1553e91…41038f`](https://stellar.expert/explorer/testnet/tx/f1553e91aecb059b36982ce0b020d50f2192744cf4dfe54d5e6692a56b41038f) |
| Principal unwound from **DeFindex → Blend v2** via **post-quantum ML-DSA-44 signature verified on-chain** | [`f7627be8…352271`](https://stellar.expert/explorer/testnet/tx/f7627be894ecb9e98c2b5fde836f2db3e3db7f41c24b93226f9f5d1fdd352271) |
| Guard disabled (also needs a PQ signature) | [`d3a27c4e…98ffcc`](https://stellar.expert/explorer/testnet/tx/d3a27c4e7ead7c55d883fa494508f4d54a3f572599e32d50c67daa344198ffcc) |
| Live USDC x402 checkout through vault v3, guarded by 2-provider consensus (receipt #2) | [`d2a64846…6fe6e4`](https://stellar.expert/explorer/testnet/tx/d2a64846357f6f0421e5100d672c68cbd39791f093a285a0d25f53621c6fe6e4) |

Re-run the post-quantum proof yourself with a throwaway wallet (needs only network access):

```bash
npm run live-check -w krest-agent-pay
```

It funds a new wallet with Friendbot, deposits into that wallet's own treasury, proves a classical-key withdrawal is refused, a forged ML-DSA signature is rejected by the host, and a valid one releases principal.

---

## How to run

### Prerequisites
- **Node.js 22+** and **npm**
- *(Only to rebuild contracts)* Rust with the `wasm32v1-none` target and `stellar-cli 30.0.1`

### 1. Clone and configure
All public Testnet contract IDs are pre-filled in `.env.example` (no secrets):

```bash
git clone https://github.com/KrestMoney/krest.git
cd krest
cp .env.example .env
```
*(Windows PowerShell: `Copy-Item .env.example .env`)*

### 2. Install and start (one command)
```bash
npm install
npm run dev
```
Open **http://localhost:3000**. This builds `krest-agent-pay` first, then starts the app.

- **`/` My Treasury:** connect Varial / Freighter (or use the Local Testnet Wallet), get free Testnet XLM, deposit, create an agent, copy the integration snippet.
- **`/demo` 1-Click Demo:** a pre-funded public treasury with an agent test bench (compliant checkout, plus live on-chain blocks for overspend `#10`, rogue merchant `#9`, and oracle quorum failure `#13`). Its write buttons need the demo keys below; everything else is read-only and works with none.

### 3. What needs secret keys
Nothing in the main app. Real users sign with **their own wallet**. Only the `/demo` write buttons, `npm run cli -- pay`, and `scripts/*.ps1` use server-side Testnet keys in your **gitignored** `.env`:

- `KREST_SPONSOR_SECRET_KEY`: owner of the public demo treasury
- `KREST_DEMO_AGENT_SECRET_KEY`: the demo agent

### 4. Give your own agent a budget
1. In the app, connect a wallet, deposit, and click **Generate** under *Create an agent* (the secret is created in your browser and shown once).
2. In your agent's `.env`: `KREST_AGENT_SECRET_KEY=S...`
3. Pay any x402 / MPP endpoint:

```bash
npm run cli -- pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC"
npm run cli -- status <your wallet G... address>
```

Or in code:

```ts
import { KrestVaultClient, loadKrestConfig, agentFetch } from "krest-agent-pay";

const client = new KrestVaultClient(loadKrestConfig(process.env));
const res = await agentFetch(url, {
  client,
  agentSecret: process.env.KREST_AGENT_SECRET_KEY!,
});
```

The merchant must be on your agent's allowlist. The demo paid API's merchant is pre-filled in the create-agent form.

### Connect via MCP (`krest-mcp`)
Any MCP-compatible AI agent (Claude Desktop, Cursor, Windsurf, Antigravity) can connect directly to Krest using `npx -y -p krest-agent-pay krest-mcp`. See [`AGENTS.md`](./AGENTS.md) for the ready-to-paste `mcp.json` config and tool reference (`krest_treasury_status`, `krest_oracle_prices`, `krest_x402_pay`, `krest_recent_receipts`).

### 5. Tests
```bash
npm test                                      # SDK / x402 tests (Vitest)
cargo test -p krest-integration-tests --offline   # 21 Soroban tests
npm run build                                 # production build
powershell -File scripts/e2e-verify.ps1       # live Testnet end-to-end
```

---

## Architecture

1. **`contracts/agent-vault` (v3, multi-user + DeFindex/Blend v2 auto-yield)**: per-owner treasuries keyed by `(owner, token)` with ERC-4626-style share accounting. Locked `XLM` principal automatically deploys into DeFindex's live Blend v2 Autocompound Strategy (`set_yield_strategy` / `harvest_strategy_yield`) and unwinds automatically on owner withdrawal. Agent keys belong to exactly one owner and cannot be hijacked. Per-agent caps, rolling 24h limit, merchant and token allowlists, oracle USD cap, per-owner pause, and per-agent freeze. Persistent entries extend their own TTL. Admin can only repoint the shared `OracleGuard` or bind a strategy before funds are deployed; it has no access to any user's treasury.
2. **ML-DSA-44 guard (Protocol 30)**: `enable_pq_guard` binds a 1312-byte public key. Principal then leaves only via `withdraw_principal_pq`, which needs the wallet signature **and** an ML-DSA signature over a canonical message (vault, owner, token, destination, amount, nonce), checked by the host's native verifier. Replays fail on the nonce; disabling also needs a PQ signature. Yield stays a hot balance.
3. **`contracts/oracle-guard`**: SEP-40 medianizer. Normalizes decimals, drops stale feeds, requires `min_sources`, aborts if spread exceeds `max_deviation_bps`.
4. **`contracts/redstone-sep40-adapter`**: wraps RedStone Multi-Feed into SEP-40 so it can sit beside Reflector.
5. **`packages/agent-pay` (`krest-agent-pay` on npm)**: isomorphic TypeScript SDK (`KrestVaultClient`, `TxSigner`, `agentFetch`), x402 / MPP helpers, Protocol 30 ML-DSA-44 helpers (`@noble/post-quantum`), `krest-pay` CLI, and zero-dependency stdio MCP server (`krest-mcp`).
6. **`apps/web`**: Next.js 15 app (`/` wallet app, `/demo` sandbox, paid x402 API, state and config routes).

Design rules: no hardcoded contract IDs or fallback data (all from env), solid flat colours only, responsive across mobile, tablet and desktop.

---

## Mainnet migration
1. `stellar contract build`, then deploy `oracle_guard`, `redstone_sep40_adapter`, and `agent_vault` to Mainnet and initialize with Mainnet Reflector and RedStone IDs.
2. Update `.env` (`NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, RPC and Horizon URLs, contract IDs, Circle USDC SAC).
