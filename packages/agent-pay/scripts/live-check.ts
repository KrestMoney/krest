/**
 * Live Stellar Testnet proof of the two headline v2 features, using a brand-new throwaway wallet
 * (NOT the demo owner):
 *   1. Multi-user treasury: a fresh wallet funds and controls its own isolated treasury.
 *   2. Protocol 30 ML-DSA-44 guard: principal can only leave with a post-quantum signature that the
 *      Soroban host verifies natively.
 *
 * Usage:  npm run live-check -w krest-agent-pay
 * Needs only the public NEXT_PUBLIC_* values from the root .env. No secret from .env is used.
 */
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { loadKrestConfig } from "../src/config.js";
import { KrestVaultClient, keypairSigner } from "../src/stellar.js";
import { generatePqKeypair, signPqDisable, signPqWithdrawal } from "../src/pq.js";

function loadRootEnv(): void {
  for (const candidate of [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ]) {
    if (!fs.existsSync(candidate)) continue;
    for (const raw of fs.readFileSync(candidate, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = val;
    }
    return;
  }
}

function step(n: number, msg: string): void {
  console.log(`\n${n}) ${msg}`);
}

async function main(): Promise<void> {
  loadRootEnv();
  const config = loadKrestConfig(process.env);
  const client = new KrestVaultClient(config);

  const owner = Keypair.random();
  const signer = keypairSigner(owner.secret());
  console.log(`Throwaway Testnet owner: ${owner.publicKey()}`);

  step(1, "Funding the new wallet with Friendbot");
  const fb = await fetch(
    `https://friendbot.stellar.org/?addr=${encodeURIComponent(owner.publicKey())}`
  );
  if (!fb.ok) throw new Error(`Friendbot failed: HTTP ${fb.status}`);

  const principal = 20_0000000n; // 20 XLM
  step(2, "Depositing 20 XLM as LOCKED PRINCIPAL (auto-deploys into DeFindex -> Blend v2)");
  const dep = await client.deposit({
    signer,
    tokenId: config.nativeXlmSacId,
    amountStroops: principal,
    lockAsPrincipal: true,
  });
  console.log(`   tx ${dep.explorerUrl}`);
  const bal = await client.getVaultBalances(owner.publicKey(), config.nativeXlmSacId);
  console.log(
    `   principal_locked = ${bal.principal_locked} | deployed_in_defindex = ${bal.deployed_in_strategy} | accrued_yield = ${bal.accrued_yield}`
  );
  if (BigInt(bal.deployed_in_strategy) <= 0n) {
    throw new Error("Expected principal to be auto-deployed into DeFindex/Blend v2 strategy");
  }
  const actualPrincipal = BigInt(bal.principal_locked);
  const demoBal = await client.getVaultBalances(config.deployerAddress, config.nativeXlmSacId);
  console.log(`   (demo treasury untouched: principal_locked = ${demoBal.principal_locked})`);

  step(3, "Binding a post-quantum ML-DSA-44 key (Protocol 30 guard)");
  const pq = generatePqKeypair();
  const enable = await client.enablePqGuard({ signer, pqPublicKey: pq.publicKey });
  console.log(`   tx ${enable.explorerUrl}`);

  step(4, "Classical-key-only principal withdrawal must now be refused");
  try {
    await client.withdrawOwner({
      signer,
      tokenId: config.nativeXlmSacId,
      to: owner.publicKey(),
      amountStroops: 5_0000000n,
      fromPrincipal: true,
    });
    throw new Error("UNEXPECTED: classical withdrawal succeeded");
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (m.startsWith("UNEXPECTED")) throw err;
    console.log(`   refused as expected: ${m.split("\n")[0]}`);
  }

  step(5, "A forged post-quantum signature (wrong amount) must be rejected by the host");
  const nonce0 = (await client.getTreasury(owner.publicKey())).pq_nonce;
  const forged = signPqWithdrawal({
    secretKey: pq.secretKey,
    vaultId: config.agentVaultId,
    owner: owner.publicKey(),
    token: config.nativeXlmSacId,
    to: owner.publicKey(),
    amountStroops: 1n,
    nonce: nonce0,
  });
  try {
    await client.withdrawPrincipalPq({
      signer,
      tokenId: config.nativeXlmSacId,
      to: owner.publicKey(),
      amountStroops: 5_0000000n,
      pqSignature: forged,
    });
    throw new Error("UNEXPECTED: forged signature accepted");
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (m.startsWith("UNEXPECTED")) throw err;
    console.log(`   rejected as expected: ${m.split("\n")[0]}`);
  }

  step(6, "A valid ML-DSA-44 signature releases 5 XLM of principal (verified natively on-chain)");
  const amount = 5_0000000n;
  const good = signPqWithdrawal({
    secretKey: pq.secretKey,
    vaultId: config.agentVaultId,
    owner: owner.publicKey(),
    token: config.nativeXlmSacId,
    to: owner.publicKey(),
    amountStroops: amount,
    nonce: nonce0,
  });
  const wd = await client.withdrawPrincipalPq({
    signer,
    tokenId: config.nativeXlmSacId,
    to: owner.publicKey(),
    amountStroops: amount,
    pqSignature: good,
  });
  console.log(`   tx ${wd.explorerUrl}`);
  const after = await client.getVaultBalances(owner.publicKey(), config.nativeXlmSacId);
  const t = await client.getTreasury(owner.publicKey());
  console.log(
    `   principal_locked = ${after.principal_locked}, deployed_in_defindex = ${after.deployed_in_strategy}, pq_nonce = ${t.pq_nonce}`
  );
  if (after.principal_locked !== (actualPrincipal - amount).toString() || t.pq_nonce !== nonce0 + 1) {
    throw new Error("Unexpected balance or nonce after PQ withdrawal");
  }

  step(7, "Disabling the guard also requires a post-quantum signature");
  const disableSig = signPqDisable({
    secretKey: pq.secretKey,
    vaultId: config.agentVaultId,
    owner: owner.publicKey(),
    nonce: t.pq_nonce,
  });
  const dis = await client.disablePqGuard({ signer, pqSignature: disableSig });
  console.log(`   tx ${dis.explorerUrl}`);
  const final = await client.getTreasury(owner.publicKey());
  console.log(`   pq_guard_enabled = ${final.pq_guard_enabled}`);

  console.log("\nLIVE CHECK PASSED: multi-user treasury + Protocol 30 ML-DSA guard verified on Testnet.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
