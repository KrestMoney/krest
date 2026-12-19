import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

/**
 * Post-quantum guard helpers (ML-DSA-44, FIPS 204) for the Krest AgentVault.
 *
 * The vault verifies these signatures natively with the Protocol 30 Soroban host
 * function `verify_sig_ml_dsa_44`. The message layout must match the contract exactly:
 *
 *   action | vault strkey | owner strkey | token strkey | to strkey | amount (i128 BE) | nonce (u64 BE)
 *
 * Every strkey is the 56-character ASCII G... / C... address.
 */

export const PQ_PUBLIC_KEY_BYTES = 1312;
export const PQ_SIGNATURE_BYTES = 2420;
export const PQ_ACTION_WITHDRAW = "KREST-PQ-WITHDRAW-V1";
export const PQ_ACTION_DISABLE = "KREST-PQ-DISABLE-V1";

export interface PqKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** Generates a fresh ML-DSA-44 keypair. The secret key never leaves the caller. */
export function generatePqKeypair(seed?: Uint8Array): PqKeypair {
  const kp = ml_dsa44.keygen(seed);
  return { publicKey: kp.publicKey, secretKey: kp.secretKey };
}

function strkeyBytes(address: string): Uint8Array {
  if (address.length !== 56) {
    throw new Error(
      `PQ messages only support 56-character G/C addresses, got "${address}".`
    );
  }
  return new TextEncoder().encode(address);
}

function bigEndian(value: bigint, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  let v = BigInt.asUintN(bytes * 8, value);
  for (let i = bytes - 1; i >= 0; i -= 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function buildPqMessage(params: {
  action: typeof PQ_ACTION_WITHDRAW | typeof PQ_ACTION_DISABLE;
  vaultId: string;
  owner: string;
  token: string;
  to: string;
  amountStroops: bigint;
  nonce: number | bigint;
}): Uint8Array {
  const parts = [
    new TextEncoder().encode(params.action),
    strkeyBytes(params.vaultId),
    strkeyBytes(params.owner),
    strkeyBytes(params.token),
    strkeyBytes(params.to),
    bigEndian(params.amountStroops, 16),
    bigEndian(BigInt(params.nonce), 8),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function signPqWithdrawal(params: {
  secretKey: Uint8Array;
  vaultId: string;
  owner: string;
  token: string;
  to: string;
  amountStroops: bigint;
  nonce: number | bigint;
}): Uint8Array {
  const message = buildPqMessage({ ...params, action: PQ_ACTION_WITHDRAW });
  return ml_dsa44.sign(message, params.secretKey);
}

export function signPqDisable(params: {
  secretKey: Uint8Array;
  vaultId: string;
  owner: string;
  nonce: number | bigint;
}): Uint8Array {
  const message = buildPqMessage({
    action: PQ_ACTION_DISABLE,
    vaultId: params.vaultId,
    owner: params.owner,
    token: params.owner,
    to: params.owner,
    amountStroops: 0n,
    nonce: params.nonce,
  });
  return ml_dsa44.sign(message, params.secretKey);
}

export function verifyPqSignature(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): boolean {
  return ml_dsa44.verify(signature, message, publicKey);
}
