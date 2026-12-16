# AGENTS.md — Krest Workspace Guide

## Project Structure
- `contracts/oracle-guard/` — Reusable SEP-40 multi-oracle medianizer & deviation guard (`soroban-sdk 30.0.0`).
- `contracts/agent-vault/` — Policy-enforced agent treasury separating locked principal from spendable yield.
- `contracts/integration-tests/` — Rust test suite (`14` tests covering `OracleGuard` and `AgentVault`).
- `packages/agent-pay/` — `@krest/agent-pay` TypeScript SDK, Vitest suite, and `krest-pay` x402/MPP CLI.
- `apps/web/` — Next.js 15 Titanium Orange UI + live `/api/state`, `/api/paid/market-brief` (HTTP 402), `/api/agent/run`, and `/api/vault/action` endpoints.
- `design/` — Locked Titanium Orange Kinetic Fold brand assets (`tokens.json`, `tokens.css`, logos, icons).
- `scripts/deploy-testnet.ps1` — PowerShell deployment & live verification script for Stellar Testnet.

## Commands
- `npm run dev` — Launch the Krest web dashboard & paid x402 API on `http://localhost:3000`.
- `npm test` — Run `@krest/agent-pay` Vitest suite.
- `npm run build` — Compile `@krest/agent-pay` and `apps/web` production build.
- `npm run cli -- status` / `npm run cli -- pay <url>` — Run the x402 CLI against live endpoints.
- `cargo test -p krest-integration-tests --offline` — Run all Soroban contract tests.

## Engineering Constraints
- Never hardcode contract IDs, oracle addresses, or fallback mock data. Load from `.env` via `loadKrestConfig()`.
- Never use CSS or SVG gradients; follow `design/tokens.css` solid flat Titanium Orange tokens.
