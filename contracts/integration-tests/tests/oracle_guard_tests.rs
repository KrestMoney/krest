use oracle_guard::*;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger},
    Address, Env, Symbol, Vec,
};

#[contracttype]
#[derive(Clone)]
enum MockKey {
    Decimals,
    Price,
    Timestamp,
    HasPrice,
}

#[contract]
pub struct MockSep40Oracle;

#[contractimpl]
impl MockSep40Oracle {
    pub fn configure(env: Env, decimals: u32, price: i128, timestamp: u64, has_price: bool) {
        env.storage().instance().set(&MockKey::Decimals, &decimals);
        env.storage().instance().set(&MockKey::Price, &price);
        env.storage().instance().set(&MockKey::Timestamp, &timestamp);
        env.storage().instance().set(&MockKey::HasPrice, &has_price);
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&MockKey::Decimals)
            .unwrap_or(14)
    }

    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let has_price: bool = env
            .storage()
            .instance()
            .get(&MockKey::HasPrice)
            .unwrap_or(true);
        if !has_price {
            return None;
        }
        let price: i128 = env.storage().instance().get(&MockKey::Price).unwrap_or(0);
        let timestamp: u64 = env
            .storage()
            .instance()
            .get(&MockKey::Timestamp)
            .unwrap_or(0);
        Some(PriceData { price, timestamp })
    }
}

fn setup_guard(
    env: &Env,
    max_staleness_secs: u64,
    max_deviation_bps: u32,
    min_sources: u32,
) -> (Address, OracleGuardContractClient<'_>) {
    let admin = Address::generate(env);
    let contract_id = env.register(OracleGuardContract, ());
    let client = OracleGuardContractClient::new(env, &contract_id);
    client.initialize(&admin, &max_staleness_secs, &max_deviation_bps, &min_sources);
    (admin, client)
}

fn deploy_mock_feed(
    env: &Env,
    decimals: u32,
    price: i128,
    timestamp: u64,
    has_price: bool,
) -> Address {
    let id = env.register(MockSep40Oracle, ());
    let client = MockSep40OracleClient::new(env, &id);
    client.configure(&decimals, &price, &timestamp, &has_price);
    id
}

#[test]
fn test_mixed_decimal_median_three_feeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 600, 200, 2);

    let f1 = deploy_mock_feed(&env, 14, 108_000_000_000_000, 1_699_999_900, true);
    let f2 = deploy_mock_feed(&env, 8, 109_000_000, 1_699_999_950, true);
    let f3 = deploy_mock_feed(&env, 7, 10_850_000, 1_699_999_980, true);

    let feeds = Vec::from_array(&env, [f1, f2, f3]);
    guard.set_feeds(&feeds);

    let asset = Asset::Other(Symbol::new(&env, "EUR"));
    let res = guard.get_guarded_price(&asset);

    assert_eq!(res.price, 108_500_000_000_000);
    assert_eq!(res.decimals, 14);
    assert_eq!(res.sources_used, 3);
    assert_eq!(res.timestamp, 1_699_999_980);
    assert!(res.spread_bps <= 200);
}

#[test]
fn test_ignores_single_stale_feed_when_quorum_met() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 300, 200, 2);

    let fresh_1 = deploy_mock_feed(&env, 14, 10_000_000_000_000, 1_699_999_900, true);
    let fresh_2 = deploy_mock_feed(&env, 14, 10_020_000_000_000, 1_699_999_950, true);
    let stale_bad = deploy_mock_feed(&env, 14, 99_000_000_000_000, 1_699_999_500, true);

    guard.set_feeds(&Vec::from_array(&env, [fresh_1, fresh_2, stale_bad]));

    let res = guard.get_guarded_price(&Asset::Other(Symbol::new(&env, "XLM")));
    assert_eq!(res.sources_used, 2);
    assert_eq!(res.price, 10_010_000_000_000);
    assert_eq!(res.spread_bps, 19);
}

#[test]
fn test_rejects_insufficient_fresh_sources() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 300, 200, 2);

    let fresh = deploy_mock_feed(&env, 14, 10_000_000_000_000, 1_699_999_900, true);
    let stale = deploy_mock_feed(&env, 14, 10_000_000_000_000, 1_699_999_000, true);
    let missing = deploy_mock_feed(&env, 14, 0, 1_699_999_900, false);

    guard.set_feeds(&Vec::from_array(&env, [fresh, stale, missing]));

    let res = guard.try_get_guarded_price(&Asset::Other(Symbol::new(&env, "XLM")));
    assert_eq!(res, Err(Ok(OracleGuardError::InsufficientFreshSources)));
}

