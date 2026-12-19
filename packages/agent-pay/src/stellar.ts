import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  type KrestConfig,
  getNetworkPassphrase,
  getStellarExpertTxUrl,
} from "./config.js";
import { KrestContractError, parseSorobanContractError } from "./errors.js";

export interface GuardConfigView {
  admin: string;
  max_staleness_secs: number;
  max_deviation_bps: number;
  min_sources: number;
}

export interface GuardedPriceView {
  asset: string;
  price: string;
  decimals: number;
  timestamp: number;
  sources_used: number;
  spread_bps: number;
}

export interface RedstonePriceView {
  feedId: string;
  price: string;
  decimals: number;
  timestamp: number;
  writeTimestamp: number;
}

export interface VaultConfigView {
  admin: string;
  oracle_guard: string;
}

export interface TreasuryView {
  owner: string;
  paused: boolean;
  pq_guard_enabled: boolean;
  pq_nonce: number;
}

/**
 * Signs a prepared Soroban transaction. Implemented by a browser wallet
 * (Freighter / Varial, xBull, Lobstr, ...) or by a raw keypair on a server.
 */
export interface TxSigner {
  publicKey: string;
  signTransaction(xdrBase64: string, networkPassphrase: string): Promise<string>;
}

export function keypairSigner(secret: string): TxSigner {
  const kp = Keypair.fromSecret(secret);
  return {
    publicKey: kp.publicKey(),
    async signTransaction(xdrBase64, networkPassphrase) {
      const tx = TransactionBuilder.fromXDR(xdrBase64, networkPassphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

export interface VaultBalancesView {
  principal_locked: string;
  spendable_yield: string;
  accrued_yield: string;
  deployed_in_strategy: string;
  total_balance: string;
}

export interface AgentPolicyView {
  agent: string;
  owner: string;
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

export interface PaymentReceiptView {
  payment_id: number;
  owner: string;
  agent: string;
  merchant: string;
  token: string;
  amount: string;
  payment_ref: string;
  oracle_price_14dec: string;
  timestamp: number;
}

export interface AgentPaymentResult {
  txHash: string;
  explorerUrl: string;
  receipt: PaymentReceiptView;
}

export interface TxWriteResult {
  txHash: string;
  explorerUrl: string;
  returnValue: unknown;
}

function toNum(v: unknown): number {
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return v;
  return Number(v ?? 0);
}

function toStrInt(v: unknown): string {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") return Math.trunc(v).toString();
  return String(v ?? "0");
}

function sep40OtherAssetScVal(symbol: string): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Other"),
    xdr.ScVal.scvSymbol(symbol),
  ]);
}

export class KrestVaultClient {
  public readonly config: KrestConfig;
  public readonly server: rpc.Server;
  private readonly passphrase: string;

  constructor(config: KrestConfig) {
    this.config = config;
    this.server = new rpc.Server(config.rpcUrl);
    this.passphrase = getNetworkPassphrase(config.network);
  }

  private async simulateRead(
    contractId: string,
    method: string,
    args: xdr.ScVal[] = [],
    kind: "vault" | "oracle" = "vault"
  ): Promise<unknown> {
    const account = await this.server.getAccount(this.config.deployerAddress);
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(account, {
      fee: "100000",
      networkPassphrase: this.passphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new KrestContractError(parseSorobanContractError(sim.error, kind));
    }
    if (!sim.result?.retval) {
      return null;
    }
    return scValToNative(sim.result.retval);
  }

  private async invokeWrite(
    signer: TxSigner,
    contractId: string,
    method: string,
    args: xdr.ScVal[],
    kind: "vault" | "oracle" = "vault"
  ): Promise<TxWriteResult> {
    const account = await this.server.getAccount(signer.publicKey);
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(account, {
      fee: "1000000",
      networkPassphrase: this.passphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(60)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new KrestContractError(parseSorobanContractError(sim.error, kind));
    }

    const assembled = rpc.assembleTransaction(tx, sim).build();
    const signedXdr = await signer.signTransaction(
      assembled.toXDR(),
      this.passphrase
    );
    const signedTx = TransactionBuilder.fromXDR(signedXdr, this.passphrase);

    const sendRes = await this.server.sendTransaction(signedTx);
    if (sendRes.status === "ERROR") {
      throw new KrestContractError(
        parseSorobanContractError(
          JSON.stringify(sendRes.errorResult ?? sendRes),
          kind
        )
      );
    }

    const txHash = sendRes.hash;
    for (let i = 0; i < 30; i += 1) {
      const txRes = await this.server.getTransaction(txHash);
      if (txRes.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        const returnValue = txRes.returnValue
          ? scValToNative(txRes.returnValue)
          : null;
        return {
          txHash,
          explorerUrl: getStellarExpertTxUrl(this.config.network, txHash),
          returnValue,
        };
      }
      if (txRes.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new KrestContractError(
          parseSorobanContractError(JSON.stringify(txRes.resultXdr ?? txRes), kind)
        );
      }
      await new Promise((r) => setTimeout(r, 1000));
    }

    throw new Error(`Timed out waiting for Stellar transaction ${txHash}`);
  }

  async getOracleConfig(): Promise<GuardConfigView> {
    const raw = (await this.simulateRead(
      this.config.oracleGuardId,
      "get_config",
      [],
      "oracle"
    )) as Record<string, unknown>;
    return {
      admin: String(raw.admin),
      max_staleness_secs: toNum(raw.max_staleness_secs),
      max_deviation_bps: toNum(raw.max_deviation_bps),
      min_sources: toNum(raw.min_sources),
    };
  }

  async getOracleFeeds(): Promise<string[]> {
    const raw = (await this.simulateRead(
      this.config.oracleGuardId,
      "get_feeds",
      [],
      "oracle"
    )) as unknown[];
    return (raw ?? []).map(String);
  }

  async getGuardedPrice(assetSymbol: string): Promise<GuardedPriceView> {
    const raw = (await this.simulateRead(
      this.config.oracleGuardId,
      "get_guarded_price",
      [sep40OtherAssetScVal(assetSymbol)],
      "oracle"
    )) as Record<string, unknown>;
    return {
      asset: assetSymbol,
      price: toStrInt(raw.price),
      decimals: toNum(raw.decimals),
      timestamp: toNum(raw.timestamp),
      sources_used: toNum(raw.sources_used),
      spread_bps: toNum(raw.spread_bps),
    };
  }

  async getRedstonePrice(feedId: string): Promise<RedstonePriceView | null> {
    try {
      const raw = (await this.simulateRead(
        this.config.redstoneOracle,
        "read_price_data_for_feed",
        [nativeToScVal(feedId, { type: "string" })],
        "oracle"
      )) as Record<string, unknown> | null;
      if (!raw) return null;
      return {
        feedId,
        price: toStrInt(raw.price),
        decimals: 8,
        timestamp: Math.floor(toNum(raw.package_timestamp) / 1000),
        writeTimestamp: Math.floor(toNum(raw.write_timestamp) / 1000),
      };
    } catch {
      return null;
    }
  }

  async getVaultConfig(): Promise<VaultConfigView> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "get_config",
      [],
      "vault"
    )) as Record<string, unknown>;
    return {
      admin: String(raw.admin),
      oracle_guard: String(raw.oracle_guard),
    };
  }

  async getTreasury(owner: string): Promise<TreasuryView> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "get_treasury",
      [new Address(owner).toScVal()],
      "vault"
    )) as Record<string, unknown>;
    return {
      owner,
      paused: Boolean(raw.paused),
      pq_guard_enabled: Boolean(raw.pq_guard_enabled),
      pq_nonce: toNum(raw.pq_nonce),
    };
  }

  async getVaultBalances(
    owner: string,
    tokenId: string = this.config.nativeXlmSacId
  ): Promise<VaultBalancesView> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "get_balances",
      [new Address(owner).toScVal(), new Address(tokenId).toScVal()],
      "vault"
    )) as Record<string, unknown>;
    return {
      principal_locked: toStrInt(raw.principal_locked),
      spendable_yield: toStrInt(raw.spendable_yield),
      accrued_yield: toStrInt(raw.accrued_yield),
      deployed_in_strategy: toStrInt(raw.deployed_in_strategy),
      total_balance: toStrInt(raw.total_balance),
    };
  }

  async getYieldStrategy(tokenId: string): Promise<string | null> {
    const raw = await this.simulateRead(
      this.config.agentVaultId,
      "get_yield_strategy",
      [new Address(tokenId).toScVal()],
      "vault"
    );
    return raw ? String(raw) : null;
  }

  async listAgents(owner: string): Promise<string[]> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "list_agents",
      [new Address(owner).toScVal()],
      "vault"
    )) as unknown[];
    return (raw ?? []).map(String);
  }

  async getAgentPolicy(agentAddress: string): Promise<AgentPolicyView> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "get_agent_policy",
      [new Address(agentAddress).toScVal()],
      "vault"
    )) as Record<string, unknown>;
    return {
      agent: agentAddress,
      owner: String(raw.owner),
      label: String(raw.label),
      max_per_tx: toStrInt(raw.max_per_tx),
      daily_limit: toStrInt(raw.daily_limit),
      window_start: toNum(raw.window_start),
      spent_in_window: toStrInt(raw.spent_in_window),
      allowed_merchants: ((raw.allowed_merchants as unknown[]) ?? []).map(String),
      allowed_tokens: ((raw.allowed_tokens as unknown[]) ?? []).map(String),
      require_oracle_guard: Boolean(raw.require_oracle_guard),
      max_usd_per_tx_7dec: toStrInt(raw.max_usd_per_tx_7dec),
      frozen: Boolean(raw.frozen),
      total_spent: toStrInt(raw.total_spent),
      tx_count: toNum(raw.tx_count),
    };
  }

  async getReceiptCount(): Promise<number> {
    const raw = await this.simulateRead(
      this.config.agentVaultId,
      "get_receipt_count",
      [],
      "vault"
    );
    return toNum(raw);
  }

  async getReceipt(paymentId: number): Promise<PaymentReceiptView | null> {
    const raw = (await this.simulateRead(
      this.config.agentVaultId,
      "get_receipt",
      [nativeToScVal(paymentId, { type: "u64" })],
      "vault"
    )) as Record<string, unknown> | null;
    if (!raw) return null;
    return this.normalizeReceipt(raw);
  }

  async listReceipts(limit = 25): Promise<PaymentReceiptView[]> {
    const total = await this.getReceiptCount();
    if (total === 0) return [];
    const start = Math.max(1, total - limit + 1);
    const ids: number[] = [];
    for (let id = total; id >= start; id -= 1) {
      ids.push(id);
    }
    const items = await Promise.all(ids.map((id) => this.getReceipt(id)));
    return items.filter((item): item is PaymentReceiptView => item !== null);
  }

  private normalizeReceipt(raw: Record<string, unknown>): PaymentReceiptView {
    return {
      payment_id: toNum(raw.payment_id),
      owner: String(raw.owner),
      agent: String(raw.agent),
      merchant: String(raw.merchant),
      token: String(raw.token),
      amount: toStrInt(raw.amount),
      payment_ref: String(raw.payment_ref),
      oracle_price_14dec: toStrInt(raw.oracle_price_14dec),
      timestamp: toNum(raw.timestamp),
    };
  }

  async executeAgentPayment(params: {
    agentSecret: string;
    tokenId: string;
    merchant: string;
    amountStroops: bigint;
    oracleSymbol: string | null;
    assetDecimals: number;
    paymentRef: string;
  }): Promise<AgentPaymentResult> {
    const agentPub = Keypair.fromSecret(params.agentSecret).publicKey();
    const oracleScVal = params.oracleSymbol
      ? sep40OtherAssetScVal(params.oracleSymbol)
      : xdr.ScVal.scvVoid();

    const res = await this.invokeWrite(
      keypairSigner(params.agentSecret),
      this.config.agentVaultId,
      "execute_agent_payment",
      [
        new Address(agentPub).toScVal(),
        new Address(params.tokenId).toScVal(),
        new Address(params.merchant).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" }),
        oracleScVal,
        nativeToScVal(params.assetDecimals, { type: "u32" }),
        xdr.ScVal.scvSymbol(params.paymentRef),
      ],
      "vault"
    );

    const receipt = this.normalizeReceipt(res.returnValue as Record<string, unknown>);
    return {
      txHash: res.txHash,
      explorerUrl: res.explorerUrl,
      receipt,
    };
  }

  async setAgentFrozen(params: {
    signer: TxSigner;
    agentAddress: string;
    frozen: boolean;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "set_agent_frozen",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.agentAddress).toScVal(),
        nativeToScVal(params.frozen, { type: "bool" }),
      ],
      "vault"
    );
  }

  async setVaultPaused(params: {
    signer: TxSigner;
    paused: boolean;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "set_paused",
      [
        new Address(params.signer.publicKey).toScVal(),
        nativeToScVal(params.paused, { type: "bool" }),
      ],
      "vault"
    );
  }

  async deposit(params: {
    signer: TxSigner;
    tokenId: string;
    amountStroops: bigint;
    lockAsPrincipal: boolean;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "deposit",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.tokenId).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" }),
        nativeToScVal(params.lockAsPrincipal, { type: "bool" }),
      ],
      "vault"
    );
  }

  async harvestYield(params: {
    signer: TxSigner;
    tokenId: string;
    amountStroops: bigint;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "harvest_yield",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.tokenId).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" }),
      ],
      "vault"
    );
  }

  async harvestStrategyYield(params: {
    signer: TxSigner;
    tokenId: string;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "harvest_strategy_yield",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.tokenId).toScVal(),
      ],
      "vault"
    );
  }

  async withdrawOwner(params: {
    signer: TxSigner;
    tokenId: string;
    to: string;
    amountStroops: bigint;
    fromPrincipal: boolean;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "withdraw_owner",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.tokenId).toScVal(),
        new Address(params.to).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" }),
        nativeToScVal(params.fromPrincipal, { type: "bool" }),
      ],
      "vault"
    );
  }

  async enablePqGuard(params: {
    signer: TxSigner;
    pqPublicKey: Uint8Array;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "enable_pq_guard",
      [
        new Address(params.signer.publicKey).toScVal(),
        xdr.ScVal.scvBytes(Buffer.from(params.pqPublicKey)),
      ],
      "vault"
    );
  }

  async disablePqGuard(params: {
    signer: TxSigner;
    pqSignature: Uint8Array;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "disable_pq_guard",
      [
        new Address(params.signer.publicKey).toScVal(),
        xdr.ScVal.scvBytes(Buffer.from(params.pqSignature)),
      ],
      "vault"
    );
  }

  async withdrawPrincipalPq(params: {
    signer: TxSigner;
    tokenId: string;
    to: string;
    amountStroops: bigint;
    pqSignature: Uint8Array;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "withdraw_principal_pq",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.tokenId).toScVal(),
        new Address(params.to).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" }),
        xdr.ScVal.scvBytes(Buffer.from(params.pqSignature)),
      ],
      "vault"
    );
  }

  async registerAgent(params: {
    signer: TxSigner;
    agentAddress: string;
    label: string;
    maxPerTx: bigint;
    dailyLimit: bigint;
    allowedMerchants: string[];
    allowedTokens: string[];
    requireOracleGuard: boolean;
    maxUsdPerTx7Dec: bigint;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "register_agent",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.agentAddress).toScVal(),
        xdr.ScVal.scvSymbol(params.label),
        nativeToScVal(params.maxPerTx, { type: "i128" }),
        nativeToScVal(params.dailyLimit, { type: "i128" }),
        xdr.ScVal.scvVec(
          params.allowedMerchants.map((m) => new Address(m).toScVal())
        ),
        xdr.ScVal.scvVec(
          params.allowedTokens.map((t) => new Address(t).toScVal())
        ),
        nativeToScVal(params.requireOracleGuard, { type: "bool" }),
        nativeToScVal(params.maxUsdPerTx7Dec, { type: "i128" }),
      ],
      "vault"
    );
  }

  async revokeAgent(params: {
    signer: TxSigner;
    agentAddress: string;
  }): Promise<TxWriteResult> {
    return this.invokeWrite(
      params.signer,
      this.config.agentVaultId,
      "revoke_agent",
      [
        new Address(params.signer.publicKey).toScVal(),
        new Address(params.agentAddress).toScVal(),
      ],
      "vault"
    );
  }

  /**
   * Server-side verifier for paid x402 / MPP APIs:
   * Fetches the transaction on Stellar RPC, confirms SUCCESS, and validates
   * the returned PaymentReceipt against merchant, token, and minimum amount.
   */
  async verifyAgentPaymentTx(
    txHash: string,
    expected: {
      merchant: string;
      token: string;
      minAmountStroops: bigint;
    }
  ): Promise<PaymentReceiptView> {
    const txRes = await this.server.getTransaction(txHash);
    if (txRes.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Stellar transaction ${txHash} is not settled (status: ${txRes.status}).`);
    }
    if (!txRes.returnValue) {
      throw new Error(`Transaction ${txHash} did not return a PaymentReceipt.`);
    }

    const receipt = this.normalizeReceipt(
      scValToNative(txRes.returnValue) as Record<string, unknown>
    );
    if (receipt.merchant !== expected.merchant) {
      throw new Error(
        `Receipt merchant mismatch: expected ${expected.merchant}, got ${receipt.merchant}.`
      );
    }
    if (receipt.token !== expected.token) {
      throw new Error(
        `Receipt token mismatch: expected ${expected.token}, got ${receipt.token}.`
      );
    }
    if (BigInt(receipt.amount) < expected.minAmountStroops) {
      throw new Error(
        `Receipt amount too low: expected >= ${expected.minAmountStroops}, got ${receipt.amount}.`
      );
    }
    return receipt;
  }
}
