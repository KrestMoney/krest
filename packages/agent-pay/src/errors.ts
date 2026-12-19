export const VAULT_ERRORS: Record<number, { name: string; description: string }> = {
  1: { name: "AlreadyInitialized", description: "Vault contract is already initialized." },
  2: { name: "NotInitialized", description: "Vault contract has not been initialized." },
  3: { name: "VaultPaused", description: "Global vault circuit breaker is paused by the owner." },
  4: { name: "AgentNotFound", description: "Agent key is not registered in this vault." },
  5: { name: "AgentFrozen", description: "Agent session key is frozen by the owner kill-switch." },
  6: { name: "InvalidAmount", description: "Payment amount must be strictly greater than zero." },
  7: { name: "InvalidPolicy", description: "Agent spending policy parameters are invalid." },
  8: { name: "TokenNotAllowed", description: "Token is not in the agent's allowlist." },
  9: { name: "MerchantNotAllowed", description: "Merchant address is not in the agent's allowlist." },
  10: { name: "ExceedsPerTxLimit", description: "Requested amount exceeds the agent's max_per_tx guardrail." },
  11: { name: "ExceedsDailyLimit", description: "Requested amount exceeds the rolling 24h daily_limit." },
  12: { name: "ExceedsUsdCap", description: "Oracle-verified USD value exceeds max_usd_per_tx_7dec." },
  13: { name: "OracleCheckFailed", description: "OracleGuard rejected the price feed (missing, stale, or high spread)." },
  14: { name: "InsufficientSpendableYield", description: "Spendable yield balance is insufficient (locked principal remains protected)." },
  15: { name: "InsufficientPrincipal", description: "Locked principal balance is insufficient for owner withdrawal." },
  16: { name: "Overflow", description: "Checked integer arithmetic overflow." },
  17: { name: "AgentOwnedByAnotherTreasury", description: "This agent key is already registered to another owner's treasury." },
  18: { name: "PqGuardActive", description: "Post-quantum ML-DSA guard is enabled. Locked principal requires withdraw_principal_pq." },
  19: { name: "PqGuardNotEnabled", description: "Post-quantum ML-DSA guard is not enabled for this treasury." },
  20: { name: "PqGuardAlreadyEnabled", description: "Post-quantum ML-DSA guard is already enabled for this treasury." },
  21: { name: "InvalidPqMessage", description: "Address could not be encoded into a 56-character strkey for ML-DSA signing." },
  22: { name: "InvalidStrategy", description: "Yield strategy contract is invalid or does not match the token asset." },
  23: { name: "StrategyNotConfigured", description: "No DeFindex yield strategy is configured for this token." },
  24: { name: "NoAccruedYield", description: "No unharvested yield has accrued in the DeFindex strategy yet." },
  25: { name: "StrategyLockedWithFunds", description: "Yield strategy cannot be changed while user principal is deployed." },
};

export const ORACLE_GUARD_ERRORS: Record<number, { name: string; description: string }> = {
  1: { name: "AlreadyInitialized", description: "OracleGuard is already initialized." },
  2: { name: "NotInitialized", description: "OracleGuard has not been initialized." },
  3: { name: "InvalidConfig", description: "OracleGuard configuration bounds are invalid." },
  4: { name: "InsufficientFeeds", description: "Configured feed count is below min_sources." },
  5: { name: "TooManyFeeds", description: "Configured feed count exceeds MAX_FEEDS (5)." },
  6: { name: "InsufficientFreshSources", description: "Too few fresh non-stale SEP-40 feeds responded." },
  7: { name: "PriceDeviationExceeded", description: "Oracle feed spread exceeded max_deviation_bps circuit breaker." },
  8: { name: "Overflow", description: "Checked fixed-point conversion overflow." },
  9: { name: "InvalidAmount", description: "Asset amount must be positive." },
};

export interface ParsedSorobanError {
  code: number | null;
  errorName: string;
  message: string;
  raw: string;
}

export function parseSorobanContractError(
  err: unknown,
  contractKind: "vault" | "oracle" = "vault"
): ParsedSorobanError {
  const raw = err instanceof Error ? err.message : String(err);
  const match = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match) {
    const code = Number(match[1]);
    const table = contractKind === "oracle" ? ORACLE_GUARD_ERRORS : VAULT_ERRORS;
    const entry = table[code];
    if (entry) {
      return {
        code,
        errorName: entry.name,
        message: `${entry.name} (#${code}): ${entry.description}`,
        raw,
      };
    }
    return {
      code,
      errorName: `ContractError#${code}`,
      message: `Soroban contract rejected transaction with error #${code}.`,
      raw,
    };
  }

  return {
    code: null,
    errorName: "SorobanExecutionError",
    message: raw,
    raw,
  };
}

export class KrestContractError extends Error {
  public readonly parsed: ParsedSorobanError;

  constructor(parsed: ParsedSorobanError) {
    super(parsed.message);
    this.name = "KrestContractError";
    this.parsed = parsed;
  }
}
