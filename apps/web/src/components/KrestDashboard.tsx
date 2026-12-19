"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { MagneticButton } from "@/components/interactions/MagneticButton";
import { TiltCard } from "@/components/interactions/TiltCard";
import { ScrollReveal } from "@/components/interactions/ScrollReveal";

type SettlementCurrency = "USDC" | "XLM";

interface GuardedAssetInfo {
  symbol: string;
  guarded: {
    price: string;
    decimals: number;
    timestamp: number;
    sources_used: number;
    spread_bps: number;
    formattedUsd: string;
  } | null;
  redstone: {
    feedId: string;
    price: string;
    decimals: number;
    timestamp: number;
    formattedUsd: string;
  } | null;
}

interface CurrencyBalancesInfo {
  tokenId: string;
  strategyId?: string | null;
  strategyExplorerUrl?: string | null;
  principal_locked: string;
  spendable_yield: string;
  accrued_yield?: string;
  deployed_in_strategy?: string;
  total_balance: string;
  principalFormatted: string;
  yieldFormatted: string;
  totalFormatted: string;
}

interface AgentPolicyInfo {
  agent: string;
  label: string;
  max_per_tx: string;
  daily_limit: string;
  window_start: number;
  spent_in_window: string;
  allowed_merchants: string[];
  allowed_tokens: string[];
  require_oracle_guard: boolean;
  max_usd_per_tx_7dec: string;
  frozen: boolean;
  total_spent: string;
  tx_count: number;
}

interface ReceiptInfo {
  payment_id: number;
  agent: string;
  merchant: string;
  token: string;
  assetSymbol: SettlementCurrency;
  amount: string;
  payment_ref: string;
  oracle_price_14dec: string;
  timestamp: number;
}

interface KrestStateResponse {
  network: string;
  rpcUrl: string;
  horizonUrl: string;
  contracts: {
    oracleGuardId: string;
    redstoneSep40AdapterId: string;
    agentVaultId: string;
    nativeXlmSacId: string;
    usdcSacId: string;
    usdcIssuerAddress: string;
    oracleGuardExplorerUrl: string;
    redstoneAdapterExplorerUrl: string;
    agentVaultExplorerUrl: string;
    oracleGuardLabUrl: string;
    agentVaultLabUrl: string;
  };
  accounts: {
    deployerAddress: string;
    demoAgentAddress: string;
    demoMerchantAddress: string;
  };
  oracle: {
    config: {
      admin: string;
      max_staleness_secs: number;
      max_deviation_bps: number;
      min_sources: number;
    };
    feeds: string[];
    redstoneContractId: string;
    redstoneAdapterId: string;
    assets: GuardedAssetInfo[];
  };
  vault: {
    config: {
      owner: string;
      oracle_guard: string;
      paused: boolean;
    };
    balancesByCurrency: {
      USDC: CurrencyBalancesInfo;
      XLM: CurrencyBalancesInfo;
    };
    agents: AgentPolicyInfo[];
  };
  explorer: {
    receiptCount: number;
    usdcVolumeStroops: string;
    xlmVolumeStroops: string;
    receipts: ReceiptInfo[];
  };
  fetchedAtUnix: number;
}

interface BenchTrace {
  scenario: string;
  currency?: SettlementCurrency;
  allowed: boolean;
  blockedOnChain: boolean;
  result?: {
    initialStatus: number;
    challenge: unknown;
    payment: {
      txHash: string;
      explorerUrl: string;
      receipt: ReceiptInfo;
    } | null;
    proofHeader: string | null;
    finalStatus: number;
    body: unknown;
  };
  parsed?: {
    code: number | null;
    errorName: string;
    message: string;
    raw?: string;
  };
  error?: string;
}

function formatStroops(stroops: string): string {
  const v = BigInt(stroops || "0");
  const whole = v / 10_000_000n;
  const frac = (v % 10_000_000n).toString().padStart(7, "0").slice(0, 4);
  return `${whole}.${frac}`;
}

function format14DecUsd(price14Dec: string): string {
  const v = BigInt(price14Dec || "0");
  if (v === 0n) return "—";
  const whole = v / 100_000_000_000_000n;
  const frac = ((v % 100_000_000_000_000n) / 10_000_000_000n)
    .toString()
    .padStart(4, "0");
  return `$${whole}.${frac}`;
}

function format7DecUsd(usd7Dec: string): string {
  const v = BigInt(usd7Dec || "0");
  const whole = v / 10_000_000n;
  const frac = ((v % 10_000_000n) / 100_000n).toString().padStart(2, "0");
  return `$${whole}.${frac}`;
}

