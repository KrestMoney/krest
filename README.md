# Krest — Autonomous Agent Treasury & x402 Firewall on Stellar

**Spend the yield. Lock the principal. Guard every settlement on-chain.**

Krest lets humans fund a yield-bearing Soroban smart account once and issue scoped session keys to AI agents with hard on-chain spending rules (`max_per_tx`, rolling 24h `daily_limit`, merchant/token allowlists, and an instant 1-click kill switch). Every cross-asset **x402 / MPP** checkout is verified against live **SEP-40 price feeds** (`OracleGuard`) before funds move.

---

## Live Stellar Testnet Deployment (Protocol 30 · "Bell")

| Component | Live Testnet Address / ID |
| :--- | :--- |
| **`OracleGuard` (SEP-40 Multi-Oracle Medianizer)** | `CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6` |
| **`AgentVault` (Policy-Enforced Yield Treasury)** | `CBFQGC3WRGBF2QSOROH3R4I2Y27DQME4R5TQADMZFYWWPSMHNE4674XF` |
| **Reflector Crypto SEP-40 Feed** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| **Reflector FX SEP-40 Feed** | `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` |
| **Reflector Classic DEX SEP-40 Feed** | `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` |
| **RedStone Multi-Feed Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **Initial Verified Live Settlement Tx** | `94efbf6a78980e71133030414db89bf5d6bebd570889d53d089241d4df28fa56` |
| **E2E x402 CLI Settlement Tx (Receipt #2)** | `251a822210fa01e600461c82a4825d12c3d51476021e1bcc28896f86ce017414` |

---

## Architecture

1. **`contracts/oracle-guard`** (`soroban-sdk 30.0.0`)
   - Reusable SEP-40 price aggregator and circuit breaker.
   - Normalizes heterogeneous feed decimals (`7`, `8`, `14`) to 14-decimal canonical precision, discards stale/reverting feeds, computes the exact median, and aborts if cross-feed spread exceeds `max_deviation_bps`.
2. **`contracts/agent-vault`** (`soroban-sdk 30.0.0`)
   - Separates `principal_locked` (owner-only) from `spendable_yield` (agent-spendable).
   - Enforces per-transaction caps, rolling 86,400-second daily budgets, merchant & token allowlists, `OracleGuard` USD caps, instant agent freeze (`set_agent_frozen`), and global pause (`set_paused`).
   - Emits Protocol 30 `#[contractevent]` (`KrestPaidEvent`) and persists sequential `PaymentReceipt`s on-chain.
3. **`packages/agent-pay` (`@krest/agent-pay`)**
   - Drop-in TypeScript SDK (`agentFetch`, `KrestVaultClient`, `verifyAgentPaymentTx`) and CLI (`krest-pay`) for HTTP `402 Payment Required` (`x402` / `MPP`) agent checkouts on Stellar.
4. **`apps/web`**
   - **Vault & Policy Console** (Passkey WebAuthn owner gate, Principal vs Yield isolation, 1-click kill switch, policy cap editor)
   - **Live Paid x402 Endpoint** (`GET /api/paid/market-brief` returning HTTP `402` → verifying Stellar Testnet settlement → unlocking HTTP `200` live market intelligence)
   - **Interactive Agent Test Bench** (allowed x402 call + live adversarial simulations blocked on-chain with `#9`, `#10`, `#13`)
   - **Multi-Oracle Consensus Monitor** (Reflector SEP-40 vs RedStone live spread & freshness)
   - **Public Stellar x402 Payments Explorer** (live indexed `PaymentReceipt` feed)

---

## How to Run

### Prerequisites
- Node.js `22.12+` & npm
- *(Optional, for rebuilding/redeploying Soroban contracts)* Rust (`wasm32v1-none` target) & `stellar-cli 30.0.1`

### 1. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your Testnet values (no secrets committed to Git):

```bash
cp .env.example .env
```

Required variables:
- `NEXT_PUBLIC_STELLAR_NETWORK` (`testnet` or `mainnet`)
- `NEXT_PUBLIC_STELLAR_RPC_URL` (`https://soroban-testnet.stellar.org`)
- `NEXT_PUBLIC_STELLAR_HORIZON_URL` (`https://horizon-testnet.stellar.org`)
- `NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID`
- `NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID`
- `NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE`
- `NEXT_PUBLIC_REFLECTOR_FX_ORACLE`
- `NEXT_PUBLIC_REFLECTOR_DEX_ORACLE`
- `NEXT_PUBLIC_REDSTONE_ORACLE`
- `NEXT_PUBLIC_NATIVE_XLM_SAC_ID`
- `NEXT_PUBLIC_DEPLOYER_ADDRESS`
- `NEXT_PUBLIC_DEMO_AGENT_ADDRESS`
- `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS`
- `KREST_SPONSOR_SECRET_KEY` (owner/sponsor Testnet secret key)
- `KREST_DEMO_AGENT_SECRET_KEY` (delegated Testnet demo agent secret key for CLI / Agent Bench)

### 2. Install Dependencies
```bash
npm install
```

### 3. Start the App (Single Command)
```bash
npm run dev
```
Open `http://localhost:3000`.

### 4. Run Tests & CLI
```bash
# TypeScript SDK tests
npm test

# Soroban contract unit & integration tests
cargo test -p krest-integration-tests --offline

# Pay an x402 endpoint from the CLI using the delegated agent key
npm run cli -- status
npm run cli -- pay http://localhost:3000/api/paid/market-brief
```

---

## Mainnet Migration
1. Build Protocol 30 `.wasm` binaries via `stellar contract build`.
2. Deploy `oracle_guard.wasm` and `agent_vault.wasm` to Stellar Mainnet and initialize `OracleGuard` with Mainnet SEP-40 Reflector & RedStone contract IDs.
3. Update `.env` (`NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, Mainnet RPC/Horizon URLs, Mainnet Contract IDs, and Mainnet SAC token IDs).
