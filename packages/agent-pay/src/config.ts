import { Networks } from "@stellar/stellar-sdk";

export type StellarNetworkName = "testnet" | "mainnet";

export interface KrestConfig {
  network: StellarNetworkName;
  rpcUrl: string;
  horizonUrl: string;
  oracleGuardId: string;
  redstoneSep40AdapterId: string;
  agentVaultId: string;
  reflectorCryptoOracle: string;
  reflectorFxOracle: string;
  reflectorDexOracle: string;
  redstoneOracle: string;
  nativeXlmSacId: string;
  usdcSacId: string;
  usdcIssuerAddress: string;
  deployerAddress: string;
  demoAgentAddress: string;
  demoMerchantAddress: string;
}

function requireEnv(env: Record<string, string | undefined>, key: string): string {
  const val = env[key]?.trim();
  if (!val) {
    throw new Error(
      `Missing required environment variable "${key}". Check root .env or .env.example (no hardcodes or fallbacks allowed).`
    );
  }
  return val;
}

/**
 * Load strict Stellar & Krest contract configuration from environment variables.
 * Throws immediately if any required variable is missing.
 */
export function loadKrestConfig(
  env: Record<string, string | undefined> = process.env
): KrestConfig {
  const rawNetwork = requireEnv(env, "NEXT_PUBLIC_STELLAR_NETWORK").toLowerCase();
  if (rawNetwork !== "testnet" && rawNetwork !== "mainnet") {
    throw new Error(
      `Invalid NEXT_PUBLIC_STELLAR_NETWORK="${rawNetwork}". Expected "testnet" or "mainnet".`
    );
  }

  return {
    network: rawNetwork,
    rpcUrl: requireEnv(env, "NEXT_PUBLIC_STELLAR_RPC_URL"),
    horizonUrl: requireEnv(env, "NEXT_PUBLIC_STELLAR_HORIZON_URL"),
    oracleGuardId: requireEnv(env, "NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID"),
    redstoneSep40AdapterId: requireEnv(env, "NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID"),
    agentVaultId: requireEnv(env, "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID"),
    reflectorCryptoOracle: requireEnv(env, "NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE"),
    reflectorFxOracle: requireEnv(env, "NEXT_PUBLIC_REFLECTOR_FX_ORACLE"),
    reflectorDexOracle: requireEnv(env, "NEXT_PUBLIC_REFLECTOR_DEX_ORACLE"),
    redstoneOracle: requireEnv(env, "NEXT_PUBLIC_REDSTONE_ORACLE"),
    nativeXlmSacId: requireEnv(env, "NEXT_PUBLIC_NATIVE_XLM_SAC_ID"),
    usdcSacId: requireEnv(env, "NEXT_PUBLIC_USDC_SAC_ID"),
    usdcIssuerAddress: requireEnv(env, "NEXT_PUBLIC_USDC_ISSUER_ADDRESS"),
    deployerAddress: requireEnv(env, "NEXT_PUBLIC_DEPLOYER_ADDRESS"),
    demoAgentAddress: requireEnv(env, "NEXT_PUBLIC_DEMO_AGENT_ADDRESS"),
    demoMerchantAddress: requireEnv(env, "NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS"),
  };
}

export function getNetworkPassphrase(network: StellarNetworkName): string {
  return network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
}

export function getStellarExpertTxUrl(network: StellarNetworkName, txHash: string): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/tx/${txHash}`;
}

export function getStellarExpertContractUrl(
  network: StellarNetworkName,
  contractId: string
): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/contract/${contractId}`;
}

export function getStellarLabContractUrl(
  network: StellarNetworkName,
  contractId: string
): string {
  return `https://lab.stellar.org/r/${network}/contract/${contractId}`;
}
