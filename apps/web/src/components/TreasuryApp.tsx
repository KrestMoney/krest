"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  KrestContractError,
  KrestVaultClient,
  generatePqKeypair,
  parseSorobanContractError,
  signPqDisable,
  signPqWithdrawal,
  type KrestConfig,
  type TxWriteResult,
} from "krest-agent-pay";
import { Navbar } from "@/components/Navbar";
import { MagneticButton } from "@/components/interactions/MagneticButton";
import { TiltCard } from "@/components/interactions/TiltCard";
import { ScrollReveal } from "@/components/interactions/ScrollReveal";
import {
  clearLocalTestnetWallet,
  connectVarialOrFreighter,
  createOrLoadLocalTestnetWallet,
  fetchWalletBalances,
  fundWithFriendbot,
  type ConnectedWallet,
  type WalletBalances,
} from "@/lib/wallet";

type Currency = "XLM" | "USDC";
type WorkspaceTab = "treasury" | "agents" | "quantum" | "payments";
type SnippetTab = "mcp" | "sdk" | "cli";

interface AgentView {
  agent: string;
  owner: string;
  label: string;
  max_per_tx: string;
  daily_limit: string;
  spent_in_window: string;
  allowed_merchants: string[];
  allowed_tokens: string[];
  max_usd_per_tx_7dec: string;
  frozen: boolean;
  total_spent: string;
  tx_count: number;
}

interface ReceiptView {
  payment_id: number;
  agent: string;
  merchant: string;
  assetSymbol: Currency;
  amount: string;
  payment_ref: string;
  oracle_price_14dec: string;
  timestamp?: number;
}

interface CurrencyBalances {
  tokenId: string;
  strategyId?: string | null;
  strategyExplorerUrl?: string | null;
  principal_locked: string;
  spendable_yield: string;
  accrued_yield?: string;
  deployed_in_strategy?: string;
}

interface StateView {
  network: string;
  owner: string;
  contracts: {
    oracleGuardId: string;
    redstoneSep40AdapterId: string;
    agentVaultId: string;
    oracleGuardExplorerUrl: string;
    redstoneAdapterExplorerUrl: string;
    agentVaultExplorerUrl: string;
    oracleGuardLabUrl: string;
    agentVaultLabUrl: string;
  };
  accounts: { demoMerchantAddress: string };
  oracle: {
    config: {
      max_staleness_secs: number;
      max_deviation_bps: number;
      min_sources: number;
    };
    assets: Array<{
      symbol: string;
      guarded: {
        sources_used: number;
        spread_bps: number;
        formattedUsd: string;
        timestamp?: number;
      } | null;
      redstone?: { formattedUsd: string } | null;
    }>;
  };
  vault: {
    config: { paused: boolean; pqGuardEnabled: boolean; pqNonce: number };
    balancesByCurrency: { USDC: CurrencyBalances; XLM: CurrencyBalances };
    agents: AgentView[];
  };
  explorer: {
    receiptCount: number;
    usdcVolumeStroops?: string;
    xlmVolumeStroops?: string;
    receipts: ReceiptView[];
  };
  fetchedAtUnix?: number;
}

interface Notice {
  kind: "settled" | "blocked";
  text: string;
  url?: string;
}

const STROOPS = 10_000_000n;

function fmt(stroops: string | bigint): string {
  const v = BigInt(stroops || "0");
  const whole = v / STROOPS;
  const frac = (v % STROOPS).toString().padStart(7, "0").slice(0, 4);
  return `${whole}.${frac}`;
}

function fmt14Usd(price14: string): string {
  const v = BigInt(price14 || "0");
  if (v === 0n) return "—";
  const whole = v / 100_000_000_000_000n;
  const frac = ((v % 100_000_000_000_000n) / 10_000_000_000n)
    .toString()
    .padStart(4, "0");
  return `$${whole}.${frac}`;
}

function toStroops(input: string): bigint {
  const n = Number(input);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error("Enter an amount greater than zero.");
  }
  return BigInt(Math.round(n * 1e7));
}

