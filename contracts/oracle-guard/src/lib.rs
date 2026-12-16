#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, Env, Symbol, Vec,
};

pub const CANONICAL_DECIMALS: u32 = 14;
pub const MAX_FEEDS: u32 = 5;
pub const FUTURE_SKEW_TOLERANCE_SECS: u64 = 60;

/// Standard SEP-40 Asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Standard SEP-40 PriceData struct.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Client interface for any SEP-40 compliant oracle (Reflector, RedStone, etc.).
#[contractclient(name = "Sep40Client")]
pub trait Sep40Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleGuardError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidConfig = 3,
    InsufficientFeeds = 4,
    TooManyFeeds = 5,
    InsufficientFreshSources = 6,
    PriceDeviationExceeded = 7,
    Overflow = 8,
    InvalidAmount = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub admin: Address,
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
    pub min_sources: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub sources_used: u32,
    pub spread_bps: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Feeds,
}

#[contract]
pub struct OracleGuardContract;

#[contractimpl]
impl OracleGuardContract {
    /// Initialize the multi-oracle guard with explicit policy bounds (no hardcoded defaults).
    pub fn initialize(
        env: Env,
        admin: Address,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
        min_sources: u32,
    ) -> Result<(), OracleGuardError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(OracleGuardError::AlreadyInitialized);
        }
        validate_config(max_staleness_secs, max_deviation_bps, min_sources)?;

        let cfg = GuardConfig {
            admin,
            max_staleness_secs,
            max_deviation_bps,
            min_sources,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        let empty_feeds: Vec<Address> = Vec::new(&env);
        env.storage().instance().set(&DataKey::Feeds, &empty_feeds);
        Ok(())
    }

    /// Replace the configured list of SEP-40 oracle feed contract addresses.
    pub fn set_feeds(env: Env, feeds: Vec<Address>) -> Result<(), OracleGuardError> {
        let cfg = read_config(&env)?;
        cfg.admin.require_auth();

        if feeds.is_empty() || feeds.len() < cfg.min_sources {
            return Err(OracleGuardError::InsufficientFeeds);
        }
        if feeds.len() > MAX_FEEDS {
            return Err(OracleGuardError::TooManyFeeds);
        }

        env.storage().instance().set(&DataKey::Feeds, &feeds);
        Ok(())
    }

    /// Update staleness, deviation, or quorum bounds.
    pub fn update_config(
        env: Env,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
        min_sources: u32,
    ) -> Result<(), OracleGuardError> {
        let mut cfg = read_config(&env)?;
        cfg.admin.require_auth();
        validate_config(max_staleness_secs, max_deviation_bps, min_sources)?;

        let feeds: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Feeds)
            .unwrap_or_else(|| Vec::new(&env));
        if !feeds.is_empty() && feeds.len() < min_sources {
            return Err(OracleGuardError::InsufficientFeeds);
        }

        cfg.max_staleness_secs = max_staleness_secs;
        cfg.max_deviation_bps = max_deviation_bps;
        cfg.min_sources = min_sources;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(())
    }

    /// Return current guard configuration.
    pub fn get_config(env: Env) -> Result<GuardConfig, OracleGuardError> {
        read_config(&env)
    }

    /// Return configured SEP-40 feed addresses.
    pub fn get_feeds(env: Env) -> Result<Vec<Address>, OracleGuardError> {
        let _ = read_config(&env)?;
        Ok(env
            .storage()
            .instance()
            .get(&DataKey::Feeds)
            .unwrap_or_else(|| Vec::new(&env)))
    }

    /// Read all configured SEP-40 feeds, discard stale/invalid/reverting feeds,
    /// enforce quorum and deviation circuit-breaker, and return the canonical 14-dec median.
    pub fn get_guarded_price(env: Env, asset: Asset) -> Result<GuardedPrice, OracleGuardError> {
        let cfg = read_config(&env)?;
        let feeds: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Feeds)
            .ok_or(OracleGuardError::InsufficientFeeds)?;

        if feeds.len() < cfg.min_sources {
            return Err(OracleGuardError::InsufficientFeeds);
        }

        let now = env.ledger().timestamp();
        let mut normalized: Vec<i128> = Vec::new(&env);
        let mut newest_ts: u64 = 0;

        for feed_addr in feeds.iter() {
            let client = Sep40Client::new(&env, &feed_addr);
            if let (Ok(Ok(decimals)), Ok(Ok(Some(data)))) =
                (client.try_decimals(), client.try_lastprice(&asset))
            {
                if data.price <= 0 {
                    continue;
                }
                if data.timestamp > now.saturating_add(FUTURE_SKEW_TOLERANCE_SECS) {
                    continue;
                }
                if now.saturating_sub(data.timestamp) > cfg.max_staleness_secs {
                    continue;
                }

                if let Ok(scaled) = normalize_to_canonical(data.price, decimals) {
                    normalized.push_back(scaled);
                    if data.timestamp > newest_ts {
                        newest_ts = data.timestamp;
                    }
                }
            }
        }

        let count = normalized.len();
        if count < cfg.min_sources {
            return Err(OracleGuardError::InsufficientFreshSources);
        }

        sort_i128_vec(&mut normalized);

        let median = if count % 2 == 1 {
            normalized.get(count / 2).ok_or(OracleGuardError::Overflow)?
        } else {
            let left = normalized
                .get(count / 2 - 1)
                .ok_or(OracleGuardError::Overflow)?;
            let right = normalized.get(count / 2).ok_or(OracleGuardError::Overflow)?;
            left.checked_add(right)
                .ok_or(OracleGuardError::Overflow)?
                / 2
        };

        if median <= 0 {
            return Err(OracleGuardError::Overflow);
        }

        let min_p = normalized.get(0).ok_or(OracleGuardError::Overflow)?;
        let max_p = normalized.get(count - 1).ok_or(OracleGuardError::Overflow)?;
        let spread_num = max_p
            .checked_sub(min_p)
            .ok_or(OracleGuardError::Overflow)?
            .checked_mul(10_000)
            .ok_or(OracleGuardError::Overflow)?;
        let spread_i128 = spread_num / median;
        let spread_bps: u32 = spread_i128
            .try_into()
            .map_err(|_| OracleGuardError::Overflow)?;

        if spread_bps > cfg.max_deviation_bps {
            return Err(OracleGuardError::PriceDeviationExceeded);
        }

        Ok(GuardedPrice {
            price: median,
            decimals: CANONICAL_DECIMALS,
            timestamp: newest_ts,
            sources_used: count,
            spread_bps,
        })
    }

    /// Convert an asset amount (with `asset_decimals`) into 7-decimal USD using the guarded median price.
    pub fn usd_value_7dec(
        env: Env,
        asset: Asset,
        asset_amount: i128,
        asset_decimals: u32,
    ) -> Result<i128, OracleGuardError> {
        if asset_amount <= 0 {
            return Err(OracleGuardError::InvalidAmount);
        }
        if asset_decimals > 18 {
            return Err(OracleGuardError::InvalidConfig);
        }

        let guarded = Self::get_guarded_price(env, asset)?;
        let product = asset_amount
            .checked_mul(guarded.price)
            .ok_or(OracleGuardError::Overflow)?;

        let total_down_exp = asset_decimals
            .checked_add(CANONICAL_DECIMALS)
            .ok_or(OracleGuardError::Overflow)?;

        if 7 >= total_down_exp {
            let factor = pow10_i128(7 - total_down_exp)?;
            product
                .checked_mul(factor)
                .ok_or(OracleGuardError::Overflow)
        } else {
            let divisor = pow10_i128(total_down_exp - 7)?;
            product
                .checked_div(divisor)
                .ok_or(OracleGuardError::Overflow)
        }
    }
}

