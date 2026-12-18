# Krest — Autonomous Agent Treasury & x402 Firewall on Stellar

**Spend the yield. Lock the principal. Guard every settlement on-chain.**

- **Live Demo (Stellar Testnet):** [https://krest-k891.vercel.app](https://krest-k891.vercel.app/)
- **Live Paid x402 API (HTTP `402`):** [`https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC`](https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC)

Krest lets humans fund a yield-bearing Soroban smart account once and issue scoped session keys to AI agents with hard on-chain spending rules (`max_per_tx`, rolling 24h `daily_limit`, merchant/token allowlists, and an instant 1-click kill switch). Every **USDC** or **XLM** **x402 / MPP** checkout is verified against **live 2-provider on-chain SEP-40 consensus (`Reflector + RedStone`)** inside `OracleGuard` before funds move.

---

## Live Stellar Testnet Verification (Protocol 30 · "Bell")

Click any contract ID or transaction hash below to verify directly on **Stellar Expert (Testnet)**:

| Component | Live Testnet Contract ID / Tx Hash |
| :--- | :--- |
| **`OracleGuard`** (2-Provider SEP-40 Medianizer, `min_sources = 2`) | [`CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6`](https://stellar.expert/explorer/testnet/contract/CBOIJ4HV2UB7GJ2CCPEONLDRN4JXSDTWETGW6M3VDXXZADRAHOSSCRW6) |
| **`RedStoneSep40Adapter`** (Bridges RedStone Multi-Feed to SEP-40) | [`CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA`](https://stellar.expert/explorer/testnet/contract/CAH6IPWWNR3X5VO6ZAFRUS4WCYW2CA4UOQW7D73D6PFVAZUUY5KHGKSA) |
| **`AgentVault`** (Multi-Dollar Policy-Enforced Yield Treasury) | [`CBFQGC3WRGBF2QSOROH3R4I2Y27DQME4R5TQADMZFYWWPSMHNE4674XF`](https://stellar.expert/explorer/testnet/contract/CBFQGC3WRGBF2QSOROH3R4I2Y27DQME4R5TQADMZFYWWPSMHNE4674XF) |
| **Reflector Crypto SEP-40 Feed** | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **Reflector FX SEP-40 Feed** | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) |
| **Reflector Classic DEX SEP-40 Feed** | [`CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP`](https://stellar.expert/explorer/testnet/contract/CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP) |
| **RedStone Multi-Feed Oracle** | [`CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Testnet USDC SAC (Multi-Dollar Rail)** | [`CD7724ZI6PJFZQQBHZEXIHIQCE5ZVW6ODTIX3VLLHKIXHWLPLPQDX73V`](https://stellar.expert/explorer/testnet/contract/CD7724ZI6PJFZQQBHZEXIHIQCE5ZVW6ODTIX3VLLHKIXHWLPLPQDX73V) |
| **Native XLM SAC** | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Live Verified XLM x402 Settlement Tx (Receipt #1)** | [`94efbf6a78980e71133030414db89bf5d6bebd570889d53d089241d4df28fa56`](https://stellar.expert/explorer/testnet/tx/94efbf6a78980e71133030414db89bf5d6bebd570889d53d089241d4df28fa56) |
| **Live Verified XLM CLI x402 Settlement Tx (Receipt #2)** | [`251a822210fa01e600461c82a4825d12c3d51476021e1bcc28896f86ce017414`](https://stellar.expert/explorer/testnet/tx/251a822210fa01e600461c82a4825d12c3d51476021e1bcc28896f86ce017414) |
| **Live Verified USDC 2-Oracle x402 Settlement Tx (Receipt #4)** | [`783c889fc0e1459d4776f2e635f26a448f5bd119439ca1f9b86d91abd3635877`](https://stellar.expert/explorer/testnet/tx/783c889fc0e1459d4776f2e635f26a448f5bd119439ca1f9b86d91abd3635877) |

---

## How to Run

### Prerequisites
- **Node.js `22+`** and **npm**
- *(Optional — only if rebuilding/redeploying Soroban contracts)* Rust (`wasm32v1-none` target) and `stellar-cli 30.0.1`

### 1. Clone & Copy Environment Config
All public Stellar Testnet contract IDs and demo account addresses are pre-populated in `.env.example` (no secrets included):

```bash
git clone https://github.com/KrestMoney/krest.git
cd krest
cp .env.example .env
```

*(On Windows PowerShell: `Copy-Item .env.example .env`)*

### 2. Install Dependencies
```bash
npm install
```

### 3. Start Locally (Single Command) — or Use the Live Deployment
- **Live Deployment:** Open [https://krest-k891.vercel.app](https://krest-k891.vercel.app/) directly.
- **Local Dev Server:**
  ```bash
  npm run dev
  ```
  This builds `@krest/agent-pay` and starts the dashboard & paid x402 API locally (matching [https://krest-k891.vercel.app](https://krest-k891.vercel.app/)).

#### What works immediately with ZERO secret keys
- **Live Stellar Testnet Dashboard ([https://krest-k891.vercel.app](https://krest-k891.vercel.app/))** — live `USDC` & `XLM` locked principal vs spendable yield, delegated agent policy state, 2-provider Reflector + RedStone on-chain oracle consensus, and the Public x402 Payments Explorer (`PaymentReceipt`s read directly from Soroban storage).
- **Live HTTP `402 Payment Required` x402 / MPP Challenge:**
  ```bash
  curl -i "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC"
  ```
- **Live CLI Status Check (reads live Testnet RPC):**
  ```bash
  npm run cli -- status
  ```

#### Optional: Signing Live Write Transactions Locally
To execute write actions locally from the **Agent Test Bench**, **Vault Console**, or `krest-pay pay` CLI, you can test directly on [https://krest-k891.vercel.app](https://krest-k891.vercel.app/) or deploy your own Testnet instance with funded Testnet Friendbot keys (free) using:
- `scripts/deploy-testnet.ps1` (deploys `OracleGuard` + `AgentVault` and writes your local `.env`)
- `scripts/upgrade-testnet-v2.ps1` (deploys `RedStoneSep40Adapter`, activates `min_sources = 2`, and funds Testnet `USDC` SAC)

Then add your Testnet keys to `.env` (never committed):
- `KREST_SPONSOR_SECRET_KEY` — vault owner Testnet secret key
- `KREST_DEMO_AGENT_SECRET_KEY` — delegated agent Testnet secret key

```bash
# Execute a full live HTTP 402 -> Soroban USDC Tx -> HTTP 200 checkout from the CLI
npm run cli -- pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC"
npm run cli -- pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=XLM"
```

### 4. Run All Tests
```bash
# TypeScript SDK & x402 protocol tests (Vitest)
npm test

# Soroban smart contract unit & integration tests (15 tests)
cargo test -p krest-integration-tests --offline

# Production build check
npm run build
```

---

## Environment Variables Reference

| Variable | Required | Description |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_STELLAR_NETWORK` | Yes | `testnet` or `mainnet` |
| `NEXT_PUBLIC_STELLAR_RPC_URL` | Yes | Soroban RPC URL (`https://soroban-testnet.stellar.org`) |
| `NEXT_PUBLIC_STELLAR_HORIZON_URL` | Yes | Horizon URL (`https://horizon-testnet.stellar.org`) |
| `NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID` | Yes | Deployed `OracleGuard` contract ID |
| `NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID` | Yes | Deployed `RedStoneSep40Adapter` contract ID |
| `NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID` | Yes | Deployed `AgentVault` contract ID |
| `NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE` | Yes | Reflector Crypto SEP-40 feed contract ID |
| `NEXT_PUBLIC_REFLECTOR_FX_ORACLE` | Yes | Reflector FX SEP-40 feed contract ID |
| `NEXT_PUBLIC_REFLECTOR_DEX_ORACLE` | Yes | Reflector Classic DEX SEP-40 feed contract ID |
| `NEXT_PUBLIC_REDSTONE_ORACLE` | Yes | RedStone Multi-Feed contract ID |
| `NEXT_PUBLIC_NATIVE_XLM_SAC_ID` | Yes | Stellar Native XLM SAC contract ID |
| `NEXT_PUBLIC_USDC_SAC_ID` | Yes | Stellar USDC SAC contract ID |
| `NEXT_PUBLIC_USDC_ISSUER_ADDRESS` | Yes | USDC issuer public key |
| `NEXT_PUBLIC_DEPLOYER_ADDRESS` | Yes | Vault owner public key |
| `NEXT_PUBLIC_DEMO_AGENT_ADDRESS` | Yes | Delegated agent public key |
| `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS` | Yes | Allowlisted x402 merchant public key |
| `KREST_SPONSOR_SECRET_KEY` | Optional | Local owner secret key (only for signing owner vault writes) |
| `KREST_DEMO_AGENT_SECRET_KEY` | Optional | Local agent secret key (only for signing agent x402 payments) |

---

## Architecture

1. **`contracts/oracle-guard`** (`soroban-sdk 30.0.0`)
   - Reusable SEP-40 multi-provider price aggregator and circuit breaker (`min_sources = 2` live on Testnet).
   - Normalizes heterogeneous feed decimals (`7`, `8`, `14`) to 14-decimal canonical precision, discards stale/reverting feeds, computes the exact median, and aborts if fewer than `min_sources` fresh feeds respond or cross-provider spread exceeds `max_deviation_bps`.
2. **`contracts/redstone-sep40-adapter`** (`soroban-sdk 30.0.0`)
   - Lightweight SEP-40 adapter wrapping RedStone Multi-Feed (`read_price_data_for_feed` `U256` price + millisecond timestamp) into standard SEP-40 `lastprice` / `decimals` so `OracleGuard` enforces true 2-provider on-chain consensus (`Reflector + RedStone`) for `USDC`, `XLM`, and `BTC`.
3. **`contracts/agent-vault`** (`soroban-sdk 30.0.0`)
   - Multi-asset treasury separating `principal_locked` (owner-only) from `spendable_yield` (agent-spendable) independently per SAC token (`USDC` + `XLM`).
   - Enforces per-transaction caps, rolling 86,400-second daily budgets, merchant & token allowlists, `OracleGuard` USD caps, instant agent freeze (`set_agent_frozen`), and global pause (`set_paused`).
   - Emits Protocol 30 `#[contractevent]` (`KrestPaidEvent`) and persists sequential `PaymentReceipt`s on-chain.
4. **`packages/agent-pay` (`@krest/agent-pay`)**
   - Drop-in TypeScript SDK (`agentFetch`, `KrestVaultClient`, `verifyAgentPaymentTx`) and CLI (`krest-pay`) for HTTP `402 Payment Required` (`x402` / `MPP`) multi-dollar agent checkouts on Stellar.
5. **`apps/web`**
   - **Vault & Policy Console** (Passkey WebAuthn owner gate, `USDC` | `XLM` currency switcher, Principal vs Yield isolation, 1-click kill switch, policy cap editor)
   - **Live Paid x402 Endpoint** (`GET /api/paid/market-brief?currency=USDC|XLM` returning HTTP `402` → verifying live 2-provider Stellar Testnet settlement → unlocking HTTP `200` market intelligence)
   - **Interactive Agent Test Bench** (live `USDC` / `XLM` x402 checkout + live adversarial simulations blocked on-chain with `#9` Rogue Merchant, `#10` Overspend, and `#13` 1-source `EURC` Oracle Quorum Failure)
   - **2-Provider On-Chain Oracle Consensus Monitor** (Reflector + RedStone live median, source count, and on-chain spread)
   - **Public Stellar x402 Payments Explorer** (live multi-asset `PaymentReceipt` feed)

---

## Mainnet Migration
1. Build Protocol 30 `.wasm` binaries via `stellar contract build`.
2. Deploy `oracle_guard.wasm`, `redstone_sep40_adapter.wasm`, and `agent_vault.wasm` to Stellar Mainnet and initialize `OracleGuard` with Mainnet SEP-40 Reflector & RedStone contract IDs.
3. Update `.env` (`NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, Mainnet RPC/Horizon URLs, Mainnet Contract IDs, and Circle Mainnet USDC SAC ID).
