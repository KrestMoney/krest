use agent_vault::*;
use oracle_guard::{
    Asset as GuardAsset, OracleGuardContract, OracleGuardContractClient, PriceData,
};
use ml_dsa::{ExpandedSigningKey, MlDsa44, Seed};
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Bytes, BytesN, Env, Symbol, Vec,
};

#[contracttype]
#[derive(Clone)]
enum MockOracleKey {
    Decimals,
    Price,
    Timestamp,
}

#[contract]
pub struct TestSep40Feed;

#[contractimpl]
impl TestSep40Feed {
    pub fn configure(env: Env, decimals: u32, price: i128, timestamp: u64) {
        env.storage().instance().set(&MockOracleKey::Decimals, &decimals);
        env.storage().instance().set(&MockOracleKey::Price, &price);
        env.storage()
            .instance()
            .set(&MockOracleKey::Timestamp, &timestamp);
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&MockOracleKey::Decimals)
            .unwrap_or(14)
    }

    pub fn lastprice(env: Env, _asset: GuardAsset) -> Option<PriceData> {
        let price: i128 = env.storage().instance().get(&MockOracleKey::Price).unwrap_or(0);
        let timestamp: u64 = env
            .storage()
            .instance()
            .get(&MockOracleKey::Timestamp)
            .unwrap_or(0);
        Some(PriceData { price, timestamp })
    }
}

struct Harness<'a> {
    env: Env,
    owner: Address,
    agent: Address,
    merchant: Address,
    rogue_merchant: Address,
    token_id: Address,
    token: TokenClient<'a>,
    feed_a: TestSep40FeedClient<'a>,
    feed_b: TestSep40FeedClient<'a>,
    vault: AgentVaultContractClient<'a>,
}

fn setup<'a>(require_oracle_guard: bool) -> Harness<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let rogue_merchant = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    StellarAssetClient::new(&env, &token_id).mint(&owner, &10_000_000_000);
    let token = TokenClient::new(&env, &token_id);

    let f1_id = env.register(TestSep40Feed, ());
    let f2_id = env.register(TestSep40Feed, ());
    let feed_a = TestSep40FeedClient::new(&env, &f1_id);
    let feed_b = TestSep40FeedClient::new(&env, &f2_id);
    feed_a.configure(&14, &110_000_000_000_000, &1_699_999_950);
    feed_b.configure(&14, &110_000_000_000_000, &1_699_999_960);

    let guard_id = env.register(OracleGuardContract, ());
    let guard = OracleGuardContractClient::new(&env, &guard_id);
    guard.initialize(&owner, &600, &200, &2);
    guard.set_feeds(&Vec::from_array(&env, [f1_id, f2_id]));

    let vault_id = env.register(AgentVaultContract, ());
    let vault = AgentVaultContractClient::new(&env, &vault_id);
    vault.initialize(&owner, &guard_id);

    vault.deposit(&owner, &token_id, &5_000_000_000, &true);
    vault.harvest_yield(&owner, &token_id, &100_000_000);

    vault.register_agent(
        &owner,
        &agent,
        &symbol_short!("research"),
        &25_000_000,
        &40_000_000,
        &Vec::from_array(&env, [merchant.clone()]),
        &Vec::from_array(&env, [token_id.clone()]),
        &require_oracle_guard,
        &30_000_000,
    );

    Harness {
        env,
        owner,
        agent,
        merchant,
        rogue_merchant,
        token_id,
        token,
        feed_a,
        feed_b,
        vault,
    }
}

#[test]
fn test_allowed_x402_payment_spends_yield_and_preserves_principal() {
    let h = setup(true);
    let receipt = h.vault.execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &10_000_000,
        &Some(Asset::Other(Symbol::new(&h.env, "EUR"))),
        &7,
        &symbol_short!("x402_01"),
    );

    assert_eq!(receipt.payment_id, 1);
    assert_eq!(receipt.amount, 10_000_000);
    assert_eq!(receipt.oracle_price_14dec, 110_000_000_000_000);
    assert_eq!(h.token.balance(&h.merchant), 10_000_000);

    let bal = h.vault.get_balances(&h.owner, &h.token_id);
    assert_eq!(bal.principal_locked, 5_000_000_000);
    assert_eq!(bal.spendable_yield, 90_000_000);
    assert_eq!(h.vault.get_receipt_count(), 1);
}

#[test]
fn test_blocks_per_tx_limit_exceeded() {
    let h = setup(false);
    let res = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &30_000_000,
        &None,
        &7,
        &symbol_short!("too_big"),
    );
    assert_eq!(res, Err(Ok(VaultError::ExceedsPerTxLimit)));
}