#[test]
fn test_rejects_excessive_price_deviation() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 600, 150, 2);

    let f1 = deploy_mock_feed(&env, 14, 100_000_000_000_000, 1_699_999_900, true);
    let f2 = deploy_mock_feed(&env, 14, 110_000_000_000_000, 1_699_999_920, true);

    guard.set_feeds(&Vec::from_array(&env, [f1, f2]));

    let res = guard.try_get_guarded_price(&Asset::Other(Symbol::new(&env, "USDC")));
    assert_eq!(res, Err(Ok(OracleGuardError::PriceDeviationExceeded)));
}

#[test]
fn test_rejects_zero_and_negative_prices() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 600, 200, 2);
    let zero_feed = deploy_mock_feed(&env, 14, 0, 1_699_999_900, true);
    let neg_feed = deploy_mock_feed(&env, 14, -500, 1_699_999_900, true);

    guard.set_feeds(&Vec::from_array(&env, [zero_feed, neg_feed]));

    let res = guard.try_get_guarded_price(&Asset::Other(Symbol::new(&env, "EUR")));
    assert_eq!(res, Err(Ok(OracleGuardError::InsufficientFreshSources)));
}

#[test]
fn test_usd_value_7dec_conversion() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 600, 200, 1);
    let f1 = deploy_mock_feed(&env, 14, 110_000_000_000_000, 1_699_999_950, true);
    guard.set_feeds(&Vec::from_array(&env, [f1]));

    let usd = guard.usd_value_7dec(&Asset::Other(Symbol::new(&env, "EUR")), &25_000_000, &7);
    assert_eq!(usd, 27_500_000);
}

#[test]
#[should_panic]
fn test_non_admin_cannot_set_feeds() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (_admin, guard) = setup_guard(&env, 600, 200, 1);
    let f1 = deploy_mock_feed(&env, 14, 100_000_000_000_000, 1_699_999_950, true);

    guard.set_feeds(&Vec::from_array(&env, [f1]));
}

#[contract]
pub struct MockRedStoneMultiFeed;

#[contractimpl]
impl MockRedStoneMultiFeed {
    pub fn read_price_data_for_feed(
        env: Env,
        feed_id: soroban_sdk::String,
    ) -> redstone_sep40_adapter::PriceData {
        let price_u128: u128 = if feed_id == soroban_sdk::String::from_str(&env, "XLM") {
            12_000_000
        } else if feed_id == soroban_sdk::String::from_str(&env, "USDC") {
            99_990_000
        } else {
            panic!("unsupported feed")
        };
        redstone_sep40_adapter::PriceData {
            package_timestamp: 1_699_999_920_000, // milliseconds
            price: soroban_sdk::U256::from_u128(&env, price_u128),
            write_timestamp: 1_699_999_930_000,
        }
    }
}

#[test]
fn test_redstone_sep40_adapter_two_provider_consensus_with_reflector() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let (admin, guard) = setup_guard(&env, 600, 250, 2);

    // Provider 1: Reflector (14 decimals): XLM = $0.1210
    let reflector_id = deploy_mock_feed(&env, 14, 12_100_000_000_000, 1_699_999_950, true);

    // Provider 2: RedStone Multi-Feed (8 decimals, ms timestamp): XLM = $0.1200 wrapped via adapter
    let redstone_raw = env.register(MockRedStoneMultiFeed, ());
    let adapter_id = env.register(redstone_sep40_adapter::RedStoneSep40Adapter, ());
    let adapter = redstone_sep40_adapter::RedStoneSep40AdapterClient::new(&env, &adapter_id);
    adapter.initialize(&admin, &redstone_raw, &8);

    guard.set_feeds(&Vec::from_array(&env, [reflector_id, adapter_id]));

    let res = guard.get_guarded_price(&Asset::Other(Symbol::new(&env, "XLM")));
    assert_eq!(res.sources_used, 2);
    assert_eq!(res.decimals, 14);
    assert_eq!(res.price, 12_050_000_000_000); // exact median of 0.1200 and 0.1210
    assert_eq!(res.spread_bps, 82); // 0.82% spread < 2.5% cap
}