function shortAddr(addr: string): string {
  if (!addr || addr.length < 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

function relativeAge(ts: number, nowUnix: number): string {
  if (!ts) return "—";
  const diff = Math.max(0, nowUnix - ts);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

export function KrestDashboard() {
  const [state, setState] = useState<KrestStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    kind: "settled" | "blocked";
    text: string;
    explorerUrl?: string;
  } | null>(null);

  const [benchBusy, setBenchBusy] = useState<string | null>(null);
  const [benchTrace, setBenchTrace] = useState<BenchTrace | null>(null);

  const [activeCurrency, setActiveCurrency] = useState<SettlementCurrency>("USDC");
  const [searchQuery, setSearchQuery] = useState("");
  const [passkeyVerified, setPasskeyVerified] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState(false);
  const [maxPerTxTokens, setMaxPerTxTokens] = useState("1.0");
  const [dailyLimitTokens, setDailyLimitTokens] = useState("5.0");
  const [maxUsdPerTx, setMaxUsdPerTx] = useState("5.00");

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to fetch live Stellar state.");
      }
      setState(data as KrestStateResponse);
      setLoadError(null);
      const firstAgent = (data as KrestStateResponse).vault.agents[0];
      if (firstAgent) {
        setMaxPerTxTokens((Number(firstAgent.max_per_tx) / 1e7).toString());
        setDailyLimitTokens((Number(firstAgent.daily_limit) / 1e7).toString());
        setMaxUsdPerTx((Number(firstAgent.max_usd_per_tx_7dec) / 1e7).toFixed(2));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const handlePasskeyChallenge = async () => {
    try {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        setActionNotice({
          kind: "blocked",
          text: "WebAuthn Passkeys require a modern HTTPS/localhost browser context.",
        });
        return;
      }
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: "Krest Smart Account" },
          user: {
            id: userId,
            name: "owner@krest.stellar",
            displayName: "Krest Vault Owner",
          },
          pubKeyCredParams: [{ alg: -7, type: "public-key" }],
          authenticatorSelection: {
            userVerification: "preferred",
          },
          timeout: 30000,
        },
      });
      setPasskeyVerified(true);
      setActionNotice({
        kind: "settled",
        text: "Passkey biometric owner session verified locally.",
      });
    } catch (err) {
      setActionNotice({
        kind: "blocked",
        text:
          err instanceof Error
            ? `Passkey prompt cancelled or unavailable: ${err.message}`
            : "Passkey verification cancelled.",
      });
    }
  };

  const runVaultAction = async (
    label: string,
    payload: Record<string, unknown>
  ) => {
    setActionBusy(label);
    setActionNotice(null);
    try {
      const res = await fetch("/api/vault/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Vault action failed on Stellar Testnet.");
      }
      setActionNotice({
        kind: "settled",
        text: `${label} confirmed on Stellar Testnet.`,
        explorerUrl: data.explorerUrl,
      });
      await fetchState();
    } catch (err) {
      setActionNotice({
        kind: "blocked",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setActionBusy(null);
    }
  };

  const runBenchScenario = async (
    scenario:
      | "allowed_x402"
      | "attack_overspend"
      | "attack_rogue_merchant"
      | "attack_oracle_fail"
  ) => {
    setBenchBusy(scenario);
    try {
      const res = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario, currency: activeCurrency }),
      });
      const data = (await res.json()) as BenchTrace;
      setBenchTrace(data);
      if (data.allowed) {
        await fetchState();
      }
    } catch (err) {
      setBenchTrace({
        scenario,
        currency: activeCurrency,
        allowed: false,
        blockedOnChain: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBenchBusy(null);
    }
  };

  const primaryAgent = state?.vault.agents[0] ?? null;
  const secondaryCurrency: SettlementCurrency =
    activeCurrency === "USDC" ? "XLM" : "USDC";
  const activeBalances = state?.vault.balancesByCurrency[activeCurrency] ?? null;
  const secondaryBalances =
    state?.vault.balancesByCurrency[secondaryCurrency] ?? null;

  const principalNum = Number(activeBalances?.principal_locked ?? 0);
  const yieldNum = Number(activeBalances?.spendable_yield ?? 0);
  const totalNum = principalNum + yieldNum;
  const principalPct =
    totalNum > 0 ? Math.round((principalNum / totalNum) * 100) : 0;
  const yieldPct = totalNum > 0 ? 100 - principalPct : 0;

  const filteredReceipts = useMemo(() => {
    const list = state?.explorer.receipts ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        String(r.payment_id).includes(q) ||
        r.payment_ref.toLowerCase().includes(q) ||
        r.assetSymbol.toLowerCase().includes(q) ||
        r.agent.toLowerCase().includes(q) ||
        r.merchant.toLowerCase().includes(q)
    );
  }, [state, searchQuery]);

  const activeOracleAsset = state?.oracle.assets.find(
    (a) => a.symbol === activeCurrency
  );
  const minSourcesRequired = state?.oracle.config.min_sources ?? 2;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <Navbar
        network={state?.network ?? "testnet"}
        oracleGuardId={state?.contracts.oracleGuardId}
        redstoneSep40AdapterId={state?.contracts.redstoneSep40AdapterId}
        agentVaultId={state?.contracts.agentVaultId}
        defindexStrategyId={state?.vault.balancesByCurrency.XLM.strategyId}
        oracleGuardExplorerUrl={state?.contracts.oracleGuardExplorerUrl}
        redstoneAdapterExplorerUrl={state?.contracts.redstoneAdapterExplorerUrl}
        agentVaultExplorerUrl={state?.contracts.agentVaultExplorerUrl}
        defindexStrategyExplorerUrl={
          state?.vault.balancesByCurrency.XLM.strategyExplorerUrl
        }
        oracleGuardLabUrl={state?.contracts.oracleGuardLabUrl}
        agentVaultLabUrl={state?.contracts.agentVaultLabUrl}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-14">
        {/* Error Banner */}
        {loadError && (
          <div className="rounded-2xl bg-card border border-blocked p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-blocked">
                Live Stellar RPC Unavailable
              </div>
              <p className="text-xs text-muted">{loadError}</p>
            </div>
            <button
              type="button"
              onClick={fetchState}
              className="px-3.5 py-2 rounded-xl bg-blocked text-white text-xs font-semibold shrink-0"
            >
              Retry Live Sync
            </button>
          </div>
        )}

        {/* Action Notification Toast Banner */}
        {actionNotice && (
          <div
            className={`rounded-2xl bg-card border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              actionNotice.kind === "settled"
                ? "border-settled"
                : "border-blocked"
            }`}
          >
            <div className="flex items-center gap-3">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  actionNotice.kind === "settled" ? "bg-settled" : "bg-blocked"
                }`}
              />
              <span className="text-sm font-medium text-ink">
                {actionNotice.text}
              </span>
            </div>
            {actionNotice.explorerUrl && (
              <a
                href={actionNotice.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-accent hover:underline shrink-0"
              >
                View on Stellar Expert →
              </a>
            )}
          </div>
        )}

        {/* SECTION 1: HERO & LIVE KPI STRIP */}
        <section id="overview" className="space-y-8 scroll-mt-24">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <h1
                className="font-semibold krest-display leading-[1.08] text-ink"
                style={{ fontSize: "var(--krest-text-display)" }}
              >
                Autonomous agent spend. Principal locked on Stellar.
              </h1>
              <p className="text-base text-muted leading-relaxed">
                Fund a yield-bearing treasury once. Issue scoped agent keys
                with hard per-tx, daily, and merchant guardrails—verified against
                live SEP-40 price feeds before every x402 checkout.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <MagneticButton
                variant="primary"
                onClick={() => {
                  document
                    .getElementById("bench")
                    ?.scrollIntoView({ behavior: "smooth" });
                }}
              >
                <span>Open Agent Test Bench</span>
              </MagneticButton>
              <MagneticButton
                variant="secondary"
                onClick={handlePasskeyChallenge}
              >
                <img
                  src="/brand/icons/ui/passkey.svg"
                  alt=""
                  className="w-4 h-4"
                />
                <span>
                  {passkeyVerified ? "Passkey Verified" : "Verify Owner Passkey"}
                </span>
              </MagneticButton>
            </div>
          </div>

          {/* Currency View Switcher + 4 Live KPI Tilt Cards */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-xl bg-card border border-border p-1">
                {(["USDC", "XLM"] as const).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    data-interactive="true"
                    onClick={() => setActiveCurrency(cur)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      activeCurrency === cur
                        ? "bg-accent text-white"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {cur} {cur === "USDC" ? "Dollar Rail" : "Native Rail"}
                  </button>
                ))}
              </div>
              <span className="text-xs font-mono text-muted">
                On-Chain Quorum: {minSourcesRequired}/2 Providers (Reflector + RedStone)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <TiltCard className="p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-muted">
                  <span>Locked Principal ({activeCurrency})</span>
                  <span
                    className={`px-2 py-0.5 rounded-md ${
                      activeBalances?.strategyId
                        ? "bg-settled text-white"
                        : "bg-secondary text-ink"
                    }`}
                  >
                    {activeBalances?.strategyId ? "DeFindex · Blend v2" : "Protected"}
                  </span>
                </div>
                <div className="text-2xl font-semibold krest-numeric text-ink">
                  {loading
                    ? "..."
                    : `${formatStroops(
                        activeBalances?.principal_locked ?? "0"
                      )} ${activeCurrency}`}
                </div>
                <p className="text-xs text-muted krest-numeric">
                  {loading
                    ? "Untouchable by delegated agent keys"
                    : activeBalances?.strategyId
                    ? `Earning in DeFindex (+${activeBalances.accrued_yield ?? "0"} stroops accrued)`
                    : `Also ${formatStroops(
                        secondaryBalances?.principal_locked ?? "0"
                      )} ${secondaryCurrency} locked`}
                </p>
              </TiltCard>

              <TiltCard className="p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-muted">
                  <span>Spendable Yield ({activeCurrency})</span>
                  <span className="px-2 py-0.5 rounded-md bg-accent text-white">
                    Agent Pool
                  </span>
                </div>
                <div className="text-2xl font-semibold krest-numeric text-ink">
                  {loading
                    ? "..."
                    : `${formatStroops(
                        activeBalances?.spendable_yield ?? "0"
                      )} ${activeCurrency}`}
                </div>
                <p className="text-xs text-muted krest-numeric">
                  {loading
                    ? "Available for policy-cleared x402 APIs"
                    : `Also ${formatStroops(
                        secondaryBalances?.spendable_yield ?? "0"
                      )} ${secondaryCurrency} spendable`}
                </p>
              </TiltCard>

              <TiltCard className="p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-muted">
                  <span>Guarded {activeCurrency} / USD</span>
                  <span className="px-2 py-0.5 rounded-md bg-settled text-white">
                    {activeOracleAsset?.guarded
                      ? `${activeOracleAsset.guarded.sources_used}/${minSourcesRequired} CONSENSUS`
                      : "SEP-40"}
                  </span>
                </div>
                <div className="text-2xl font-semibold krest-numeric text-ink">
                  {loading
                    ? "..."
                    : activeOracleAsset?.guarded
                    ? `$${activeOracleAsset.guarded.formattedUsd}`
                    : "—"}
                </div>
                <p className="text-xs text-muted krest-numeric">
                  {activeOracleAsset?.guarded
                    ? `Reflector + RedStone · ${activeOracleAsset.guarded.spread_bps} bps spread`
                    : "Awaiting 2-provider quorum"}
                </p>
              </TiltCard>

              <TiltCard className="p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-muted">
                  <span>Settled x402 Payments</span>
                  <span className="px-2 py-0.5 rounded-md bg-secondary text-ink">
                    Multi-Asset
                  </span>
                </div>
                <div className="text-2xl font-semibold krest-numeric text-ink">
                  {loading ? "..." : String(state?.explorer.receiptCount ?? 0)}
                </div>
                <p className="text-xs text-muted krest-numeric">
                  {loading
                    ? "..."
                    : `${formatStroops(
                        state?.explorer.usdcVolumeStroops ?? "0"
                      )} USDC · ${formatStroops(
                        state?.explorer.xlmVolumeStroops ?? "0"
                      )} XLM`}
                </p>
              </TiltCard>
            </div>
          </div>
        </section>

        {/* SECTION 2: VAULT PRINCIPAL VS YIELD & POLICY FIREWALL */}
        <ScrollReveal>
          <section id="vault" className="space-y-5 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div>
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  Vault Isolation &amp; Agent Policy Firewall
                </h2>
                <p className="text-sm text-muted">
                  Owner-controlled Soroban custody. Agents spend strictly from
                  harvested yield inside strict per-tx and 24-hour rolling caps.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <MagneticButton
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(actionBusy)}
                  onClick={() =>
                    runVaultAction(`Harvest +1.0 ${activeCurrency} Yield`, {
                      action: "harvest_yield",
                      currency: activeCurrency,
                      amountStroops: "10000000",
                    })
                  }
                >
                  {actionBusy === `Harvest +1.0 ${activeCurrency} Yield`
                    ? "Signing..."
                    : `+1.0 ${activeCurrency} Yield`}
                </MagneticButton>
                <MagneticButton
                  size="sm"
                  variant={state?.vault.config.paused ? "primary" : "danger"}
                  disabled={Boolean(actionBusy) || !state}
                  onClick={() =>
                    runVaultAction(
                      state?.vault.config.paused
                        ? "Unpause Vault"
                        : "Pause Vault",
                      {
                        action: state?.vault.config.paused
                          ? "unpause_vault"
                          : "pause_vault",
                      }
                    )
                  }
                >
                  {state?.vault.config.paused
                    ? "Unpause Vault"
                    : "Emergency Pause Vault"}
                </MagneticButton>
              </div>
            </div>

            {/* Solid Principal vs Yield Split Bar */}
            <div className="rounded-2xl bg-card border border-border p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                <span className="text-ink">
                  {activeCurrency} Capital Separation ({principalPct}% Locked Principal ·{" "}
                  {yieldPct}% Spendable Yield)
                </span>
                <span className="font-mono text-muted">
                  SAC: {shortAddr(activeBalances?.tokenId ?? "")} · Vault:{" "}
                  {shortAddr(state?.contracts.agentVaultId ?? "")}
                </span>
              </div>
              <div className="w-full h-3.5 rounded-full bg-secondary overflow-hidden flex">
                <div
                  className="h-full bg-ink transition-all duration-300"
                  style={{ width: `${principalPct}%` }}
                />
                <div
                  className="h-full bg-accent transition-all duration-300"
                  style={{ width: `${yieldPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-6 text-xs text-muted">
                <span className="inline-flex items-center gap-2">
                  <span className="w-3 h-3 rounded-sm bg-ink" />
                  Principal Locked (Agent Access: Blocked)
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-3 h-3 rounded-sm bg-accent" />
                  Spendable Yield (Agent Access: Policy-Capped)
                </span>
              </div>
            </div>

            {/* Active Delegated Agent Policy Card */}
            {primaryAgent && (
              <div className="rounded-2xl bg-card border border-border p-5 sm:p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-border pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="text-base font-semibold krest-display text-ink">
                        Agent Session · {primaryAgent.label}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold text-white ${
                          primaryAgent.frozen ? "bg-blocked" : "bg-settled"
                        }`}
                      >
                        {primaryAgent.frozen ? "FROZEN" : "ACTIVE"}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-muted break-all">
                      {primaryAgent.agent}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <MagneticButton
                      size="sm"
                      variant="secondary"
                      onClick={() => setEditingPolicy((v) => !v)}
                    >
                      {editingPolicy ? "Close Editor" : "Edit Policy Caps"}
                    </MagneticButton>
                    <MagneticButton
                      size="sm"
                      variant={primaryAgent.frozen ? "primary" : "danger"}
                      disabled={Boolean(actionBusy)}
                      onClick={() =>
                        runVaultAction(
                          primaryAgent.frozen ? "Unfreeze Agent" : "Freeze Agent",
                          {
                            action: primaryAgent.frozen
                              ? "unfreeze_agent"
                              : "freeze_agent",
                            agentAddress: primaryAgent.agent,
                          }
                        )
                      }
                    >
                      {primaryAgent.frozen
                        ? "Unfreeze Agent Key"
                        : "1-Click Kill Switch (Freeze)"}
                    </MagneticButton>
                  </div>
                </div>

                {/* Policy Specs Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                    <div className="text-xs text-muted">Per-Tx Limit</div>
                    <div className="text-lg font-semibold krest-numeric text-ink">
                      {formatStroops(primaryAgent.max_per_tx)} {activeCurrency}
                    </div>
                  </div>
                  <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                    <div className="text-xs text-muted">Rolling 24h Usage</div>
                    <div className="text-lg font-semibold krest-numeric text-ink">
                      {formatStroops(primaryAgent.spent_in_window)} /{" "}
                      {formatStroops(primaryAgent.daily_limit)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                    <div className="text-xs text-muted">Oracle USD Cap / Tx</div>
                    <div className="text-lg font-semibold krest-numeric text-ink">
                      {format7DecUsd(primaryAgent.max_usd_per_tx_7dec)} USD
                    </div>
                  </div>
                  <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                    <div className="text-xs text-muted">Allowed Rails</div>
                    <div className="text-sm font-mono text-ink">
                      {primaryAgent.allowed_tokens.length} SACs (USDC + XLM)
                    </div>
                  </div>
                </div>

                {/* Inline Policy Editor */}
                {editingPolicy && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const toStroops = (v: string) =>
                        String(Math.round(Number(v) * 1e7));
                      runVaultAction("Update Agent Policy", {
                        action: "update_policy",
                        agentAddress: primaryAgent.agent,
                        maxPerTxStroops: toStroops(maxPerTxTokens),
                        dailyLimitStroops: toStroops(dailyLimitTokens),
                        maxUsdPerTx7Dec: toStroops(maxUsdPerTx),
                      });
                    }}
                    className="rounded-xl bg-canvas border border-border p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
                  >
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Max Per Tx ({activeCurrency})</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={maxPerTxTokens}
                        onChange={(e) => setMaxPerTxTokens(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-card border border-border text-sm text-ink krest-numeric"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>24h Daily Limit (Tokens)</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={dailyLimitTokens}
                        onChange={(e) => setDailyLimitTokens(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-card border border-border text-sm text-ink krest-numeric"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Oracle Cap / Tx (USD)</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        value={maxUsdPerTx}
                        onChange={(e) => setMaxUsdPerTx(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-card border border-border text-sm text-ink krest-numeric"
                      />
                    </label>
                    <MagneticButton
                      type="submit"
                      size="sm"
                      disabled={Boolean(actionBusy)}
                    >
                      {actionBusy === "Update Agent Policy"
                        ? "Updating..."
                        : "Save On-Chain"}
                    </MagneticButton>
                  </form>
                )}
              </div>
            )}
          </section>
        </ScrollReveal>

        {/* SECTION 3: LIVE INTERACTIVE x402 / MPP AGENT TEST BENCH */}
        <ScrollReveal>
          <section id="bench" className="space-y-5 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div className="space-y-1">
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  Live x402 / MPP Agent Test Bench
                </h2>
                <p className="text-sm text-muted">
                  Trigger real Stellar Testnet transactions in{" "}
                  <strong>{activeCurrency}</strong> from the delegated agent
                  key. Watch compliant HTTP 402 calls settle, and adversarial
                  requests get blocked on-chain.
                </p>
              </div>
              <div className="inline-flex items-center rounded-xl bg-card border border-border p-1 shrink-0">
                {(["USDC", "XLM"] as const).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    data-interactive="true"
                    onClick={() => setActiveCurrency(cur)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      activeCurrency === cur
                        ? "bg-accent text-white"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Settle in {cur}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: 4 Scenario Buttons */}
              <div className="lg:col-span-5 rounded-2xl bg-card border border-border p-5 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Testnet Scenarios ({activeCurrency} Rail)
                </div>

                <button
                  type="button"
                  disabled={Boolean(benchBusy)}
                  onClick={() => runBenchScenario("allowed_x402")}
                  data-interactive="true"
                  className="w-full text-left rounded-xl p-4 bg-accent text-white hover:bg-accent-hover transition-colors disabled:opacity-50 space-y-1"
                >
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      1. Run Allowed x402 API Call (
                      {activeCurrency === "USDC" ? "0.25 USDC" : "0.20 XLM"})
                    </span>
                    <span>
                      {benchBusy === "allowed_x402" ? "Settling..." : "Run →"}
                    </span>
                  </div>
                  <p className="text-xs text-white/85">
                    Hits <code>/api/paid/market-brief?currency={activeCurrency}</code>{" "}
                    → HTTP 402 → 2-Oracle Check → Testnet Tx → HTTP 200 Brief
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(benchBusy)}
                  onClick={() => runBenchScenario("attack_overspend")}
                  data-interactive="true"
                  className="w-full text-left rounded-xl p-4 bg-canvas border border-border hover:border-blocked transition-colors disabled:opacity-50 space-y-1"
                >
                  <div className="flex items-center justify-between text-sm font-semibold text-ink">
                    <span>
                      2. Simulate Overspend Attack (2.5 {activeCurrency})
                    </span>
                    <span className="text-xs text-blocked">
                      {benchBusy === "attack_overspend"
                        ? "Testing..."
                        : "Expect #10"}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    Agent tries paying 2.5 {activeCurrency} above its 1.0{" "}
                    {activeCurrency} per-tx limit.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(benchBusy)}
                  onClick={() => runBenchScenario("attack_rogue_merchant")}
                  data-interactive="true"
                  className="w-full text-left rounded-xl p-4 bg-canvas border border-border hover:border-blocked transition-colors disabled:opacity-50 space-y-1"
                >
                  <div className="flex items-center justify-between text-sm font-semibold text-ink">
                    <span>3. Simulate Rogue Merchant Hijack</span>
                    <span className="text-xs text-blocked">
                      {benchBusy === "attack_rogue_merchant"
                        ? "Testing..."
                        : "Expect #9"}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    Prompt-injected agent attempts transfer to an unapproved
                    address.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(benchBusy)}
                  onClick={() => runBenchScenario("attack_oracle_fail")}
                  data-interactive="true"
                  className="w-full text-left rounded-xl p-4 bg-canvas border border-border hover:border-blocked transition-colors disabled:opacity-50 space-y-1"
                >
                  <div className="flex items-center justify-between text-sm font-semibold text-ink">
                    <span>4. Simulate Oracle Quorum Failure (EURC)</span>
                    <span className="text-xs text-blocked">
                      {benchBusy === "attack_oracle_fail"
                        ? "Testing..."
                        : "Expect #13"}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    EURC has only 1 live Testnet feed; OracleGuard aborts below{" "}
                    <code>min_sources = {minSourcesRequired}</code>.
                  </p>
                </button>
              </div>

              {/* Right: Live Wire Trace Inspector */}
              <div className="lg:col-span-7 rounded-2xl bg-card border border-border p-5 space-y-4 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
                  <div className="text-sm font-semibold krest-display text-ink">
                    Live Protocol Wire Inspector
                  </div>
                  {benchTrace && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-semibold text-white ${
                        benchTrace.allowed ? "bg-settled" : "bg-blocked"
                      }`}
                    >
                      {benchTrace.allowed
                        ? "HTTP 200 SETTLED"
                        : benchTrace.blockedOnChain
                        ? "ON-CHAIN BLOCKED"
                        : "ERROR"}
                    </span>
                  )}
                </div>

                {!benchTrace ? (
                  <div className="py-12 text-center space-y-2">
                    <div className="text-sm font-medium text-ink">
                      Select any scenario on the left to run live against
                      Stellar Testnet.
                    </div>
                    <p className="text-xs text-muted max-w-md mx-auto">
                      Every test executes real Soroban simulations and
                      transactions—zero mocked responses.
                    </p>
                  </div>
                ) : benchTrace.error ? (
                  <pre className="p-4 rounded-xl bg-canvas border border-blocked text-xs font-mono text-blocked overflow-x-auto">
                    {benchTrace.error}
                  </pre>
                ) : benchTrace.blockedOnChain && benchTrace.parsed ? (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-canvas border border-blocked p-4 space-y-1.5">
                      <div className="text-xs font-mono uppercase text-blocked">
                        Soroban Firewall Rejection · Code #
                        {benchTrace.parsed.code ?? "?"}
                      </div>
                      <div className="text-base font-semibold text-ink">
                        {benchTrace.parsed.errorName}
                      </div>
                      <p className="text-sm text-muted">
                        {benchTrace.parsed.message}
                      </p>
                    </div>
                    {benchTrace.parsed.raw && (
                      <div className="rounded-xl bg-canvas border border-border p-3 text-xs font-mono text-muted overflow-x-auto">
                        {benchTrace.parsed.raw}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-xl bg-canvas border border-border p-3">
                        <div className="text-muted">Step 1 · Challenge</div>
                        <div className="font-semibold text-ink">
                          HTTP {benchTrace.result?.initialStatus} Required
                        </div>
                      </div>
                      <div className="rounded-xl bg-canvas border border-border p-3">
                        <div className="text-muted">Step 2 · Soroban Tx</div>
                        <div className="font-semibold text-settled">
                          Receipt #
                          {benchTrace.result?.payment?.receipt.payment_id}
                        </div>
                      </div>
                      <div className="rounded-xl bg-canvas border border-border p-3">
                        <div className="text-muted">Step 3 · Unlock</div>
                        <div className="font-semibold text-ink">
                          HTTP {benchTrace.result?.finalStatus} OK
                        </div>
                      </div>
                    </div>

                    {benchTrace.result?.payment && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas border border-border px-3.5 py-2.5 text-xs">
                        <span className="font-mono text-muted">
                          Tx: {shortAddr(benchTrace.result.payment.txHash)}
                        </span>
                        <a
                          href={benchTrace.result.payment.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-accent hover:underline"
                        >
                          Verify Tx on Stellar Expert →
                        </a>
                      </div>
                    )}

                    <pre className="p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto max-h-60">
                      {JSON.stringify(benchTrace.result?.body, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </section>
        </ScrollReveal>

        {/* SECTION 4: MULTI-ORACLE CONSENSUS MONITOR */}
        <ScrollReveal>
          <section id="oracles" className="space-y-5 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  OracleGuard 2-Provider On-Chain Consensus
                </h2>
                <p className="text-sm text-muted">
                  Live Reflector + RedStone SEP-40 Adapter medianized on-chain
                  to 14 decimals. Requires{" "}
                  <code>min_sources = {minSourcesRequired}</code>, rejects stale
                  timestamps (&gt;
                  {state?.oracle.config.max_staleness_secs ?? 7200}s) and
                  cross-provider spreads (&gt;
                  {state?.oracle.config.max_deviation_bps ?? 250} bps).
                </p>
              </div>
              <span className="text-xs font-mono text-muted">
                Guard: {shortAddr(state?.contracts.oracleGuardId ?? "")} ·
                Adapter:{" "}
                {shortAddr(state?.contracts.redstoneSep40AdapterId ?? "")}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(state?.oracle.assets ?? []).map((asset) => (
                <TiltCard key={asset.symbol} className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-semibold krest-display text-ink">
                      {asset.symbol} / USD
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-settled text-white text-xs font-semibold">
                      {asset.guarded
                        ? `${asset.guarded.sources_used}/${minSourcesRequired} CONSENSUS`
                        : "—"}
                    </span>
                  </div>

                  <div className="text-2xl font-semibold krest-numeric text-ink">
                    {asset.guarded ? `$${asset.guarded.formattedUsd}` : "—"}
                  </div>

                  <div className="pt-2 border-t border-border space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">On-Chain Spread</span>
                      <span className="font-mono text-ink">
                        {asset.guarded
                          ? `${asset.guarded.spread_bps} bps`
                          : "—"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">RedStone Feed</span>
                      <span className="font-mono text-ink">
                        {asset.redstone ? `$${asset.redstone.formattedUsd}` : "N/A"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Consensus Age</span>
                      <span className="font-mono text-ink">
                        {asset.guarded && state
                          ? relativeAge(
                              asset.guarded.timestamp,
                              state.fetchedAtUnix
                            )
                          : "—"}
                      </span>
                    </div>
                  </div>
                </TiltCard>
              ))}
            </div>
          </section>
        </ScrollReveal>

        {/* SECTION 5: PUBLIC STELLAR x402 / MPP PAYMENTS EXPLORER */}
        <ScrollReveal>
          <section id="explorer" className="space-y-5 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div>
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  Public Stellar x402 Payments Explorer
                </h2>
                <p className="text-sm text-muted">
                  Live on-chain PaymentReceipts indexed directly from{" "}
                  <code>AgentVault</code> storage.
                </p>
              </div>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by ID, ref, or address..."
                className="w-full sm:w-72 px-3.5 py-2 rounded-xl bg-card border border-border text-sm text-ink placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block rounded-2xl bg-card border border-border overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted">
                    <th className="py-3.5 px-4">ID</th>
                    <th className="py-3.5 px-4">Ref</th>
                    <th className="py-3.5 px-4">Amount</th>
                    <th className="py-3.5 px-4">Oracle Price</th>
                    <th className="py-3.5 px-4">Agent</th>
                    <th className="py-3.5 px-4">Merchant</th>
                    <th className="py-3.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {filteredReceipts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-8 text-center text-sm text-muted"
                      >
                        {loading
                          ? "Loading live receipts from Stellar Testnet..."
                          : "No matching receipts found."}
                      </td>
                    </tr>
                  ) : (
                    filteredReceipts.map((r) => (
                      <tr
                        key={r.payment_id}
                        className="hover:bg-secondary/60 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-mono font-semibold text-ink">
                          #{r.payment_id}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-ink">
                          {r.payment_ref}
                        </td>
                        <td className="py-3.5 px-4 krest-numeric font-semibold text-ink">
                          {formatStroops(r.amount)}{" "}
                          <span className="text-xs font-mono text-muted">
                            {r.assetSymbol}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 krest-numeric text-muted">
                          {format14DecUsd(r.oracle_price_14dec)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-muted">
                          {shortAddr(r.agent)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-muted">
                          {shortAddr(r.merchant)}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="px-2.5 py-0.5 rounded-full bg-settled text-white text-xs font-semibold">
                            SETTLED
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Stack */}
            <div className="md:hidden space-y-3">
              {filteredReceipts.map((r) => (
                <div
                  key={r.payment_id}
                  className="rounded-2xl bg-card border border-border p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-semibold text-ink">
                      #{r.payment_id} · {r.payment_ref}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-settled text-white text-xs font-semibold">
                      SETTLED
                    </span>
                  </div>
                  <div className="text-lg font-semibold krest-numeric text-ink">
                    {formatStroops(r.amount)} {r.assetSymbol}
                  </div>
                  <div className="text-xs text-muted flex justify-between">
                    <span>Oracle: {format14DecUsd(r.oracle_price_14dec)}</span>
                    <span>To: {shortAddr(r.merchant)}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </ScrollReveal>

        {/* FOOTER: DEVELOPER CLI & VERIFIED CONTRACT IDS */}
        <footer className="rounded-2xl bg-card border border-border p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <img
                  src="/brand/icons/ui/verified.svg"
                  alt=""
                  className="w-4 h-4 text-accent"
                />
                <span className="text-sm font-semibold krest-display text-ink">
                  Developer SDK &amp; CLI Ready
                </span>
              </div>
              <p className="text-xs text-muted">
                Integrate policy-capped x402 / MPP payments into any Node.js AI
                agent with <code>krest-agent-pay</code>.
              </p>
            </div>
            <code className="px-3.5 py-2 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto">
              npm run cli -- pay &quot;https://krest-k891.vercel.app/api/paid/market-brief?currency=USDC&quot;
            </code>
          </div>
          <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              Krest · Titanium Orange Flat System · Protocol 30 ({state?.network ?? "testnet"})
            </span>
            <div className="flex flex-wrap items-center gap-4">
              {state?.contracts.oracleGuardExplorerUrl && (
                <a
                  href={state.contracts.oracleGuardExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  OracleGuard Contract →
                </a>
              )}
              {state?.contracts.redstoneAdapterExplorerUrl && (
                <a
                  href={state.contracts.redstoneAdapterExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  RedStone Adapter →
                </a>
              )}
              {state?.contracts.agentVaultExplorerUrl && (
                <a
                  href={state.contracts.agentVaultExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  AgentVault Contract →
                </a>
              )}
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