#[test]
fn test_blocks_daily_limit_and_resets_after_24h() {
    let h = setup(false);
    h.vault.execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &25_000_000,
        &None,
        &7,
        &symbol_short!("p1"),
    );
    h.vault.execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &15_000_000,
        &None,
        &7,
        &symbol_short!("p2"),
    );

    let blocked = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &1_000_000,
        &None,
        &7,
        &symbol_short!("p3"),
    );
    assert_eq!(blocked, Err(Ok(VaultError::ExceedsDailyLimit)));

    h.env.ledger().with_mut(|li| {
        li.timestamp += SECONDS_PER_DAY + 1;
    });
    let reset_ok = h.vault.execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &20_000_000,
        &None,
        &7,
        &symbol_short!("p4"),
    );
    assert_eq!(reset_ok.payment_id, 3);
}

#[test]
fn test_blocks_unapproved_merchant_and_token() {
    let h = setup(false);
    let bad_merchant = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.rogue_merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("rogue"),
    );
    assert_eq!(bad_merchant, Err(Ok(VaultError::MerchantNotAllowed)));

    let other_token = Address::generate(&h.env);
    let bad_token = h.vault.try_execute_agent_payment(
        &h.agent,
        &other_token,
        &h.merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("bad_tok"),
    );
    assert_eq!(bad_token, Err(Ok(VaultError::TokenNotAllowed)));
}

#[test]
fn test_blocks_when_oracle_deviates_or_usd_cap_exceeded() {
    let h = setup(true);

    h.feed_a.configure(&14, &150_000_000_000_000, &1_699_999_980);
    h.feed_b.configure(&14, &150_000_000_000_000, &1_699_999_980);
    let usd_cap = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &25_000_000,
        &Some(Asset::Other(Symbol::new(&h.env, "EUR"))),
        &7,
        &symbol_short!("usd_cap"),
    );
    assert_eq!(usd_cap, Err(Ok(VaultError::ExceedsUsdCap)));

    h.feed_a.configure(&14, &110_000_000_000_000, &1_699_999_980);
    h.feed_b.configure(&14, &140_000_000_000_000, &1_699_999_980);
    let oracle_fail = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &10_000_000,
        &Some(Asset::Other(Symbol::new(&h.env, "EUR"))),
        &7,
        &symbol_short!("bad_fx"),
    );
    assert_eq!(oracle_fail, Err(Ok(VaultError::OracleCheckFailed)));
}

#[test]
fn test_principal_cannot_be_spent_by_agent() {
    let h = setup(false);
    h.vault
        .withdraw_owner(&h.owner, &h.token_id, &h.owner, &100_000_000, &false);

    let res = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("no_yld"),
    );
    assert_eq!(res, Err(Ok(VaultError::InsufficientSpendableYield)));
    assert_eq!(h.vault.get_balances(&h.owner, &h.token_id).principal_locked, 5_000_000_000);
}

#[test]
fn test_kill_switch_freeze_and_vault_pause() {
    let h = setup(false);

    h.vault.set_agent_frozen(&h.owner, &h.agent, &true);
    let frozen_res = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("frozen"),
    );
    assert_eq!(frozen_res, Err(Ok(VaultError::AgentFrozen)));

    h.vault.set_agent_frozen(&h.owner, &h.agent, &false);
    h.vault.set_paused(&h.owner, &true);
    let paused_res = h.vault.try_execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("paused"),
    );
    assert_eq!(paused_res, Err(Ok(VaultError::VaultPaused)));
}


// ---------------------------------------------------------------------------
// Multi-user isolation
// ---------------------------------------------------------------------------