fn read_config(env: &Env) -> Result<GuardConfig, OracleGuardError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(OracleGuardError::NotInitialized)
}

fn validate_config(
    max_staleness_secs: u64,
    max_deviation_bps: u32,
    min_sources: u32,
) -> Result<(), OracleGuardError> {
    if max_staleness_secs == 0 || min_sources == 0 || min_sources > MAX_FEEDS || max_deviation_bps > 10_000 {
        return Err(OracleGuardError::InvalidConfig);
    }
    Ok(())
}

fn pow10_i128(exp: u32) -> Result<i128, OracleGuardError> {
    10i128
        .checked_pow(exp)
        .ok_or(OracleGuardError::Overflow)
}

fn normalize_to_canonical(price: i128, decimals: u32) -> Result<i128, OracleGuardError> {
    if decimals == CANONICAL_DECIMALS {
        Ok(price)
    } else if decimals < CANONICAL_DECIMALS {
        let factor = pow10_i128(CANONICAL_DECIMALS - decimals)?;
        price.checked_mul(factor).ok_or(OracleGuardError::Overflow)
    } else {
        let divisor = pow10_i128(decimals - CANONICAL_DECIMALS)?;
        price.checked_div(divisor).ok_or(OracleGuardError::Overflow)
    }
}

fn sort_i128_vec(values: &mut Vec<i128>) {
    let n = values.len();
    for i in 1..n {
        let key = values.get(i).unwrap();
        let mut j = i;
        while j > 0 {
            let prev = values.get(j - 1).unwrap();
            if prev > key {
                values.set(j, prev);
                j -= 1;
            } else {
                break;
            }
        }
        values.set(j, key);
    }
}
