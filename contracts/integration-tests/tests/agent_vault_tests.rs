use agent_vault::*;
use oracle_guard::{
    Asset as GuardAsset, OracleGuardContract, OracleGuardContractClient, PriceData,
};
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Symbol, Vec,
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

    vault.deposit(&token_id, &5_000_000_000, &true);
    vault.harvest_yield(&token_id, &100_000_000);

    vault.register_agent(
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

    let bal = h.vault.get_balances(&h.token_id);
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
        .withdraw_owner(&h.token_id, &h.owner, &100_000_000, &false);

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
    assert_eq!(h.vault.get_balances(&h.token_id).principal_locked, 5_000_000_000);
}

#[test]
fn test_kill_switch_freeze_and_vault_pause() {
    let h = setup(false);

    h.vault.set_agent_frozen(&h.agent, &true);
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

    h.vault.set_agent_frozen(&h.agent, &false);
    h.vault.set_paused(&true);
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