#[test]
fn test_two_owners_have_isolated_treasuries_and_agents() {
    let h = setup(false);

    let bob = Address::generate(&h.env);
    let bob_agent = Address::generate(&h.env);
    StellarAssetClient::new(&h.env, &h.token_id).mint(&bob, &1_000_000_000);

    h.vault.deposit(&bob, &h.token_id, &500_000_000, &true);
    h.vault.harvest_yield(&bob, &h.token_id, &8_000_000);
    h.vault.register_agent(
        &bob,
        &bob_agent,
        &symbol_short!("bobbot"),
        &25_000_000,
        &40_000_000,
        &Vec::from_array(&h.env, [h.merchant.clone()]),
        &Vec::from_array(&h.env, [h.token_id.clone()]),
        &false,
        &0,
    );

    // Each owner only ever sees their own balances.
    let alice_bal = h.vault.get_balances(&h.owner, &h.token_id);
    let bob_bal = h.vault.get_balances(&bob, &h.token_id);
    assert_eq!(alice_bal.principal_locked, 5_000_000_000);
    assert_eq!(alice_bal.spendable_yield, 100_000_000);
    assert_eq!(bob_bal.principal_locked, 500_000_000);
    assert_eq!(bob_bal.spendable_yield, 8_000_000);

    // Bob's agent can only draw on Bob's yield, never Alice's.
    let too_much = h.vault.try_execute_agent_payment(
        &bob_agent,
        &h.token_id,
        &h.merchant,
        &10_000_000,
        &None,
        &7,
        &symbol_short!("bob_big"),
    );
    assert_eq!(too_much, Err(Ok(VaultError::InsufficientSpendableYield)));

    let ok = h.vault.execute_agent_payment(
        &bob_agent,
        &h.token_id,
        &h.merchant,
        &5_000_000,
        &None,
        &7,
        &symbol_short!("bob_ok"),
    );
    assert_eq!(ok.owner, bob);
    assert_eq!(h.vault.get_balances(&bob, &h.token_id).spendable_yield, 3_000_000);
    assert_eq!(h.vault.get_balances(&h.owner, &h.token_id).spendable_yield, 100_000_000);

    // Bob pausing his treasury does not affect Alice's agent.
    h.vault.set_paused(&bob, &true);
    assert!(h.vault.get_treasury(&bob).paused);
    assert!(!h.vault.get_treasury(&h.owner).paused);
    let bob_blocked = h.vault.try_execute_agent_payment(
        &bob_agent,
        &h.token_id,
        &h.merchant,
        &1_000_000,
        &None,
        &7,
        &symbol_short!("bob_pz"),
    );
    assert_eq!(bob_blocked, Err(Ok(VaultError::VaultPaused)));
    let alice_ok = h.vault.execute_agent_payment(
        &h.agent,
        &h.token_id,
        &h.merchant,
        &1_000_000,
        &None,
        &7,
        &symbol_short!("alice_ok"),
    );
    assert_eq!(alice_ok.owner, h.owner);

    assert_eq!(h.vault.list_agents(&h.owner).len(), 1);
    assert_eq!(h.vault.list_agents(&bob).len(), 1);
}

#[test]
fn test_agent_key_cannot_be_hijacked_by_another_owner() {
    let h = setup(false);
    let mallory = Address::generate(&h.env);

    let steal = h.vault.try_register_agent(
        &mallory,
        &h.agent,
        &symbol_short!("steal"),
        &25_000_000,
        &40_000_000,
        &Vec::from_array(&h.env, [h.rogue_merchant.clone()]),
        &Vec::from_array(&h.env, [h.token_id.clone()]),
        &false,
        &0,
    );
    assert_eq!(steal, Err(Ok(VaultError::AgentOwnedByAnotherTreasury)));

    let freeze = h.vault.try_set_agent_frozen(&mallory, &h.agent, &true);
    assert_eq!(freeze, Err(Ok(VaultError::AgentNotFound)));
    let revoke = h.vault.try_revoke_agent(&mallory, &h.agent);
    assert_eq!(revoke, Err(Ok(VaultError::AgentNotFound)));

    assert_eq!(h.vault.get_agent_policy(&h.agent).owner, h.owner);
}

// ---------------------------------------------------------------------------
// Protocol 30 ML-DSA-44 post-quantum guard
// ---------------------------------------------------------------------------

fn pq_keypair() -> (ExpandedSigningKey<MlDsa44>, [u8; 1312]) {
    let seed: Seed = [7u8; 32].into();
    let sk = ExpandedSigningKey::<MlDsa44>::from_seed(&seed);
    let vk = sk.verifying_key().encode();
    let mut pk = [0u8; 1312];
    pk.copy_from_slice(vk.as_slice());
    (sk, pk)
}

fn strkey(addr: &Address) -> [u8; 56] {
    let s = addr.to_string();
    let mut b = [0u8; 56];
    s.copy_into_slice(&mut b);
    b
}

#[allow(clippy::too_many_arguments)]
fn pq_message(
    action: &[u8],
    vault: &Address,
    owner: &Address,
    token: &Address,
    to: &Address,
    amount: i128,
    nonce: u64,
) -> std::vec::Vec<u8> {
    let mut m = std::vec::Vec::new();
    m.extend_from_slice(action);
    m.extend_from_slice(&strkey(vault));
    m.extend_from_slice(&strkey(owner));
    m.extend_from_slice(&strkey(token));
    m.extend_from_slice(&strkey(to));
    m.extend_from_slice(&amount.to_be_bytes());
    m.extend_from_slice(&nonce.to_be_bytes());
    m
}

fn pq_sign(sk: &ExpandedSigningKey<MlDsa44>, message: &[u8]) -> [u8; 2420] {
    let sig = sk.sign_deterministic(message, &[]).unwrap().encode();
    let mut out = [0u8; 2420];
    out.copy_from_slice(sig.as_slice());
    out
}

