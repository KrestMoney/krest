"use client";

import { Keypair } from "@stellar/stellar-sdk";
import { keypairSigner, type TxSigner } from "@krest/agent-pay";

export type WalletProviderId = "varial" | "local";

export interface ConnectedWallet {
  provider: WalletProviderId;
  label: string;
  publicKey: string;
  signer: TxSigner;
}

const LOCAL_SECRET_STORAGE_KEY = "krest_local_testnet_secret";

function freighterErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (typeof err === "object" && "message" in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === "string" && m) return m;
  }
  return fallback;
}

/** Connects Varial (formerly Freighter) through the official @stellar/freighter-api. */
export async function connectVarialOrFreighter(): Promise<ConnectedWallet> {
  const freighter = await import("@stellar/freighter-api");
  const status = await freighter.isConnected();
  if (!status.isConnected) {
    throw new Error(
      "Varial / Freighter extension not detected. Install it, or use the Local Testnet Wallet."
    );
  }
  const access = await freighter.requestAccess();
  if (access.error || !access.address) {
    throw new Error(
      freighterErrorMessage(access.error, "Wallet access request was rejected.")
    );
  }
  const publicKey = access.address;
  return {
    provider: "varial",
    label: "Varial / Freighter",
    publicKey,
    signer: {
      publicKey,
      async signTransaction(xdrBase64: string, networkPassphrase: string) {
        const res = await freighter.signTransaction(xdrBase64, {
          address: publicKey,
          networkPassphrase,
        });
        if (res.error || !res.signedTxXdr) {
          throw new Error(
            freighterErrorMessage(
              res.error,
              "Transaction signing was cancelled in the wallet."
            )
          );
        }
        return res.signedTxXdr;
      },
    },
  };
}

/**
 * Browser-held Testnet wallet for visitors without an extension. The key is generated
 * locally, kept only in this tab's sessionStorage, and is never sent to any server.
 */
export function createOrLoadLocalTestnetWallet(): ConnectedWallet {
  let secret = window.sessionStorage.getItem(LOCAL_SECRET_STORAGE_KEY);
  if (!secret) {
    secret = Keypair.random().secret();
    window.sessionStorage.setItem(LOCAL_SECRET_STORAGE_KEY, secret);
  }
  const signer = keypairSigner(secret);
  return {
    provider: "local",
    label: "Local Testnet Wallet",
    publicKey: signer.publicKey,
    signer,
  };
}

export function clearLocalTestnetWallet(): void {
  if (typeof window !== "undefined") {
    window.sessionStorage.removeItem(LOCAL_SECRET_STORAGE_KEY);
  }
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(
    `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`
  );
  if (!res.ok) {
    throw new Error(`Friendbot returned HTTP ${res.status}.`);
  }
}

export interface WalletBalances {
  xlm: string;
  usdc: string;
  funded: boolean;
}

export async function fetchWalletBalances(
  horizonUrl: string,
  publicKey: string,
  usdcIssuerAddress: string
): Promise<WalletBalances> {
  try {
    const res = await fetch(`${horizonUrl}/accounts/${publicKey}`, {
      cache: "no-store",
    });
    if (res.status === 404) {
      return { xlm: "0.0000", usdc: "0.0000", funded: false };
    }
    if (!res.ok) {
      return { xlm: "—", usdc: "—", funded: false };
    }
    const data = (await res.json()) as {
      balances?: Array<{
        asset_type: string;
        asset_code?: string;
        asset_issuer?: string;
        balance: string;
      }>;
    };
    const balances = data.balances ?? [];
    const xlmEntry = balances.find((b) => b.asset_type === "native");
    const usdcEntry = balances.find(
      (b) => b.asset_code === "USDC" && b.asset_issuer === usdcIssuerAddress
    );
    return {
      xlm: xlmEntry ? Number(xlmEntry.balance).toFixed(4) : "0.0000",
      usdc: usdcEntry ? Number(usdcEntry.balance).toFixed(4) : "0.0000",
      funded: true,
    };
  } catch {
    return { xlm: "—", usdc: "—", funded: false };
  }
}