function short(addr: string): string {
  return addr && addr.length > 14
    ? `${addr.slice(0, 6)}...${addr.slice(-6)}`
    : addr;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/, "");
  if (
    clean.length === 0 ||
    clean.length % 2 !== 0 ||
    /[^0-9a-fA-F]/.test(clean)
  ) {
    throw new Error("The ML-DSA secret key must be a valid hex string.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function errorText(err: unknown): string {
  if (err instanceof KrestContractError) return err.parsed.message;
  return parseSorobanContractError(err, "vault").message;
}

function isValidAddress(v: string): boolean {
  return StrKey.isValidEd25519PublicKey(v) || StrKey.isValidContract(v);
}

function download(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const INPUT_CLASS =
  "w-full px-3.5 py-2.5 rounded-xl bg-canvas border border-border text-sm text-ink krest-numeric placeholder:text-muted focus:outline-none focus:border-accent transition-colors";

export function TreasuryApp() {
  const [config, setConfig] = useState<KrestConfig | null>(null);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [state, setState] = useState<StateView | null>(null);
  const [walletBal, setWalletBal] = useState<WalletBalances | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [currency, setCurrency] = useState<Currency>("XLM");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("treasury");
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("mcp");

  // Treasury form state
  const [depositAmount, setDepositAmount] = useState("10");
  const [depositMode, setDepositMode] = useState<"principal" | "yield">(
    "principal"
  );
  const [withdrawAmount, setWithdrawAmount] = useState("1");
  const [withdrawFrom, setWithdrawFrom] = useState<"yield" | "principal">(
    "yield"
  );

  // Agent form state
  const [agentLabel, setAgentLabel] = useState("research_bot");
  const [agentKey, setAgentKey] = useState("");
  const [generatedAgentSecret, setGeneratedAgentSecret] = useState<
    string | null
  >(null);
  const [maxPerTx, setMaxPerTx] = useState("1");
  const [dailyLimit, setDailyLimit] = useState("5");
  const [usdCap, setUsdCap] = useState("5");
  const [merchants, setMerchants] = useState("");
  const [allowXlm, setAllowXlm] = useState(true);
  const [allowUsdc, setAllowUsdc] = useState(true);

  // Quantum Guard state
  const [pqSecretHex, setPqSecretHex] = useState("");
  const [generatedPq, setGeneratedPq] = useState<{
    secretHex: string;
    publicHex: string;
  } | null>(null);

  // Payments filter
  const [receiptSearch, setReceiptSearch] = useState("");

  const client = useMemo(
    () => (config ? new KrestVaultClient(config) : null),
    [config]
  );

  useEffect(() => {
    fetch("/api/config", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setConfig(d.config as KrestConfig);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    if (window.sessionStorage.getItem("krest_wallet_provider") === "local") {
      setWallet(createOrLoadLocalTestnetWallet());
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!config) return;
    try {
      const url = wallet
        ? `/api/state?owner=${wallet.publicKey}`
        : "/api/state";
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to read Stellar state.");
      setState(data as StateView);
      setLoadError(null);
      if (wallet) {
        setWalletBal(
          await fetchWalletBalances(
            config.horizonUrl,
            wallet.publicKey,
            config.usdcIssuerAddress
          )
        );
      } else {
        setWalletBal(null);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, [config, wallet]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (state && !merchants) setMerchants(state.accounts.demoMerchantAddress);
  }, [state, merchants]);

  const copyText = (id: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1800);
  };

  const connectVarial = async () => {
    setBusy("connect");
    setNotice(null);
    try {
      const w = await connectVarialOrFreighter();
      window.sessionStorage.setItem("krest_wallet_provider", "varial");
      setWallet(w);
    } catch (err) {
      setNotice({
        kind: "blocked",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const connectLocal = () => {
    window.sessionStorage.setItem("krest_wallet_provider", "local");
    setWallet(createOrLoadLocalTestnetWallet());
    setNotice(null);
  };

  const disconnect = () => {
    window.sessionStorage.removeItem("krest_wallet_provider");
    if (wallet?.provider === "local") clearLocalTestnetWallet();
    setWallet(null);
    setGeneratedAgentSecret(null);
    setGeneratedPq(null);
    setPqSecretHex("");
  };

  const fundWallet = async () => {
    if (!wallet) return;
    setBusy("friendbot");
    setNotice(null);
    try {
      await fundWithFriendbot(wallet.publicKey);
      setNotice({
        kind: "settled",
        text: "Wallet funded with 10,000 free Testnet XLM via Friendbot.",
      });
      await refresh();
    } catch (err) {
      setNotice({
        kind: "blocked",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const run = async (label: string, fn: () => Promise<TxWriteResult>) => {
    if (!client || !wallet) return;
    setBusy(label);
    setNotice(null);
    try {
      const res = await fn();
      setNotice({
        kind: "settled",
        text: `${label} confirmed on Stellar Testnet.`,
        url: res.explorerUrl,
      });
      await refresh();
    } catch (err) {
      setNotice({ kind: "blocked", text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };

  const tokenId = config
    ? currency === "XLM"
      ? config.nativeXlmSacId
      : config.usdcSacId
    : "";
  const balances = state?.vault.balancesByCurrency[currency] ?? null;
  const secondaryCurrency: Currency = currency === "XLM" ? "USDC" : "XLM";
  const secondaryBalances =
    state?.vault.balancesByCurrency[secondaryCurrency] ?? null;
  const pqEnabled = state?.vault.config.pqGuardEnabled ?? false;
  const pqNonce = state?.vault.config.pqNonce ?? 0;
  const isPaused = state?.vault.config.paused ?? false;
  const xlmStrategy = state?.vault.balancesByCurrency.XLM.strategyId ?? null;
  const xlmStrategyUrl =
    state?.vault.balancesByCurrency.XLM.strategyExplorerUrl ?? null;

  const principalNum = Number(balances?.principal_locked ?? 0);
  const yieldNum = Number(balances?.spendable_yield ?? 0);
  const totalSplit = principalNum + yieldNum;
  const principalPct =
    totalSplit > 0 ? Math.round((principalNum / totalSplit) * 100) : 0;
  const yieldPct = totalSplit > 0 ? 100 - principalPct : 0;
  const accruedStroops = BigInt(balances?.accrued_yield ?? "0");

  const doDeposit = () =>
    run(`Deposit ${depositAmount} ${currency}`, () =>
      client!.deposit({
        signer: wallet!.signer,
        tokenId,
        amountStroops: toStroops(depositAmount),
        lockAsPrincipal: depositMode === "principal",
      })
    );

  const doHarvestLiveYield = () =>
    run(`Harvest DeFindex ${currency} yield`, () =>
      client!.harvestStrategyYield({
        signer: wallet!.signer,
        tokenId,
      })
    );

  const doWithdraw = () => {
    const amount = toStroops(withdrawAmount);
    if (withdrawFrom === "yield" || !pqEnabled) {
      return run(`Withdraw ${withdrawAmount} ${currency}`, () =>
        client!.withdrawOwner({
          signer: wallet!.signer,
          tokenId,
          to: wallet!.publicKey,
          amountStroops: amount,
          fromPrincipal: withdrawFrom === "principal",
        })
      );
    }
    return run(`Quantum-safe withdraw ${withdrawAmount} ${currency}`, async () => {
      const sig = signPqWithdrawal({
        secretKey: fromHex(pqSecretHex),
        vaultId: config!.agentVaultId,
        owner: wallet!.publicKey,
        token: tokenId,
        to: wallet!.publicKey,
        amountStroops: amount,
        nonce: pqNonce,
      });
      return client!.withdrawPrincipalPq({
        signer: wallet!.signer,
        tokenId,
        to: wallet!.publicKey,
        amountStroops: amount,
        pqSignature: sig,
      });
    });
  };

  const generateAgent = () => {
    const kp = Keypair.random();
    setAgentKey(kp.publicKey());
    setGeneratedAgentSecret(kp.secret());
  };

  const doRegisterAgent = () =>
    run(`Register agent ${agentLabel}`, async () => {
      if (!StrKey.isValidEd25519PublicKey(agentKey.trim())) {
        throw new Error("Agent key must be a valid Stellar G... public key.");
      }
      const merchantList = merchants
        .split(/[\s,]+/)
        .map((m) => m.trim())
        .filter(Boolean);
      if (merchantList.length === 0 || !merchantList.every(isValidAddress)) {
        throw new Error(
          "Add at least one valid merchant address (G... or C...)."
        );
      }
      const tokens: string[] = [];
      if (allowXlm) tokens.push(config!.nativeXlmSacId);
      if (allowUsdc) tokens.push(config!.usdcSacId);
      if (tokens.length === 0) throw new Error("Allow at least one token.");
      const label =
        agentLabel.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 32) || "agent";
      return client!.registerAgent({
        signer: wallet!.signer,
        agentAddress: agentKey.trim(),
        label,
        maxPerTx: toStroops(maxPerTx),
        dailyLimit: toStroops(dailyLimit),
        allowedMerchants: merchantList,
        allowedTokens: tokens,
        requireOracleGuard: true,
        maxUsdPerTx7Dec: toStroops(usdCap),
      });
    });

  const doEnablePq = () =>
    run("Enable quantum-safe guard", async () => {
      const kp = generatePqKeypair();
      const secretHex = toHex(kp.secretKey);
      setGeneratedPq({ secretHex, publicHex: toHex(kp.publicKey) });
      setPqSecretHex(secretHex);
      return client!.enablePqGuard({
        signer: wallet!.signer,
        pqPublicKey: kp.publicKey,
      });
    });

  const doDisablePq = () =>
    run("Disable quantum-safe guard", async () => {
      const sig = signPqDisable({
        secretKey: fromHex(pqSecretHex),
        vaultId: config!.agentVaultId,
        owner: wallet!.publicKey,
        nonce: pqNonce,
      });
      return client!.disablePqGuard({
        signer: wallet!.signer,
        pqSignature: sig,
      });
    });

  const filteredReceipts = useMemo(() => {
    const list = state?.explorer.receipts ?? [];
    const q = receiptSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        String(r.payment_id).includes(q) ||
        r.payment_ref.toLowerCase().includes(q) ||
        r.assetSymbol.toLowerCase().includes(q) ||
        r.agent.toLowerCase().includes(q) ||
        r.merchant.toLowerCase().includes(q)
    );
  }, [state, receiptSearch]);

  const integrationMcp = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            krest: {
              command: "npx",
              args: ["-y", "-p", "krest-agent-pay", "krest-mcp"],
              env: {
                NEXT_PUBLIC_STELLAR_NETWORK: config?.network ?? "testnet",
                NEXT_PUBLIC_STELLAR_RPC_URL: config?.rpcUrl ?? "",
                NEXT_PUBLIC_STELLAR_HORIZON_URL: config?.horizonUrl ?? "",
                NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID:
                  config?.oracleGuardId ?? "",
                NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID:
                  config?.redstoneSep40AdapterId ?? "",
                NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID: config?.agentVaultId ?? "",
                NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE:
                  config?.reflectorCryptoOracle ?? "",
                NEXT_PUBLIC_REFLECTOR_FX_ORACLE:
                  config?.reflectorFxOracle ?? "",
                NEXT_PUBLIC_REFLECTOR_DEX_ORACLE:
                  config?.reflectorDexOracle ?? "",
                NEXT_PUBLIC_REDSTONE_ORACLE: config?.redstoneOracle ?? "",
                NEXT_PUBLIC_NATIVE_XLM_SAC_ID: config?.nativeXlmSacId ?? "",
                NEXT_PUBLIC_USDC_SAC_ID: config?.usdcSacId ?? "",
                NEXT_PUBLIC_USDC_ISSUER_ADDRESS:
                  config?.usdcIssuerAddress ?? "",
                NEXT_PUBLIC_DEPLOYER_ADDRESS: wallet?.publicKey ?? "",
                NEXT_PUBLIC_DEMO_AGENT_ADDRESS:
                  agentKey.trim() || config?.demoAgentAddress || "",
                NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS:
                  config?.demoMerchantAddress ?? "",
                KREST_AGENT_SECRET_KEY:
                  generatedAgentSecret ?? "<your-agent-secret-key>",
              },
            },
          },
        },
        null,
        2
      ),
    [config, wallet, agentKey, generatedAgentSecret]
  );

  const integrationSdk = [
    `// npm install krest-agent-pay`,
    `import { KrestVaultClient, loadKrestConfig, agentFetch } from "krest-agent-pay";`,
    ``,
    `const client = new KrestVaultClient(loadKrestConfig(process.env));`,
    `const res = await agentFetch(`,
    `  "https://krest-k891.vercel.app/api/paid/market-brief?currency=XLM",`,
    `  {`,
    `    client,`,
    `    agentSecret: process.env.KREST_AGENT_SECRET_KEY!,`,
    `  }`,
    `);`,
  ].join("\n");

  const integrationCli = [
    `# Inspect your isolated treasury on Stellar`,
    `npx -y -p krest-agent-pay krest-pay status ${wallet?.publicKey ?? "<your-wallet>"}`,
    ``,
    `# Execute a policy-guarded HTTP 402 checkout`,
    `KREST_AGENT_SECRET_KEY="${generatedAgentSecret ?? "<your-agent-secret>"}" \\`,
    `  npx -y -p krest-agent-pay krest-pay pay "https://krest-k891.vercel.app/api/paid/market-brief?currency=XLM"`,
  ].join("\n");

  const activeSnippet =
    snippetTab === "mcp"
      ? integrationMcp
      : snippetTab === "sdk"
      ? integrationSdk
      : integrationCli;

  const walletSlot = wallet ? (
    <button
      type="button"
      onClick={disconnect}
      data-interactive="true"
      title="Connected wallet — click to disconnect"
      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-mono font-medium bg-secondary text-ink border border-border hover:border-accent transition-colors"
    >
      <span className="w-2 h-2 rounded-full bg-settled" />
      <span>{short(wallet.publicKey)}</span>
    </button>
  ) : (
    <button
      type="button"
      onClick={connectVarial}
      disabled={busy === "connect" || !config}
      data-interactive="true"
      className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-accent text-white hover:bg-accent-hover transition-colors disabled:opacity-50"
    >
      {busy === "connect" ? "Connecting..." : "Connect Wallet"}
    </button>
  );

  const usdcOracle = state?.oracle.assets.find((a) => a.symbol === "USDC");
  const xlmOracle = state?.oracle.assets.find((a) => a.symbol === "XLM");

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <Navbar
        network={state?.network ?? "testnet"}
        activeRoute="home"
        oracleGuardId={state?.contracts.oracleGuardId}
        redstoneSep40AdapterId={state?.contracts.redstoneSep40AdapterId}
        agentVaultId={state?.contracts.agentVaultId}
        defindexStrategyId={xlmStrategy}
        oracleGuardExplorerUrl={state?.contracts.oracleGuardExplorerUrl}
        redstoneAdapterExplorerUrl={state?.contracts.redstoneAdapterExplorerUrl}
        agentVaultExplorerUrl={state?.contracts.agentVaultExplorerUrl}
        defindexStrategyExplorerUrl={xlmStrategyUrl}
        oracleGuardLabUrl={state?.contracts.oracleGuardLabUrl}
        agentVaultLabUrl={state?.contracts.agentVaultLabUrl}
        walletSlot={walletSlot}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-12">
        {/* System Error Banner */}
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
              onClick={refresh}
              className="px-3.5 py-2 rounded-xl bg-blocked text-white text-xs font-semibold shrink-0"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* Transaction Confirmation / Rejection Banner */}
        {notice && (
          <div
            className={`rounded-2xl bg-card border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              notice.kind === "settled" ? "border-settled" : "border-blocked"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  notice.kind === "settled" ? "bg-settled" : "bg-blocked"
                }`}
              />
              <span className="text-sm font-medium text-ink break-words">
                {notice.text}
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {notice.url && (
                <a
                  href={notice.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  View on Stellar Expert →
                </a>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs text-muted hover:text-ink"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STATE A: NOT CONNECTED — INSTITUTIONAL LANDING + LIVE TELEMETRY */}
        {/* ============================================================== */}
        {!wallet ? (
          <>
            <section id="overview" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center scroll-mt-24">
              {/* Left Column: Headline + Primary Wallet Actions */}
              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-3">
                  <h1
                    className="font-semibold krest-display leading-[1.06] text-ink"
                    style={{ fontSize: "var(--krest-text-display)" }}
                  >
                    Give your AI agent a budget, not your keys.
                  </h1>
                  <p className="text-base text-muted leading-relaxed max-w-xl">
                    Open your own isolated Soroban treasury. Locked XLM principal
                    auto-deploys into <strong>DeFindex (Blend v2)</strong> to earn
                    live yield, while your AI agents spend strictly from harvested
                    yield under <strong>2-oracle</strong> and{" "}
                    <strong>Protocol 30 ML-DSA</strong> guardrails.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <MagneticButton
                    onClick={connectVarial}
                    disabled={busy === "connect" || !config}
                  >
                    {busy === "connect"
                      ? "Connecting..."
                      : "Connect Varial / Freighter"}
                  </MagneticButton>
                  <MagneticButton
                    variant="secondary"
                    onClick={connectLocal}
                    disabled={!config}
                  >
                    Launch Local Testnet Wallet
                  </MagneticButton>
                  <Link
                    href="/demo"
                    className="px-4 py-2.5 rounded-xl text-sm font-semibold text-muted hover:text-ink hover:bg-secondary transition-colors"
                  >
                    Try 1-Click Demo →
                  </Link>
                </div>

                <p className="text-xs text-muted">
                  Non-custodial on Stellar Testnet. The Local Testnet Wallet runs
                  100% inside your browser tab (never sent to any server) and
                  includes 1-click Friendbot funding.
                </p>
              </div>

              {/* Right Column: Live Protocol Telemetry Card */}
              <div className="lg:col-span-5">
                <TiltCard className="p-6 space-y-5">
                  <div className="flex items-center justify-between border-b border-border pb-3.5">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                        Live Protocol Status
                      </div>
                      <div className="text-sm font-semibold krest-display text-ink mt-0.5">
                        Stellar Testnet · Protocol 30
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-settled text-white text-xs font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      LIVE
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                      <div className="text-xs text-muted">XLM / USD</div>
                      <div className="text-lg font-semibold krest-numeric text-ink">
                        {xlmOracle?.guarded
                          ? `$${xlmOracle.guarded.formattedUsd}`
                          : "—"}
                      </div>
                      <div className="text-[11px] font-mono text-settled">
                        {xlmOracle?.guarded
                          ? `${xlmOracle.guarded.sources_used}/2 · ${xlmOracle.guarded.spread_bps} bps`
                          : "Syncing..."}
                      </div>
                    </div>
                    <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-1">
                      <div className="text-xs text-muted">USDC / USD</div>
                      <div className="text-lg font-semibold krest-numeric text-ink">
                        {usdcOracle?.guarded
                          ? `$${usdcOracle.guarded.formattedUsd}`
                          : "—"}
                      </div>
                      <div className="text-[11px] font-mono text-settled">
                        {usdcOracle?.guarded
                          ? `${usdcOracle.guarded.sources_used}/2 · ${usdcOracle.guarded.spread_bps} bps`
                          : "Syncing..."}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between py-2 border-t border-border">
                      <span className="text-muted">Auto-Yield Strategy</span>
                      <span className="font-mono font-semibold text-ink">
                        DeFindex → Blend v2
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-t border-border">
                      <span className="text-muted">Principal Guard</span>
                      <span className="font-mono font-semibold text-ink">
                        ML-DSA-44 (FIPS 204)
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-t border-border">
                      <span className="text-muted">Agent Interfaces</span>
                      <span className="font-mono font-semibold text-ink">
                        SDK · CLI · MCP (`krest-mcp`)
                      </span>
                    </div>
                  </div>
                </TiltCard>
              </div>
            </section>

            {/* 3-Step Architecture Strip */}
            <ScrollReveal>
              <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-2xl bg-card border border-border p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="w-7 h-7 rounded-lg bg-secondary text-ink text-xs font-mono font-semibold inline-flex items-center justify-center">
                      01
                    </span>
                    <span className="text-xs font-mono text-muted">
                      DeFindex · Blend v2
                    </span>
                  </div>
                  <h3 className="text-base font-semibold krest-display text-ink pt-1">
                    Lock Principal, Earn Live Yield
                  </h3>
                  <p className="text-xs text-muted leading-relaxed">
                    Your XLM principal routes straight into DeFindex&apos;s Blend
                    v2 lending pool. Harvest real accrued yield into your
                    agent&apos;s spendable budget anytime.
                  </p>
                </div>

                <div className="rounded-2xl bg-card border border-border p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="w-7 h-7 rounded-lg bg-accent text-white text-xs font-mono font-semibold inline-flex items-center justify-center">
                      02
                    </span>
                    <span className="text-xs font-mono text-muted">
                      x402 · MPP · MCP
                    </span>
                  </div>
                  <h3 className="text-base font-semibold krest-display text-ink pt-1">
                    Issue Scoped AI Agent Keys
                  </h3>
                  <p className="text-xs text-muted leading-relaxed">
                    Generate an agent key client-side with per-tx, 24h rolling,
                    USD, and merchant limits. Plug into Claude, Cursor, or any
                    Node.js agent via <code>krest-agent-pay</code>.
                  </p>
                </div>

                <div className="rounded-2xl bg-card border border-border p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="w-7 h-7 rounded-lg bg-ink text-canvas text-xs font-mono font-semibold inline-flex items-center justify-center">
                      03
                    </span>
                    <span className="text-xs font-mono text-muted">
                      Protocol 30 · ML-DSA
                    </span>
                  </div>
                  <h3 className="text-base font-semibold krest-display text-ink pt-1">
                    2-Oracle &amp; Post-Quantum Security
                  </h3>
                  <p className="text-xs text-muted leading-relaxed">
                    Every agent checkout verifies Reflector + RedStone consensus
                    on-chain. Optionally bind an ML-DSA-44 key so principal
                    cannot exit without a post-quantum signature.
                  </p>
                </div>
              </section>
            </ScrollReveal>
          </>
        ) : (
          /* ============================================================== */
          /* STATE B: CONNECTED WORKSPACE — APPLE/GOOGLE-GRADE COCKPIT       */
          /* ============================================================== */
          <>
            {/* Top Identity & Rail Strip */}
            <section id="overview" className="space-y-6 scroll-mt-24">
              <div className="rounded-2xl bg-card border border-border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-accent text-white font-mono text-sm font-semibold flex items-center justify-center shrink-0">
                    {wallet.publicKey.slice(0, 2)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold krest-display text-ink">
                        My Treasury
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-secondary text-muted text-[11px] font-medium">
                        {wallet.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold text-white ${
                          isPaused ? "bg-blocked" : "bg-settled"
                        }`}
                      >
                        {isPaused ? "PAUSED" : "ACTIVE"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-xs font-mono text-muted truncate">
                        {wallet.publicKey}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText("wallet", wallet.publicKey)}
                        className="text-[11px] font-semibold text-accent hover:underline shrink-0"
                      >
                        {copiedId === "wallet" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-xs krest-numeric text-ink">
                    <span className="text-muted mr-1.5">Wallet:</span>
                    <strong>{walletBal?.xlm ?? "…"} XLM</strong>
                    <span className="text-border mx-1.5">|</span>
                    <strong>{walletBal?.usdc ?? "…"} USDC</strong>
                  </div>

                  {walletBal && !walletBal.funded && (
                    <MagneticButton
                      size="sm"
                      onClick={fundWallet}
                      disabled={busy === "friendbot"}
                    >
                      {busy === "friendbot"
                        ? "Funding..."
                        : "Get Free Testnet XLM"}
                    </MagneticButton>
                  )}

                  <MagneticButton
                    size="sm"
                    variant={isPaused ? "primary" : "danger"}
                    disabled={Boolean(busy) || !state}
                    onClick={() =>
                      run(
                        isPaused ? "Unpause treasury" : "Pause treasury",
                        () =>
                          client!.setVaultPaused({
                            signer: wallet.signer,
                            paused: !isPaused,
                          })
                      )
                    }
                  >
                    {isPaused ? "Unpause" : "Emergency Pause"}
                  </MagneticButton>
                </div>
              </div>

              {/* Currency Switcher + 4 KPI Tilt Cards */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center rounded-xl bg-card border border-border p-1">
                    {(["XLM", "USDC"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        data-interactive="true"
                        onClick={() => setCurrency(c)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          currency === c
                            ? "bg-accent text-white"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        {c === "XLM"
                          ? "XLM · DeFindex Auto-Yield"
                          : "USDC · Dollar Rail"}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={refresh}
                    className="text-xs font-medium text-muted hover:text-ink"
                  >
                    Refresh On-Chain State ↻
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                      <span>Locked Principal ({currency})</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          balances?.strategyId
                            ? "bg-settled text-white"
                            : "bg-secondary text-ink"
                        }`}
                      >
                        {balances?.strategyId ? "DeFindex" : "Locked"}
                      </span>
                    </div>
                    <div className="text-2xl font-semibold krest-numeric text-ink">
                      {fmt(balances?.principal_locked ?? "0")} {currency}
                    </div>
                    <p className="text-xs text-muted krest-numeric">
                      {balances?.strategyId
                        ? `Live in Blend v2: ${fmt(
                            balances.deployed_in_strategy ?? "0"
                          )} ${currency}`
                        : `Also ${fmt(
                            secondaryBalances?.principal_locked ?? "0"
                          )} ${secondaryCurrency} locked`}
                    </p>
                  </TiltCard>

                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                      <span>Spendable Yield ({currency})</span>
                      <span className="px-2 py-0.5 rounded-md bg-accent text-white text-[11px] font-semibold">
                        Agent Pool
                      </span>
                    </div>
                    <div className="text-2xl font-semibold krest-numeric text-ink">
                      {fmt(balances?.spendable_yield ?? "0")} {currency}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted krest-numeric">
                      <span>
                        {balances?.strategyId
                          ? `Accrued: +${accruedStroops.toString()} stroops`
                          : `Also ${fmt(
                              secondaryBalances?.spendable_yield ?? "0"
                            )} ${secondaryCurrency}`}
                      </span>
                      {balances?.strategyId && accruedStroops > 0n && (
                        <button
                          type="button"
                          onClick={doHarvestLiveYield}
                          disabled={Boolean(busy)}
                          className="text-accent font-semibold hover:underline"
                        >
                          Harvest →
                        </button>
                      )}
                    </div>
                  </TiltCard>

                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                      <span>Quantum Guard</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          pqEnabled
                            ? "bg-settled text-white"
                            : "bg-secondary text-ink"
                        }`}
                      >
                        {pqEnabled ? "ML-DSA ON" : "OPTIONAL"}
                      </span>
                    </div>
                    <div className="text-2xl font-semibold krest-display text-ink">
                      {pqEnabled ? "Protected" : "Standard"}
                    </div>
                    <p className="text-xs text-muted">
                      {pqEnabled
                        ? `FIPS 204 active · Nonce #${pqNonce}`
                        : "Bind ML-DSA-44 key in Quantum tab"}
                    </p>
                  </TiltCard>

                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                      <span>Your AI Agents</span>
                      <span className="px-2 py-0.5 rounded-md bg-secondary text-ink text-[11px] font-semibold">
                        x402 · MCP
                      </span>
                    </div>
                    <div className="text-2xl font-semibold krest-numeric text-ink">
                      {state?.vault.agents.length ?? 0}
                    </div>
                    <p className="text-xs text-muted krest-numeric">
                      {state?.explorer.receipts.length ?? 0} settled payments
                    </p>
                  </TiltCard>
                </div>

                {/* Capital Separation Visual Bar */}
                <div className="rounded-2xl bg-card border border-border p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                    <span className="text-ink">
                      {currency} Capital Isolation ({principalPct}% Locked
                      Principal · {yieldPct}% Spendable Yield)
                    </span>
                    {balances?.strategyId && balances.strategyExplorerUrl ? (
                      <a
                        href={balances.strategyExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-accent hover:underline"
                      >
                        DeFindex Blend v2 Strategy: {short(balances.strategyId)}{" "}
                        →
                      </a>
                    ) : (
                      <span className="font-mono text-muted">
                        Vault: {short(state?.contracts.agentVaultId ?? "")}
                      </span>
                    )}
                  </div>
                  <div className="w-full h-3 rounded-full bg-secondary overflow-hidden flex">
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
                      <span className="w-2.5 h-2.5 rounded-sm bg-ink" />
                      Locked Principal{" "}
                      {balances?.strategyId
                        ? "(Auto-Deployed in DeFindex / Blend v2)"
                        : "(Agent Access: Blocked)"}
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm bg-accent" />
                      Spendable Yield (Agent Access: Policy-Capped)
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* ============================================================ */}
            {/* WORKSPACE TAB BAR                                            */}
            {/* ============================================================ */}
            <section className="space-y-6">
              <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
                {(
                  [
                    { id: "treasury", label: "Treasury & Yield" },
                    {
                      id: "agents",
                      label: `AI Agents & MCP (${state?.vault.agents.length ?? 0})`,
                    },
                    {
                      id: "quantum",
                      label: pqEnabled
                        ? "Quantum Guard · ON"
                        : "Quantum Guard (ML-DSA)",
                    },
                    {
                      id: "payments",
                      label: `Payments (${state?.explorer.receipts.length ?? 0})`,
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    data-interactive="true"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                      activeTab === t.id
                        ? "bg-ink text-canvas"
                        : "bg-card text-muted border border-border hover:text-ink"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: TREASURY & LIVE DEFINDEX YIELD */}
              {activeTab === "treasury" && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Deposit Card */}
                  <div className="lg:col-span-6 rounded-2xl bg-card border border-border p-6 space-y-5">
                    <div className="space-y-1">
                      <h3 className="text-lg font-semibold krest-display text-ink">
                        Fund Your Treasury
                      </h3>
                      <p className="text-xs text-muted">
                        Signed directly in your wallet — Krest never holds your
                        keys.
                      </p>
                    </div>

                    {/* Bucket Segmented Pill */}
                    <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-canvas border border-border">
                      <button
                        type="button"
                        onClick={() => setDepositMode("principal")}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                          depositMode === "principal"
                            ? "bg-ink text-canvas"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        Locked Principal
                      </button>
                      <button
                        type="button"
                        onClick={() => setDepositMode("yield")}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                          depositMode === "yield"
                            ? "bg-accent text-white"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        Spendable Yield Budget
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>Amount ({currency})</span>
                        <div className="flex items-center gap-1.5">
                          {["5", "10", "25", "50"].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setDepositAmount(preset)}
                              className="px-2 py-0.5 rounded-md bg-secondary text-ink font-mono text-[11px] hover:border-accent"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        className={INPUT_CLASS}
                        type="number"
                        min="0"
                        step="0.1"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        aria-label="Deposit amount"
                      />
                    </div>

                    <div className="rounded-xl bg-canvas border border-border p-3.5 text-xs text-muted leading-relaxed">
                      {depositMode === "principal" && balances?.strategyId ? (
                        <>
                          <strong className="text-ink">
                            Auto-Yield Active:
                          </strong>{" "}
                          Locked {currency} automatically supplies into{" "}
                          <strong>DeFindex → Blend v2</strong> in the same
                          transaction so your principal earns live Stellar APY
                          while remaining unreachable by AI agents.
                        </>
                      ) : depositMode === "principal" ? (
                        <>
                          <strong className="text-ink">
                            Principal Isolation:
                          </strong>{" "}
                          Locked {currency} stays owner-only inside{" "}
                          <code>AgentVault</code> and cannot be touched by any
                          agent key.
                        </>
                      ) : (
                        <>
                          <strong className="text-ink">
                            Instant Agent Budget:
                          </strong>{" "}
                          Credits spendable yield immediately so your AI agents
                          can pay x402 / MPP endpoints right away.
                        </>
                      )}
                    </div>

                    <MagneticButton
                      onClick={doDeposit}
                      disabled={Boolean(busy)}
                      className="w-full"
                    >
                      {busy?.startsWith("Deposit")
                        ? "Confirming on Stellar..."
                        : `Deposit ${depositAmount} ${currency} as ${
                            depositMode === "principal"
                              ? "Locked Principal"
                              : "Spendable Yield"
                          }`}
                    </MagneticButton>
                  </div>

                  {/* Right Column: Live DeFindex Yield + Withdraw */}
                  <div className="lg:col-span-6 space-y-5">
                    {balances?.strategyId && (
                      <div className="rounded-2xl bg-card border border-settled p-5 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="text-xs font-semibold uppercase tracking-wider text-settled">
                              Live DeFindex · Blend v2 Position
                            </div>
                            <div className="text-base font-semibold krest-display text-ink">
                              Harvest Real Yield to Agent Pool
                            </div>
                          </div>
                          {balances.strategyExplorerUrl && (
                            <a
                              href={balances.strategyExplorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-mono text-accent hover:underline shrink-0"
                            >
                              Strategy ↗
                            </a>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-xl bg-canvas border border-border p-3">
                            <div className="text-xs text-muted">
                              Deployed in Blend v2
                            </div>
                            <div className="text-base font-semibold krest-numeric text-ink mt-0.5">
                              {fmt(balances.deployed_in_strategy ?? "0")}{" "}
                              {currency}
                            </div>
                          </div>
                          <div className="rounded-xl bg-canvas border border-border p-3">
                            <div className="text-xs text-muted">
                              Unharvested Yield
                            </div>
                            <div className="text-base font-semibold krest-numeric text-settled mt-0.5">
                              +{accruedStroops.toString()} stroops
                            </div>
                          </div>
                        </div>

                        <MagneticButton
                          size="sm"
                          variant="secondary"
                          onClick={doHarvestLiveYield}
                          disabled={Boolean(busy) || accruedStroops === 0n}
                          className="w-full"
                        >
                          {busy?.startsWith("Harvest")
                            ? "Harvesting from Blend v2..."
                            : accruedStroops > 0n
                            ? `Harvest +${accruedStroops.toString()} Stroops into Spendable Yield`
                            : "Yield Accruing Live in DeFindex..."}
                        </MagneticButton>
                      </div>
                    )}

                    {/* Withdraw Card */}
                    <div className="rounded-2xl bg-card border border-border p-6 space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-lg font-semibold krest-display text-ink">
                          Withdraw to Your Wallet
                        </h3>
                        <p className="text-xs text-muted">
                          Principal withdrawals automatically unwind from
                          DeFindex / Blend v2 back to your wallet.
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-canvas border border-border">
                        <button
                          type="button"
                          onClick={() => setWithdrawFrom("yield")}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                            withdrawFrom === "yield"
                              ? "bg-accent text-white"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          From Spendable Yield
                        </button>
                        <button
                          type="button"
                          onClick={() => setWithdrawFrom("principal")}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                            withdrawFrom === "principal"
                              ? "bg-ink text-canvas"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          From Locked Principal
                        </button>
                      </div>

                      <label className="block space-y-1.5 text-xs text-muted">
                        <span>Amount ({currency})</span>
                        <input
                          className={INPUT_CLASS}
                          type="number"
                          min="0"
                          step="0.1"
                          value={withdrawAmount}
                          onChange={(e) => setWithdrawAmount(e.target.value)}
                        />
                      </label>

                      {withdrawFrom === "principal" && pqEnabled && (
                        <label className="block space-y-1.5 text-xs text-muted">
                          <span className="text-ink font-semibold">
                            ML-DSA-44 Secret Key (Hex) — Required by Protocol 30
                            Guard
                          </span>
                          <textarea
                            className={`${INPUT_CLASS} h-20 break-all`}
                            placeholder="Paste your saved ML-DSA-44 secret key hex..."
                            value={pqSecretHex}
                            onChange={(e) => setPqSecretHex(e.target.value)}
                          />
                        </label>
                      )}

                      <MagneticButton
                        variant="secondary"
                        onClick={doWithdraw}
                        disabled={Boolean(busy)}
                        className="w-full"
                      >
                        {busy?.toLowerCase().includes("withdraw")
                          ? "Signing Withdrawal..."
                          : withdrawFrom === "principal" && pqEnabled
                          ? `Sign Quantum-Safe Withdraw (${withdrawAmount} ${currency})`
                          : `Withdraw ${withdrawAmount} ${currency}`}
                      </MagneticButton>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: AI AGENTS & MCP INTEGRATION */}
              {activeTab === "agents" && (
                <div className="space-y-6">
                  {/* Registered Agents Grid */}
                  {state && state.vault.agents.length > 0 ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {state.vault.agents.map((a) => {
                        const spent = Number(a.spent_in_window);
                        const cap = Number(a.daily_limit);
                        const pct =
                          cap > 0
                            ? Math.min(100, Math.round((spent / cap) * 100))
                            : 0;
                        return (
                          <div
                            key={a.agent}
                            className="rounded-2xl bg-card border border-border p-5 space-y-4"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-base font-semibold krest-display text-ink truncate">
                                    {a.label}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold text-white ${
                                      a.frozen ? "bg-blocked" : "bg-settled"
                                    }`}
                                  >
                                    {a.frozen ? "FROZEN" : "ACTIVE"}
                                  </span>
                                </div>
                                <div className="text-xs font-mono text-muted break-all mt-0.5">
                                  {a.agent}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(a.agent, a.agent)}
                                className="text-xs font-semibold text-accent hover:underline shrink-0"
                              >
                                {copiedId === a.agent ? "Copied" : "Copy Key"}
                              </button>
                            </div>

                            <div className="grid grid-cols-3 gap-2.5 text-xs">
                              <div className="rounded-xl bg-canvas border border-border p-2.5">
                                <div className="text-muted">Per Tx Cap</div>
                                <div className="krest-numeric font-semibold text-ink mt-0.5">
                                  {fmt(a.max_per_tx)}
                                </div>
                              </div>
                              <div className="rounded-xl bg-canvas border border-border p-2.5">
                                <div className="text-muted">24h Daily Cap</div>
                                <div className="krest-numeric font-semibold text-ink mt-0.5">
                                  {fmt(a.daily_limit)}
                                </div>
                              </div>
                              <div className="rounded-xl bg-canvas border border-border p-2.5">
                                <div className="text-muted">Oracle USD Cap</div>
                                <div className="krest-numeric font-semibold text-ink mt-0.5">
                                  ${fmt(a.max_usd_per_tx_7dec)}
                                </div>
                              </div>
                            </div>

                            {/* 24h Utilization Bar */}
                            <div className="space-y-1.5">
                              <div className="flex justify-between text-xs text-muted krest-numeric">
                                <span>
                                  24h Spent: {fmt(a.spent_in_window)} /{" "}
                                  {fmt(a.daily_limit)}
                                </span>
                                <span>{a.tx_count} tx</span>
                              </div>
                              <div className="w-full h-2 rounded-full bg-secondary overflow-hidden">
                                <div
                                  className="h-full bg-accent transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2 pt-1">
                              <MagneticButton
                                size="sm"
                                variant={a.frozen ? "primary" : "danger"}
                                disabled={Boolean(busy)}
                                onClick={() =>
                                  run(
                                    a.frozen
                                      ? "Unfreeze agent"
                                      : "Freeze agent",
                                    () =>
                                      client!.setAgentFrozen({
                                        signer: wallet.signer,
                                        agentAddress: a.agent,
                                        frozen: !a.frozen,
                                      })
                                  )
                                }
                              >
                                {a.frozen
                                  ? "Unfreeze Agent"
                                  : "1-Click Kill Switch"}
                              </MagneticButton>
                              <MagneticButton
                                size="sm"
                                variant="secondary"
                                disabled={Boolean(busy)}
                                onClick={() =>
                                  run("Revoke agent", () =>
                                    client!.revokeAgent({
                                      signer: wallet.signer,
                                      agentAddress: a.agent,
                                    })
                                  )
                                }
                              >
                                Revoke Permanently
                              </MagneticButton>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-card border border-border p-6 text-center space-y-1">
                      <div className="text-sm font-semibold text-ink">
                        No AI agents registered yet
                      </div>
                      <p className="text-xs text-muted">
                        Create your first scoped agent key below and plug it
                        straight into Claude, Cursor, or Node.js.
                      </p>
                    </div>
                  )}

                  {/* Create Agent + Tabbed Integration Side-by-Side */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-6 rounded-2xl bg-card border border-border p-6 space-y-4">
                      <div className="space-y-0.5">
                        <h3 className="text-lg font-semibold krest-display text-ink">
                          Issue Scoped AI Agent Key
                        </h3>
                        <p className="text-xs text-muted">
                          Keys are generated 100% client-side; Krest never sees
                          the secret.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1 text-xs font-medium text-muted">
                          <span>Agent Label</span>
                          <input
                            className={INPUT_CLASS}
                            value={agentLabel}
                            onChange={(e) => setAgentLabel(e.target.value)}
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium text-muted">
                          <span>Oracle USD Cap / Tx</span>
                          <input
                            className={INPUT_CLASS}
                            type="number"
                            min="0"
                            step="0.5"
                            value={usdCap}
                            onChange={(e) => setUsdCap(e.target.value)}
                          />
                        </label>
                      </div>

                      <label className="block space-y-1 text-xs font-medium text-muted">
                        <span>Agent Public Key (G...)</span>
                        <div className="flex gap-2">
                          <input
                            className={INPUT_CLASS}
                            value={agentKey}
                            onChange={(e) => setAgentKey(e.target.value)}
                            placeholder="Paste existing G... key or click Generate"
                          />
                          <MagneticButton
                            size="sm"
                            variant="secondary"
                            onClick={generateAgent}
                            className="shrink-0"
                          >
                            Generate
                          </MagneticButton>
                        </div>
                      </label>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1 text-xs font-medium text-muted">
                          <span>Max Per Payment</span>
                          <input
                            className={INPUT_CLASS}
                            type="number"
                            min="0"
                            step="0.1"
                            value={maxPerTx}
                            onChange={(e) => setMaxPerTx(e.target.value)}
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium text-muted">
                          <span>Rolling 24h Limit</span>
                          <input
                            className={INPUT_CLASS}
                            type="number"
                            min="0"
                            step="0.1"
                            value={dailyLimit}
                            onChange={(e) => setDailyLimit(e.target.value)}
                          />
                        </label>
                      </div>

                      <label className="block space-y-1 text-xs font-medium text-muted">
                        <span>Approved Merchant Addresses (comma separated)</span>
                        <input
                          className={INPUT_CLASS}
                          value={merchants}
                          onChange={(e) => setMerchants(e.target.value)}
                        />
                      </label>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted mr-1">
                          Allowed Tokens:
                        </span>
                        <button
                          type="button"
                          onClick={() => setAllowXlm((v) => !v)}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                            allowXlm
                              ? "bg-ink text-canvas border-ink"
                              : "bg-canvas text-muted border-border"
                          }`}
                        >
                          {allowXlm ? "✓ XLM" : "XLM"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAllowUsdc((v) => !v)}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                            allowUsdc
                              ? "bg-ink text-canvas border-ink"
                              : "bg-canvas text-muted border-border"
                          }`}
                        >
                          {allowUsdc ? "✓ USDC" : "USDC"}
                        </button>
                      </div>

                      {generatedAgentSecret && (
                        <div className="rounded-xl bg-canvas border border-caution p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-caution">
                              Agent Secret Key (Save Once)
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText("agentSecret", generatedAgentSecret)
                              }
                              className="text-xs font-semibold text-accent hover:underline"
                            >
                              {copiedId === "agentSecret" ? "Copied!" : "Copy"}
                            </button>
                          </div>
                          <div className="text-xs font-mono break-all text-ink">
                            {generatedAgentSecret}
                          </div>
                        </div>
                      )}

                      <MagneticButton
                        onClick={doRegisterAgent}
                        disabled={Boolean(busy)}
                        className="w-full"
                      >
                        {busy?.startsWith("Register")
                          ? "Signing On-Chain..."
                          : "Register Agent Policy On-Chain"}
                      </MagneticButton>
                    </div>

                    {/* Tabbed Developer Integration Box */}
                    <div className="lg:col-span-6 rounded-2xl bg-card border border-border p-6 flex flex-col justify-between space-y-4">
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-lg font-semibold krest-display text-ink">
                              Connect Your AI Agent
                            </h3>
                            <p className="text-xs text-muted">
                              Published on npm as <code>krest-agent-pay</code>.
                            </p>
                          </div>
                          <div className="inline-flex rounded-xl bg-canvas border border-border p-1">
                            {(
                              [
                                { id: "mcp", label: "MCP" },
                                { id: "sdk", label: "SDK" },
                                { id: "cli", label: "CLI" },
                              ] as const
                            ).map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setSnippetTab(s.id)}
                                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                                  snippetTab === s.id
                                    ? "bg-accent text-white"
                                    : "text-muted hover:text-ink"
                                }`}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="relative">
                          <pre className="p-4 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto max-h-80">
                            {activeSnippet}
                          </pre>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                        <a
                          href="https://www.npmjs.com/package/krest-agent-pay"
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold text-accent hover:underline"
                        >
                          View krest-agent-pay on npm →
                        </a>
                        <MagneticButton
                          size="sm"
                          variant="secondary"
                          onClick={() => copyText("snippet", activeSnippet)}
                        >
                          {copiedId === "snippet"
                            ? "Copied Snippet!"
                            : `Copy ${snippetTab.toUpperCase()} Config`}
                        </MagneticButton>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: PROTOCOL 30 QUANTUM-SAFE PRINCIPAL GUARD */}
              {activeTab === "quantum" && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 rounded-2xl bg-card border border-border p-6 space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                          Stellar Protocol 30 · Native Host Verifier
                        </div>
                        <h3 className="text-lg font-semibold krest-display text-ink">
                          ML-DSA-44 Post-Quantum Principal Guard
                        </h3>
                      </div>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold text-white ${
                          pqEnabled ? "bg-settled" : "bg-muted"
                        }`}
                      >
                        {pqEnabled ? "ENABLED" : "OFF"}
                      </span>
                    </div>

                    <p className="text-sm text-muted leading-relaxed">
                      Once enabled, your 1,312-byte NIST FIPS 204{" "}
                      <strong>ML-DSA-44</strong> public key is stored on-chain.
                      Classical wallet signatures alone are rejected (`#18
                      PqGuardActive`) for locked principal — withdrawals require{" "}
                      <strong>both</strong> your Stellar wallet signature and a
                      2,420-byte post-quantum signature verified natively by
                      Soroban&apos;s Protocol 30 host.
                    </p>

                    {!pqEnabled ? (
                      <div className="space-y-3">
                        <div className="rounded-xl bg-canvas border border-border p-4 text-xs text-muted">
                          Clicking enable generates a fresh ML-DSA-44 keypair in
                          your browser and submits only the public key on-chain.
                          You must download/back up your secret key to unlock
                          principal later.
                        </div>
                        <MagneticButton
                          onClick={doEnablePq}
                          disabled={Boolean(busy)}
                        >
                          {busy === "Enable quantum-safe guard"
                            ? "Binding Public Key On-Chain..."
                            : "Enable Protocol 30 ML-DSA-44 Guard"}
                        </MagneticButton>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl bg-canvas border border-border p-3">
                            <div className="text-muted">Algorithm</div>
                            <div className="font-mono font-semibold text-ink mt-0.5">
                              ML-DSA-44 (FIPS 204)
                            </div>
                          </div>
                          <div className="rounded-xl bg-canvas border border-border p-3">
                            <div className="text-muted">
                              Anti-Replay Nonce
                            </div>
                            <div className="font-mono font-semibold text-ink mt-0.5">
                              #{pqNonce}
                            </div>
                          </div>
                        </div>

                        <label className="block space-y-1.5 text-xs text-muted">
                          <span>
                            ML-DSA-44 Secret Key (Hex) — Required to Disable
                            Guard
                          </span>
                          <textarea
                            className={`${INPUT_CLASS} h-24 break-all`}
                            placeholder="Paste your ML-DSA-44 secret key hex..."
                            value={pqSecretHex}
                            onChange={(e) => setPqSecretHex(e.target.value)}
                          />
                        </label>

                        <MagneticButton
                          variant="danger"
                          onClick={doDisablePq}
                          disabled={Boolean(busy)}
                        >
                          {busy === "Disable quantum-safe guard"
                            ? "Verifying PQ Signature..."
                            : "Disable Quantum Guard (PQ Signed)"}
                        </MagneticButton>
                      </div>
                    )}

                    {generatedPq && (
                      <div className="rounded-xl bg-canvas border border-caution p-4 space-y-3">
                        <div className="text-xs font-semibold text-caution">
                          Save Your ML-DSA-44 Secret Key Now (Shown Once, Local
                          Only)
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <MagneticButton
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              download(
                                "krest-ml-dsa-44-secret.txt",
                                generatedPq.secretHex
                              )
                            }
                          >
                            Download Backup (.txt)
                          </MagneticButton>
                          <MagneticButton
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              copyText("pqSecret", generatedPq.secretHex)
                            }
                          >
                            {copiedId === "pqSecret"
                              ? "Copied Hex!"
                              : "Copy Secret Hex"}
                          </MagneticButton>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 rounded-2xl bg-card border border-border p-6 space-y-4">
                    <h4 className="text-sm font-semibold krest-display text-ink">
                      What Gets Protected
                    </h4>
                    <ul className="space-y-3 text-xs text-muted">
                      <li className="flex items-start gap-2.5">
                        <span className="w-2 h-2 rounded-full bg-settled mt-1 shrink-0" />
                        <span>
                          <strong className="text-ink">Locked Principal:</strong>{" "}
                          Cannot be withdrawn with Ed25519 alone once guard is
                          active.
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-2 h-2 rounded-full bg-settled mt-1 shrink-0" />
                        <span>
                          <strong className="text-ink">Guard Tampering:</strong>{" "}
                          Disabling the guard also requires a valid ML-DSA-44
                          signature.
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-2 h-2 rounded-full bg-accent mt-1 shrink-0" />
                        <span>
                          <strong className="text-ink">
                            Agent Velocity Untouched:
                          </strong>{" "}
                          Spendable yield remains fast for autonomous x402
                          micro-payments.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              )}

              {/* TAB 4: YOUR AGENTS' ON-CHAIN PAYMENTS */}
              {activeTab === "payments" && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <p className="text-sm text-muted">
                      On-chain <code>PaymentReceipt</code>s settled from your
                      treasury.
                    </p>
                    <input
                      type="search"
                      value={receiptSearch}
                      onChange={(e) => setReceiptSearch(e.target.value)}
                      placeholder="Filter by ID, ref, or address..."
                      className="w-full sm:w-72 px-3.5 py-2 rounded-xl bg-card border border-border text-sm text-ink placeholder:text-muted focus:outline-none focus:border-accent"
                    />
                  </div>

                  {filteredReceipts.length === 0 ? (
                    <div className="rounded-2xl bg-card border border-border p-8 text-center space-y-1">
                      <div className="text-sm font-semibold text-ink">
                        No settled payments yet
                      </div>
                      <p className="text-xs text-muted">
                        Once one of your registered agents pays an x402 / MPP
                        API, the verified Soroban receipt appears here.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-card border border-border overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs uppercase tracking-wider text-muted">
                            <th className="py-3.5 px-4">ID</th>
                            <th className="py-3.5 px-4">Ref</th>
                            <th className="py-3.5 px-4">Amount</th>
                            <th className="py-3.5 px-4">Oracle USD</th>
                            <th className="py-3.5 px-4">Agent</th>
                            <th className="py-3.5 px-4">Merchant</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {filteredReceipts.map((r) => (
                            <tr
                              key={r.payment_id}
                              className="hover:bg-secondary/50 transition-colors"
                            >
                              <td className="py-3.5 px-4 font-mono font-semibold text-ink">
                                #{r.payment_id}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-ink">
                                {r.payment_ref}
                              </td>
                              <td className="py-3.5 px-4 krest-numeric font-semibold text-ink">
                                {fmt(r.amount)}{" "}
                                <span className="text-xs font-mono text-muted">
                                  {r.assetSymbol}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 krest-numeric text-muted">
                                {fmt14Usd(r.oracle_price_14dec)}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-xs text-muted">
                                {short(r.agent)}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-xs text-muted">
                                {short(r.merchant)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {/* ============================================================== */}
        {/* LIVE 2-PROVIDER ORACLE CONSENSUS (ALWAYS VISIBLE)               */}
        {/* ============================================================== */}
        <ScrollReveal>
          <section id="oracles" className="space-y-4 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  2-Provider On-Chain Oracle Consensus
                </h2>
                <p className="text-sm text-muted">
                  Reflector + RedStone SEP-40 Adapter medianized on-chain (
                  <code>
                    min_sources = {state?.oracle.config.min_sources ?? 2}
                  </code>
                  , max spread{" "}
                  {state?.oracle.config.max_deviation_bps ?? 250} bps).
                </p>
              </div>
              <span className="text-xs font-mono text-muted">
                Guard: {short(state?.contracts.oracleGuardId ?? "")}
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
                        ? `${asset.guarded.sources_used}/${
                            state?.oracle.config.min_sources ?? 2
                          } CONSENSUS`
                        : "—"}
                    </span>
                  </div>
                  <div className="text-2xl font-semibold krest-numeric text-ink">
                    {asset.guarded ? `$${asset.guarded.formattedUsd}` : "—"}
                  </div>
                  <div className="pt-2 border-t border-border flex items-center justify-between text-xs text-muted">
                    <span>On-Chain Spread</span>
                    <span className="font-mono text-ink">
                      {asset.guarded ? `${asset.guarded.spread_bps} bps` : "—"}
                    </span>
                  </div>
                </TiltCard>
              ))}
            </div>
          </section>
        </ScrollReveal>

        {/* FOOTER */}
        <footer className="rounded-2xl bg-card border border-border p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold krest-display text-ink">
                Built for Autonomous AI Agents on Stellar Protocol 30
              </div>
              <p className="text-xs text-muted">
                Install <code>krest-agent-pay</code> from npm or connect via{" "}
                <code>krest-mcp</code> in Claude Desktop, Cursor, or
                Antigravity.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="https://www.npmjs.com/package/krest-agent-pay"
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 rounded-xl bg-canvas border border-border text-xs font-mono text-ink hover:border-accent transition-colors"
              >
                npm: krest-agent-pay ↗
              </a>
              <Link
                href="/demo"
                className="px-3.5 py-2 rounded-xl bg-secondary text-xs font-semibold text-ink hover:border-accent transition-colors"
              >
                Open 1-Click Demo →
              </Link>
            </div>
          </div>

          <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              Krest · Titanium Orange Flat System · Stellar{" "}
              {state?.network ?? "testnet"}
            </span>
            <div className="flex flex-wrap items-center gap-4">
              {state?.contracts.agentVaultExplorerUrl && (
                <a
                  href={state.contracts.agentVaultExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  AgentVault v3 →
                </a>
              )}
              {xlmStrategyUrl && (
                <a
                  href={xlmStrategyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  DeFindex Blend v2 →
                </a>
              )}
              {state?.contracts.oracleGuardExplorerUrl && (
                <a
                  href={state.contracts.oracleGuardExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent"
                >
                  OracleGuard →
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
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
