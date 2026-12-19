"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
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
    config: { max_staleness_secs: number; max_deviation_bps: number; min_sources: number };
    assets: Array<{
      symbol: string;
      guarded: { sources_used: number; spread_bps: number; formattedUsd: string } | null;
    }>;
  };
  vault: {
    config: { paused: boolean; pqGuardEnabled: boolean; pqNonce: number };
    balancesByCurrency: { USDC: CurrencyBalances; XLM: CurrencyBalances };
    agents: AgentView[];
  };
  explorer: { receiptCount: number; receipts: ReceiptView[] };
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

function toStroops(input: string): bigint {
  const n = Number(input);
  if (!Number.isFinite(n) || n <= 0) throw new Error("Enter an amount greater than zero.");
  return BigInt(Math.round(n * 1e7));
}

function short(addr: string): string {
  return addr && addr.length > 14 ? `${addr.slice(0, 6)}...${addr.slice(-6)}` : addr;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/, "");
  if (clean.length === 0 || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error("The ML-DSA secret key must be a hex string.");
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

const inputClass =
  "w-full px-3 py-2 rounded-lg bg-canvas border border-border text-sm text-ink krest-numeric placeholder:text-muted focus:outline-none focus:border-accent";

export function TreasuryApp() {
  const [config, setConfig] = useState<KrestConfig | null>(null);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [state, setState] = useState<StateView | null>(null);
  const [walletBal, setWalletBal] = useState<WalletBalances | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [currency, setCurrency] = useState<Currency>("XLM");

  const [depositAmount, setDepositAmount] = useState("10");
  const [depositMode, setDepositMode] = useState<"principal" | "yield">("principal");
  const [withdrawAmount, setWithdrawAmount] = useState("1");
  const [withdrawFrom, setWithdrawFrom] = useState<"yield" | "principal">("yield");

  const [agentLabel, setAgentLabel] = useState("my_agent");
  const [agentKey, setAgentKey] = useState("");
  const [generatedAgentSecret, setGeneratedAgentSecret] = useState<string | null>(null);
  const [maxPerTx, setMaxPerTx] = useState("1");
  const [dailyLimit, setDailyLimit] = useState("5");
  const [usdCap, setUsdCap] = useState("5");
  const [merchants, setMerchants] = useState("");
  const [allowXlm, setAllowXlm] = useState(true);
  const [allowUsdc, setAllowUsdc] = useState(false);

  const [pqSecretHex, setPqSecretHex] = useState("");
  const [generatedPq, setGeneratedPq] = useState<{ secretHex: string; publicHex: string } | null>(
    null
  );

  const client = useMemo(() => (config ? new KrestVaultClient(config) : null), [config]);

  // Public network config (no secrets) so the browser can talk to Soroban directly.
  useEffect(() => {
    fetch("/api/config", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setConfig(d.config as KrestConfig);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  // Restore a local testnet wallet for this tab.
  useEffect(() => {
    if (window.sessionStorage.getItem("krest_wallet_provider") === "local") {
      setWallet(createOrLoadLocalTestnetWallet());
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!config) return;
    try {
      const url = wallet ? `/api/state?owner=${wallet.publicKey}` : "/api/state";
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to read Stellar state.");
      setState(data as StateView);
      setLoadError(null);
      if (wallet) {
        setWalletBal(
          await fetchWalletBalances(config.horizonUrl, wallet.publicKey, config.usdcIssuerAddress)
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

  const connectVarial = async () => {
    setBusy("connect");
    setNotice(null);
    try {
      const w = await connectVarialOrFreighter();
      window.sessionStorage.setItem("krest_wallet_provider", "varial");
      setWallet(w);
    } catch (err) {
      setNotice({ kind: "blocked", text: err instanceof Error ? err.message : String(err) });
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
    try {
      await fundWithFriendbot(wallet.publicKey);
      setNotice({ kind: "settled", text: "Wallet funded with free Testnet XLM." });
      await refresh();
    } catch (err) {
      setNotice({ kind: "blocked", text: err instanceof Error ? err.message : String(err) });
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
      setNotice({ kind: "settled", text: `${label} confirmed on Stellar Testnet.`, url: res.explorerUrl });
      await refresh();
    } catch (err) {
      setNotice({ kind: "blocked", text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };

  const tokenId = config ? (currency === "XLM" ? config.nativeXlmSacId : config.usdcSacId) : "";
  const balances = state?.vault.balancesByCurrency[currency] ?? null;
  const pqEnabled = state?.vault.config.pqGuardEnabled ?? false;
  const pqNonce = state?.vault.config.pqNonce ?? 0;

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
        throw new Error("Add at least one valid merchant address (G... or C...).");
      }
      const tokens: string[] = [];
      if (allowXlm) tokens.push(config!.nativeXlmSacId);
      if (allowUsdc) tokens.push(config!.usdcSacId);
      if (tokens.length === 0) throw new Error("Allow at least one token.");
      const label = agentLabel.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 32) || "agent";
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
      return client!.enablePqGuard({ signer: wallet!.signer, pqPublicKey: kp.publicKey });
    });

  const doDisablePq = () =>
    run("Disable quantum-safe guard", async () => {
      const sig = signPqDisable({
        secretKey: fromHex(pqSecretHex),
        vaultId: config!.agentVaultId,
        owner: wallet!.publicKey,
        nonce: pqNonce,
      });
      return client!.disablePqGuard({ signer: wallet!.signer, pqSignature: sig });
    });

  const walletSlot = wallet ? (
    <button
      type="button"
      onClick={disconnect}
      data-interactive="true"
      title="Disconnect wallet"
      className="px-3 py-1.5 rounded-xl text-xs font-mono font-medium bg-secondary text-ink border border-border hover:border-accent transition-colors"
    >
      {short(wallet.publicKey)}
    </button>
  ) : null;

  const integrationEnv = [
    "# Your agent's .env (the secret stays on your machine)",
    `KREST_AGENT_SECRET_KEY=${generatedAgentSecret ?? "<your agent secret key>"}`,
    "# Public Krest network config: copy the NEXT_PUBLIC_* lines from .env.example",
    `NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID=${config?.agentVaultId ?? ""}`,
  ].join("\n");

  const integrationCode = [
    'import { KrestVaultClient, loadKrestConfig, agentFetch } from "krest-agent-pay";',
    "",
    "const client = new KrestVaultClient(loadKrestConfig(process.env));",
    "// Handles HTTP 402, pays from YOUR treasury's spendable yield under YOUR rules, retries.",
    "const res = await agentFetch(url, {",
    "  client,",
    "  agentSecret: process.env.KREST_AGENT_SECRET_KEY!,",
    "});",
  ].join("\n");

  const integrationMcp = JSON.stringify(
    {
      mcpServers: {
        krest: {
          command: "npx",
          args: ["-y", "-p", "krest-agent-pay", "krest-mcp"],
          env: {
            NEXT_PUBLIC_STELLAR_NETWORK: config?.network ?? "testnet",
            NEXT_PUBLIC_STELLAR_RPC_URL: config?.rpcUrl ?? "",
            NEXT_PUBLIC_STELLAR_HORIZON_URL: config?.horizonUrl ?? "",
            NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID: config?.oracleGuardId ?? "",
            NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID:
              config?.redstoneSep40AdapterId ?? "",
            NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID: config?.agentVaultId ?? "",
            NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE:
              config?.reflectorCryptoOracle ?? "",
            NEXT_PUBLIC_REFLECTOR_FX_ORACLE: config?.reflectorFxOracle ?? "",
            NEXT_PUBLIC_REFLECTOR_DEX_ORACLE: config?.reflectorDexOracle ?? "",
            NEXT_PUBLIC_REDSTONE_ORACLE: config?.redstoneOracle ?? "",
            NEXT_PUBLIC_NATIVE_XLM_SAC_ID: config?.nativeXlmSacId ?? "",
            NEXT_PUBLIC_USDC_SAC_ID: config?.usdcSacId ?? "",
            NEXT_PUBLIC_USDC_ISSUER_ADDRESS: config?.usdcIssuerAddress ?? "",
            NEXT_PUBLIC_DEPLOYER_ADDRESS: wallet?.publicKey ?? "",
            NEXT_PUBLIC_DEMO_AGENT_ADDRESS:
              agentKey.trim() || config?.demoAgentAddress || "",
            NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS:
              config?.demoMerchantAddress ?? "",
            KREST_AGENT_SECRET_KEY:
              generatedAgentSecret ?? "<your agent secret key>",
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <Navbar
        network={state?.network ?? "testnet"}
        activeRoute="home"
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
        walletSlot={walletSlot}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-12">
        {loadError && (
          <div className="rounded-2xl bg-card border border-blocked p-4 text-sm text-blocked">
            {loadError}
          </div>
        )}

        {notice && (
          <div
            className={`rounded-2xl bg-card border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              notice.kind === "settled" ? "border-settled" : "border-blocked"
            }`}
          >
            <div className="flex items-center gap-3">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  notice.kind === "settled" ? "bg-settled" : "bg-blocked"
                }`}
              />
              <span className="text-sm font-medium text-ink break-words">{notice.text}</span>
            </div>
            {notice.url && (
              <a
                href={notice.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-accent hover:underline shrink-0"
              >
                View on Stellar Expert →
              </a>
            )}
          </div>
        )}

        {/* HERO / CONNECT */}
        <section id="overview" className="space-y-6 scroll-mt-24">
          <div className="space-y-3 max-w-3xl">
            <h1
              className="font-semibold krest-display leading-[1.08] text-ink"
              style={{ fontSize: "var(--krest-text-display)" }}
            >
              Give your AI agent a budget, not your keys.
            </h1>
            <p className="text-base text-muted leading-relaxed">
              Connect your Stellar wallet to open your own on-chain treasury. Lock your principal,
              fund a yield budget, and issue a scoped key to your agent. It can only spend that
              budget, only at merchants you approve, only while two independent oracles agree on
              the price.
            </p>
          </div>

          {!wallet ? (
            <div className="rounded-2xl bg-card border border-border p-5 sm:p-6 space-y-4 max-w-3xl">
              <div className="text-sm font-semibold krest-display text-ink">Connect a wallet</div>
              <div className="flex flex-wrap gap-3">
                <MagneticButton onClick={connectVarial} disabled={busy === "connect" || !config}>
                  {busy === "connect" ? "Connecting..." : "Connect Varial / Freighter"}
                </MagneticButton>
                <MagneticButton variant="secondary" onClick={connectLocal} disabled={!config}>
                  Use a Local Testnet Wallet
                </MagneticButton>
              </div>
              <p className="text-xs text-muted">
                Real funds are never touched: Krest runs on Stellar Testnet. The Local Testnet
                Wallet is generated in your browser tab only and is never sent to any server.
                Prefer a one-click tour? Open the{" "}
                <a className="text-accent hover:underline" href="/demo">
                  1-Click Demo
                </a>
                .
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-card border border-border p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-medium text-muted">{wallet.label}</div>
                <div className="text-sm font-mono text-ink break-all">{wallet.publicKey}</div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-xs krest-numeric">
                  {walletBal?.xlm ?? "…"} XLM
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-xs krest-numeric">
                  {walletBal?.usdc ?? "…"} USDC
                </span>
                {walletBal && !walletBal.funded && (
                  <MagneticButton size="sm" onClick={fundWallet} disabled={busy === "friendbot"}>
                    {busy === "friendbot" ? "Funding..." : "Get free Testnet XLM"}
                  </MagneticButton>
                )}
                <MagneticButton size="sm" variant="secondary" onClick={disconnect}>
                  Disconnect
                </MagneticButton>
              </div>
            </div>
          )}
        </section>

        {wallet && state && config && (
          <>
            {/* TREASURY */}
            <ScrollReveal>
              <section id="vault" className="space-y-5 scroll-mt-24">
                <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
                  <div>
                    <h2
                      className="font-semibold krest-display text-ink"
                      style={{ fontSize: "var(--krest-text-h2)" }}
                    >
                      Your treasury
                    </h2>
                    <p className="text-sm text-muted">
                      Isolated per wallet on-chain. Nobody, including Krest, can move your funds.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl bg-card border border-border p-1">
                      {(["XLM", "USDC"] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          data-interactive="true"
                          onClick={() => setCurrency(c)}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                            currency === c ? "bg-accent text-white" : "text-muted hover:text-ink"
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    <MagneticButton
                      size="sm"
                      variant={state.vault.config.paused ? "primary" : "danger"}
                      disabled={Boolean(busy)}
                      onClick={() =>
                        run(state.vault.config.paused ? "Unpause treasury" : "Pause treasury", () =>
                          client!.setVaultPaused({
                            signer: wallet.signer,
                            paused: !state.vault.config.paused,
                          })
                        )
                      }
                    >
                      {state.vault.config.paused ? "Unpause treasury" : "Emergency pause"}
                    </MagneticButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Locked principal</span>
                      {balances?.strategyId && (
                        <span className="px-2 py-0.5 rounded-full bg-settled text-white text-[10px] font-semibold">
                          DeFindex · Blend v2
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-semibold krest-numeric">
                      {fmt(balances?.principal_locked ?? "0")} {currency}
                    </div>
                    <p className="text-xs text-muted">
                      {balances?.strategyId ? (
                        <>
                          Auto-deployed in{" "}
                          <a
                            href={balances.strategyExplorerUrl ?? "#"}
                            target="_blank"
                            rel="noreferrer"
                            className="text-accent hover:underline"
                          >
                            DeFindex Blend v2
                          </a>{" "}
                          ({fmt(balances.deployed_in_strategy ?? "0")} {currency} live)
                        </>
                      ) : (
                        "Agents can never touch this."
                      )}
                    </p>
                  </TiltCard>
                  <TiltCard className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Spendable yield budget</span>
                      {balances?.strategyId && BigInt(balances.accrued_yield ?? "0") > 0n && (
                        <button
                          type="button"
                          onClick={doHarvestLiveYield}
                          disabled={Boolean(busy)}
                          className="px-2 py-0.5 rounded-full bg-accent text-white text-[10px] font-semibold hover:bg-accent-hover disabled:opacity-50"
                        >
                          Harvest +{fmt(balances.accrued_yield ?? "0")}
                        </button>
                      )}
                    </div>
                    <div className="text-2xl font-semibold krest-numeric">
                      {fmt(balances?.spendable_yield ?? "0")} {currency}
                    </div>
                    <p className="text-xs text-muted krest-numeric">
                      {balances?.strategyId
                        ? `Live accrued in DeFindex: +${balances.accrued_yield ?? "0"} stroops`
                        : "What your agents may spend."}
                    </p>
                  </TiltCard>
                  <TiltCard className="p-5 space-y-2">
                    <div className="text-xs font-medium text-muted">Status</div>
                    <div className="text-2xl font-semibold">
                      {state.vault.config.paused ? "Paused" : "Active"}
                    </div>
                    <p className="text-xs text-muted">
                      Quantum-safe guard: {pqEnabled ? "ON (ML-DSA)" : "off"}
                    </p>
                  </TiltCard>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-2xl bg-card border border-border p-5 space-y-3">
                    <div className="text-sm font-semibold krest-display">Fund your treasury</div>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.1"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        aria-label="Deposit amount"
                      />
                      <select
                        className={inputClass}
                        value={depositMode}
                        onChange={(e) => setDepositMode(e.target.value as "principal" | "yield")}
                        aria-label="Deposit as"
                      >
                        <option value="principal">Locked principal</option>
                        <option value="yield">Spendable yield</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <MagneticButton onClick={doDeposit} disabled={Boolean(busy)}>
                        {busy?.startsWith("Deposit") ? "Signing..." : `Deposit ${currency}`}
                      </MagneticButton>
                      {balances?.strategyId && (
                        <MagneticButton
                          variant="secondary"
                          onClick={doHarvestLiveYield}
                          disabled={Boolean(busy) || BigInt(balances.accrued_yield ?? "0") === 0n}
                        >
                          {busy?.startsWith("Harvest")
                            ? "Harvesting..."
                            : "Harvest DeFindex Yield"}
                        </MagneticButton>
                      )}
                    </div>
                    {currency === "XLM" && depositMode === "principal" && balances?.strategyId && (
                      <p className="text-xs text-muted">
                        Locked XLM principal automatically deploys into DeFindex (Blend v2 pool) to
                        earn live Stellar APY.
                      </p>
                    )}
                    {currency === "USDC" && (
                      <p className="text-xs text-muted">
                        USDC deposits need a USDC trustline and balance on this wallet.
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl bg-card border border-border p-5 space-y-3">
                    <div className="text-sm font-semibold krest-display">Withdraw to your wallet</div>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.1"
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value)}
                        aria-label="Withdraw amount"
                      />
                      <select
                        className={inputClass}
                        value={withdrawFrom}
                        onChange={(e) => setWithdrawFrom(e.target.value as "yield" | "principal")}
                        aria-label="Withdraw from"
                      >
                        <option value="yield">From spendable yield</option>
                        <option value="principal">From locked principal</option>
                      </select>
                    </div>
                    {withdrawFrom === "principal" && pqEnabled && (
                      <textarea
                        className={`${inputClass} h-20 break-all`}
                        placeholder="Paste your ML-DSA secret key (hex) to authorize this principal withdrawal"
                        value={pqSecretHex}
                        onChange={(e) => setPqSecretHex(e.target.value)}
                        aria-label="ML-DSA secret key"
                      />
                    )}
                    <MagneticButton variant="secondary" onClick={doWithdraw} disabled={Boolean(busy)}>
                      {busy?.includes("ithdraw") ? "Signing..." : `Withdraw ${currency}`}
                    </MagneticButton>
                  </div>
                </div>
              </section>
            </ScrollReveal>

            {/* AGENTS */}
            <ScrollReveal>
              <section id="agents" className="space-y-5 scroll-mt-24">
                <div>
                  <h2
                    className="font-semibold krest-display text-ink"
                    style={{ fontSize: "var(--krest-text-h2)" }}
                  >
                    Your AI agents
                  </h2>
                  <p className="text-sm text-muted">
                    Each agent gets its own key and hard on-chain limits. Freeze or revoke any time.
                  </p>
                </div>

                {state.vault.agents.length === 0 ? (
                  <div className="rounded-2xl bg-card border border-border p-5 text-sm text-muted">
                    No agents yet. Create your first one below.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {state.vault.agents.map((a) => (
                      <div
                        key={a.agent}
                        className="rounded-2xl bg-card border border-border p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base font-semibold krest-display truncate">
                              {a.label}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-semibold text-white ${
                                a.frozen ? "bg-blocked" : "bg-settled"
                              }`}
                            >
                              {a.frozen ? "FROZEN" : "ACTIVE"}
                            </span>
                          </div>
                        </div>
                        <div className="text-xs font-mono text-muted break-all">{a.agent}</div>
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div className="rounded-lg bg-canvas border border-border p-2">
                            <div className="text-muted">Per tx</div>
                            <div className="krest-numeric font-semibold">{fmt(a.max_per_tx)}</div>
                          </div>
                          <div className="rounded-lg bg-canvas border border-border p-2">
                            <div className="text-muted">24h</div>
                            <div className="krest-numeric font-semibold">
                              {fmt(a.spent_in_window)}/{fmt(a.daily_limit)}
                            </div>
                          </div>
                          <div className="rounded-lg bg-canvas border border-border p-2">
                            <div className="text-muted">USD cap</div>
                            <div className="krest-numeric font-semibold">
                              ${fmt(a.max_usd_per_tx_7dec)}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs text-muted">
                          {a.tx_count} payments · {a.allowed_merchants.length} approved merchant(s)
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <MagneticButton
                            size="sm"
                            variant={a.frozen ? "primary" : "danger"}
                            disabled={Boolean(busy)}
                            onClick={() =>
                              run(a.frozen ? "Unfreeze agent" : "Freeze agent", () =>
                                client!.setAgentFrozen({
                                  signer: wallet.signer,
                                  agentAddress: a.agent,
                                  frozen: !a.frozen,
                                })
                              )
                            }
                          >
                            {a.frozen ? "Unfreeze" : "Kill switch (freeze)"}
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
                            Revoke
                          </MagneticButton>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-2xl bg-card border border-border p-5 sm:p-6 space-y-4">
                  <div className="text-sm font-semibold krest-display">Create an agent</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Agent name</span>
                      <input
                        className={inputClass}
                        value={agentLabel}
                        onChange={(e) => setAgentLabel(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Agent public key (G...)</span>
                      <div className="flex gap-2">
                        <input
                          className={inputClass}
                          value={agentKey}
                          onChange={(e) => setAgentKey(e.target.value)}
                          placeholder="Paste or generate"
                        />
                        <MagneticButton size="sm" variant="secondary" onClick={generateAgent}>
                          Generate
                        </MagneticButton>
                      </div>
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Max per payment</span>
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.1"
                        value={maxPerTx}
                        onChange={(e) => setMaxPerTx(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Rolling 24h limit</span>
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.1"
                        value={dailyLimit}
                        onChange={(e) => setDailyLimit(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>USD cap per payment (oracle-checked)</span>
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.5"
                        value={usdCap}
                        onChange={(e) => setUsdCap(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium text-muted">
                      <span>Approved merchants (comma separated)</span>
                      <input
                        className={inputClass}
                        value={merchants}
                        onChange={(e) => setMerchants(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-ink">
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={allowXlm}
                        onChange={(e) => setAllowXlm(e.target.checked)}
                      />
                      Allow XLM
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={allowUsdc}
                        onChange={(e) => setAllowUsdc(e.target.checked)}
                      />
                      Allow USDC
                    </label>
                  </div>

                  {generatedAgentSecret && (
                    <div className="rounded-xl bg-canvas border border-caution p-4 space-y-2">
                      <div className="text-xs font-semibold text-caution">
                        Agent secret key. Shown once, generated in your browser, never sent anywhere.
                      </div>
                      <div className="text-xs font-mono break-all text-ink">
                        {generatedAgentSecret}
                      </div>
                      <MagneticButton
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          navigator.clipboard.writeText(generatedAgentSecret)
                        }
                      >
                        Copy secret
                      </MagneticButton>
                    </div>
                  )}

                  <MagneticButton onClick={doRegisterAgent} disabled={Boolean(busy)}>
                    {busy?.startsWith("Register") ? "Signing..." : "Register agent on-chain"}
                  </MagneticButton>
                </div>

                <div className="rounded-2xl bg-card border border-border p-5 sm:p-6 space-y-3">
                  <div className="text-sm font-semibold krest-display">
                    Plug it into your agent
                  </div>
                  <p className="text-xs text-muted">
                    Works with any Node.js agent (LangChain, CrewAI, OpenAI or Claude tool use).
                  </p>
                  <pre className="p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto">
                    {integrationEnv}
                  </pre>
                  <pre className="p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto">
                    {integrationCode}
                  </pre>
                  <div className="text-xs font-semibold text-ink pt-1">
                    Or connect directly via MCP (Claude Desktop, Cursor, Windsurf, Antigravity)
                  </div>
                  <pre className="p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto max-h-60">
                    {integrationMcp}
                  </pre>
                  <pre className="p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono text-ink overflow-x-auto">
                    npx -y -p krest-agent-pay krest-pay status {wallet.publicKey}
                  </pre>
                </div>
              </section>
            </ScrollReveal>

            {/* QUANTUM GUARD */}
            <ScrollReveal>
              <section id="quantum" className="space-y-5 scroll-mt-24">
                <div>
                  <h2
                    className="font-semibold krest-display text-ink"
                    style={{ fontSize: "var(--krest-text-h2)" }}
                  >
                    Quantum-safe principal guard
                  </h2>
                  <p className="text-sm text-muted">
                    Protocol 30 verifies ML-DSA-44 (FIPS 204) signatures natively on-chain. Once on,
                    locked principal only leaves with your wallet signature AND a valid
                    post-quantum signature. Disabling it needs one too.
                  </p>
                </div>
                <div className="rounded-2xl bg-card border border-border p-5 sm:p-6 space-y-4">
                  {!pqEnabled ? (
                    <>
                      <p className="text-sm text-muted">
                        Enabling generates an ML-DSA key pair in your browser and stores only the
                        public key on-chain. You must save the secret key: without it, principal
                        cannot be withdrawn while the guard is on.
                      </p>
                      <MagneticButton onClick={doEnablePq} disabled={Boolean(busy)}>
                        {busy === "Enable quantum-safe guard" ? "Signing..." : "Enable quantum-safe guard"}
                      </MagneticButton>
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-ink">
                        Guard is <strong>ON</strong> · signing nonce {pqNonce}.
                      </p>
                      <textarea
                        className={`${inputClass} h-20 break-all`}
                        placeholder="Paste your ML-DSA secret key (hex) to disable the guard"
                        value={pqSecretHex}
                        onChange={(e) => setPqSecretHex(e.target.value)}
                        aria-label="ML-DSA secret key"
                      />
                      <MagneticButton
                        variant="secondary"
                        onClick={doDisablePq}
                        disabled={Boolean(busy)}
                      >
                        Disable guard
                      </MagneticButton>
                    </>
                  )}
                  {generatedPq && (
                    <div className="rounded-xl bg-canvas border border-caution p-4 space-y-2">
                      <div className="text-xs font-semibold text-caution">
                        Save your ML-DSA secret key now. It is shown once and never leaves this
                        browser.
                      </div>
                      <MagneticButton
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          download("krest-ml-dsa-secret-key.txt", generatedPq.secretHex)
                        }
                      >
                        Download secret key
                      </MagneticButton>
                    </div>
                  )}
                </div>
              </section>
            </ScrollReveal>

            {/* RECEIPTS */}
            <ScrollReveal>
              <section id="explorer" className="space-y-4 scroll-mt-24">
                <h2
                  className="font-semibold krest-display text-ink"
                  style={{ fontSize: "var(--krest-text-h2)" }}
                >
                  Your agents' payments
                </h2>
                {state.explorer.receipts.length === 0 ? (
                  <div className="rounded-2xl bg-card border border-border p-5 text-sm text-muted">
                    No payments yet. Once your agent settles an x402 / MPP checkout it appears here.
                  </div>
                ) : (
                  <div className="rounded-2xl bg-card border border-border overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wider text-muted">
                          <th className="py-3 px-4">ID</th>
                          <th className="py-3 px-4">Ref</th>
                          <th className="py-3 px-4">Amount</th>
                          <th className="py-3 px-4">Agent</th>
                          <th className="py-3 px-4">Merchant</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {state.explorer.receipts.map((r) => (
                          <tr key={r.payment_id}>
                            <td className="py-3 px-4 font-mono font-semibold">#{r.payment_id}</td>
                            <td className="py-3 px-4 font-mono">{r.payment_ref}</td>
                            <td className="py-3 px-4 krest-numeric">
                              {fmt(r.amount)} {r.assetSymbol}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-muted">
                              {short(r.agent)}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-muted">
                              {short(r.merchant)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </ScrollReveal>
          </>
        )}

        {/* ORACLES (always visible) */}
        <ScrollReveal>
          <section id="oracles" className="space-y-4 scroll-mt-24">
            <div>
              <h2
                className="font-semibold krest-display text-ink"
                style={{ fontSize: "var(--krest-text-h2)" }}
              >
                Two-oracle price consensus
              </h2>
              <p className="text-sm text-muted">
                Every payment needs Reflector and RedStone to agree (
                <code>min_sources = {state?.oracle.config.min_sources ?? 2}</code>, max spread{" "}
                {state?.oracle.config.max_deviation_bps ?? 250} bps).
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(state?.oracle.assets ?? []).map((asset) => (
                <TiltCard key={asset.symbol} className="p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-semibold krest-display">
                      {asset.symbol} / USD
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-settled text-white text-xs font-semibold">
                      {asset.guarded
                        ? `${asset.guarded.sources_used}/${state?.oracle.config.min_sources ?? 2} CONSENSUS`
                        : "—"}
                    </span>
                  </div>
                  <div className="text-2xl font-semibold krest-numeric">
                    {asset.guarded ? `$${asset.guarded.formattedUsd}` : "—"}
                  </div>
                  <div className="text-xs text-muted krest-numeric">
                    {asset.guarded ? `${asset.guarded.spread_bps} bps spread` : "Awaiting quorum"}
                  </div>
                </TiltCard>
              ))}
            </div>
          </section>
        </ScrollReveal>
      </main>
    </div>
  );
}
