#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, Address,
    Env, String, Symbol, U256,
};

/// Standard SEP-40 Asset enum matching Reflector and OracleGuard.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Standard SEP-40 PriceData struct returned by `lastprice`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Exact RedStone Multi-Feed Adapter `PriceData` XDR layout on Stellar.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStoneMultiFeed {
    fn read_price_data_for_feed(env: Env, feed_id: String) -> PriceData;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AdapterError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidDecimals = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdapterConfig {
    pub admin: Address,
    pub redstone_contract: Address,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
}

#[contract]
pub struct RedStoneSep40Adapter;

#[contractimpl]
impl RedStoneSep40Adapter {
    /// Initialize the SEP-40 adapter pointing to a deployed RedStone Multi-Feed contract.
    pub fn initialize(
        env: Env,
        admin: Address,
        redstone_contract: Address,
        decimals: u32,
    ) -> Result<(), AdapterError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(AdapterError::AlreadyInitialized);
        }
        if decimals == 0 || decimals > 18 {
            return Err(AdapterError::InvalidDecimals);
        }
        let cfg = AdapterConfig {
            admin,
            redstone_contract,
            decimals,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(())
    }

    pub fn get_config(env: Env) -> Result<AdapterConfig, AdapterError> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(AdapterError::NotInitialized)
    }

    /// SEP-40 `decimals()` implementation.
    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get::<_, AdapterConfig>(&DataKey::Config)
            .map(|c| c.decimals)
            .unwrap_or(8)
    }

    /// SEP-40 `lastprice(Asset)` implementation backed live by RedStone Multi-Feed.
    pub fn lastprice(env: Env, asset: Asset) -> Option<Sep40PriceData> {
        let cfg: AdapterConfig = env.storage().instance().get(&DataKey::Config)?;
        let feed_id = map_asset_to_redstone_feed(&env, asset)?;
        let client = RedStoneClient::new(&env, &cfg.redstone_contract);

        match client.try_read_price_data_for_feed(&feed_id) {
            Ok(Ok(data)) => {
                let price = u256_to_positive_i128(&data.price)?;
                // RedStone stores timestamps in milliseconds; normalize to SEP-40 seconds.
                let timestamp = if data.package_timestamp > 1_000_000_000_000 {
                    data.package_timestamp / 1000
                } else {
                    data.package_timestamp
                };
                Some(Sep40PriceData { price, timestamp })
            }
            _ => None,
        }
    }
}

fn map_asset_to_redstone_feed(env: &Env, asset: Asset) -> Option<String> {
    match asset {
        Asset::Other(sym) => {
            if sym == symbol_short!("XLM") {
                Some(String::from_str(env, "XLM"))
            } else if sym == symbol_short!("USDC") {
                Some(String::from_str(env, "USDC"))
            } else if sym == symbol_short!("BTC") {
                Some(String::from_str(env, "BTC"))
            } else if sym == symbol_short!("ETH") {
                Some(String::from_str(env, "ETH"))
            } else if sym == symbol_short!("PYUSD") {
                Some(String::from_str(env, "PYUSD"))
            } else if sym == symbol_short!("USDT") {
                Some(String::from_str(env, "USDT"))
            } else if sym == symbol_short!("SOLVBTC") {
                Some(String::from_str(env, "SolvBTC"))
            } else {
                None
            }
        }
        Asset::Stellar(_) => None,
    }
}

fn u256_to_positive_i128(val: &U256) -> Option<i128> {
    let bytes = val.to_be_bytes();
    if bytes.len() != 32 {
        return None;
    }
    let mut arr = [0u8; 32];
    bytes.copy_into_slice(&mut arr);
    // Upper 16 bytes must be 0 and bit 127 of lower 16 bytes must be 0 for positive i128.
    for i in 0..16 {
        if arr[i] != 0 {
            return None;
        }
    }
    if (arr[16] & 0x80) != 0 {
        return None;
    }
    let mut low = [0u8; 16];
    low.copy_from_slice(&arr[16..32]);
    let n = i128::from_be_bytes(low);
    if n <= 0 {
        return None;
    }
    Some(n)
}