#[test]
fn test_pq_guard_protects_principal_with_native_ml_dsa_verification() {
    let h = setup(false);
    let (sk, pk) = pq_keypair();

    h.vault
        .enable_pq_guard(&h.owner, &BytesN::from_array(&h.env, &pk));
    let view = h.vault.get_treasury(&h.owner);
    assert!(view.pq_guard_enabled);
    assert_eq!(view.pq_nonce, 0);

    // Classical-key-only principal withdrawal is refused once the guard is on.
    let classical = h.vault.try_withdraw_owner(
        &h.owner,
        &h.token_id,
        &h.owner,
        &1_000_000_000,
        &true,
    );
    assert_eq!(classical, Err(Ok(VaultError::PqGuardActive)));

    // Spendable yield is a hot balance and stays withdrawable with the owner key.
    h.vault
        .withdraw_owner(&h.owner, &h.token_id, &h.owner, &10_000_000, &false);

    let vault_addr = h.vault.address.clone();

    // A signature over a different amount is rejected by the host.
    let wrong_amount = pq_sign(
        &sk,
        &pq_message(
            b"KREST-PQ-WITHDRAW-V1",
            &vault_addr,
            &h.owner,
            &h.token_id,
            &h.owner,
            999,
            0,
        ),
    );
    assert!(h
        .vault
        .try_withdraw_principal_pq(
            &h.owner,
            &h.token_id,
            &h.owner,
            &1_000_000_000,
            &BytesN::from_array(&h.env, &wrong_amount),
        )
        .is_err());

    // A signature from a different post-quantum key is rejected.
    let other_seed: Seed = [9u8; 32].into();
    let other_sk = ExpandedSigningKey::<MlDsa44>::from_seed(&other_seed);
    let forged = pq_sign(
        &other_sk,
        &pq_message(
            b"KREST-PQ-WITHDRAW-V1",
            &vault_addr,
            &h.owner,
            &h.token_id,
            &h.owner,
            1_000_000_000,
            0,
        ),
    );
    assert!(h
        .vault
        .try_withdraw_principal_pq(
            &h.owner,
            &h.token_id,
            &h.owner,
            &1_000_000_000,
            &BytesN::from_array(&h.env, &forged),
        )
        .is_err());

    // The correct post-quantum signature releases the principal.
    let sig0 = pq_sign(
        &sk,
        &pq_message(
            b"KREST-PQ-WITHDRAW-V1",
            &vault_addr,
            &h.owner,
            &h.token_id,
            &h.owner,
            1_000_000_000,
            0,
        ),
    );
    let after = h.vault.withdraw_principal_pq(
        &h.owner,
        &h.token_id,
        &h.owner,
        &1_000_000_000,
        &BytesN::from_array(&h.env, &sig0),
    );
    assert_eq!(after.principal_locked, 4_000_000_000);
    assert_eq!(h.vault.get_treasury(&h.owner).pq_nonce, 1);

    // Replaying the same signature fails because the nonce advanced.
    assert!(h
        .vault
        .try_withdraw_principal_pq(
            &h.owner,
            &h.token_id,
            &h.owner,
            &1_000_000_000,
            &BytesN::from_array(&h.env, &sig0),
        )
        .is_err());
}

#[test]
fn test_pq_guard_cannot_be_disabled_without_pq_signature() {
    let h = setup(false);
    let (sk, pk) = pq_keypair();
    h.vault
        .enable_pq_guard(&h.owner, &BytesN::from_array(&h.env, &pk));

    let again = h
        .vault
        .try_enable_pq_guard(&h.owner, &BytesN::from_array(&h.env, &pk));
    assert_eq!(again, Err(Ok(VaultError::PqGuardAlreadyEnabled)));

    let zero_sig = BytesN::from_array(&h.env, &[0u8; 2420]);
    assert!(h.vault.try_disable_pq_guard(&h.owner, &zero_sig).is_err());
    assert!(h.vault.get_treasury(&h.owner).pq_guard_enabled);

    let sig = pq_sign(
        &sk,
        &pq_message(
            b"KREST-PQ-DISABLE-V1",
            &h.vault.address,
            &h.owner,
            &h.owner,
            &h.owner,
            0,
            0,
        ),
    );
    h.vault
        .disable_pq_guard(&h.owner, &BytesN::from_array(&h.env, &sig));
    let view = h.vault.get_treasury(&h.owner);
    assert!(!view.pq_guard_enabled);
    assert_eq!(view.pq_nonce, 1);

    // With the guard off, classical principal withdrawal works again.
    h.vault
        .withdraw_owner(&h.owner, &h.token_id, &h.owner, &1_000_000_000, &true);
    let _ = Bytes::new(&h.env);
}
