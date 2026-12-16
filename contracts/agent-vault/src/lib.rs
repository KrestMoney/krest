#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, Env, Symbol, Vec,
};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KrestPaidEvent {
    #[topic]
    pub agent: Address,
    #[topic]
    pub merchant: Address,
    pub payment_id: u64,
    pub token: Address,
    pub amount: i128,
    pub payment_ref: Symbol,
    pub oracle_price_14dec: i128,
}

pub const SECONDS_PER_DAY: u64 = 86_400;

/// SEP-40 Asset identifier matching `oracle-guard`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Output struct matching `oracle-guard::GuardedPrice`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub sources_used: u32,
    pub spread_bps: u32,
}

#[contractclient(name = "OracleGuardClient")]
pub trait OracleGuardInterface {
    fn get_guarded_price(env: Env, asset: Asset) -> GuardedPrice;
    fn usd_value_7dec(env: Env, asset: Asset, asset_amount: i128, asset_decimals: u32) -> i128;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    VaultPaused = 3,
    AgentNotFound = 4,
    AgentFrozen = 5,
    InvalidAmount = 6,
    InvalidPolicy = 7,
    TokenNotAllowed = 8,
    MerchantNotAllowed = 9,
    ExceedsPerTxLimit = 10,
    ExceedsDailyLimit = 11,
    ExceedsUsdCap = 12,
    OracleCheckFailed = 13,
    InsufficientSpendableYield = 14,
    InsufficientPrincipal = 15,
    Overflow = 16,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub owner: Address,
    pub oracle_guard: Address,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultBalances {
    pub principal_locked: i128,
    pub spendable_yield: i128,
    pub total_balance: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub label: Symbol,
    pub max_per_tx: i128,
    pub daily_limit: i128,
    pub window_start: u64,
    pub spent_in_window: i128,
    pub allowed_merchants: Vec<Address>,
    pub allowed_tokens: Vec<Address>,
    pub require_oracle_guard: bool,
    pub max_usd_per_tx_7dec: i128,
    pub frozen: bool,
    pub total_spent: i128,
    pub tx_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReceipt {
    pub payment_id: u64,
    pub agent: Address,
    pub merchant: Address,
    pub token: Address,
    pub amount: i128,
    pub payment_ref: Symbol,
    pub oracle_price_14dec: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Principal(Address),
    Yield(Address),
    Agent(Address),
    AgentList,
    ReceiptCount,
    Receipt(u64),
}

#[contract]
pub struct AgentVaultContract;

#[contractimpl]
impl AgentVaultContract {
    /// Initialize the policy-enforced agent treasury vault.
    pub fn initialize(env: Env, owner: Address, oracle_guard: Address) -> Result<(), VaultError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(VaultError::AlreadyInitialized);
        }
        let cfg = VaultConfig {
            owner,
            oracle_guard,
            paused: false,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        let agents: Vec<Address> = Vec::new(&env);
        env.storage().instance().set(&DataKey::AgentList, &agents);
        env.storage().instance().set(&DataKey::ReceiptCount, &0u64);
        Ok(())
    }

    pub fn get_config(env: Env) -> Result<VaultConfig, VaultError> {
        read_config(&env)
    }

    pub fn set_oracle_guard(env: Env, oracle_guard: Address) -> Result<(), VaultError> {
        let mut cfg = read_config(&env)?;
        cfg.owner.require_auth();
        cfg.oracle_guard = oracle_guard;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), VaultError> {
        let mut cfg = read_config(&env)?;
        cfg.owner.require_auth();
        cfg.paused = paused;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(())
    }

    /// Deposit tokens as either locked principal (untouchable by agents) or spendable yield budget.
    pub fn deposit(
        env: Env,
        token: Address,
        amount: i128,
        lock_as_principal: bool,
    ) -> Result<VaultBalances, VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&cfg.owner, &env.current_contract_address(), &amount);

        if lock_as_principal {
            let cur = read_i128(&env, &DataKey::Principal(token.clone()));
            let next = cur.checked_add(amount).ok_or(VaultError::Overflow)?;
            env.storage()
                .persistent()
                .set(&DataKey::Principal(token.clone()), &next);
        } else {
            let cur = read_i128(&env, &DataKey::Yield(token.clone()));
            let next = cur.checked_add(amount).ok_or(VaultError::Overflow)?;
            env.storage()
                .persistent()
                .set(&DataKey::Yield(token.clone()), &next);
        }

        Ok(Self::get_balances(env, token))
    }

    /// Credit harvested yield into spendable agent budget without disturbing locked principal.
    pub fn harvest_yield(env: Env, token: Address, amount: i128) -> Result<VaultBalances, VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&cfg.owner, &env.current_contract_address(), &amount);

        let cur = read_i128(&env, &DataKey::Yield(token.clone()));
        let next = cur.checked_add(amount).ok_or(VaultError::Overflow)?;
        env.storage()
            .persistent()
            .set(&DataKey::Yield(token.clone()), &next);

        Ok(Self::get_balances(env, token))
    }

    /// Owner withdrawal from either locked principal or spendable yield.
    pub fn withdraw_owner(
        env: Env,
        token: Address,
        to: Address,
        amount: i128,
        from_principal: bool,
    ) -> Result<VaultBalances, VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        if from_principal {
            let cur = read_i128(&env, &DataKey::Principal(token.clone()));
            if cur < amount {
                return Err(VaultError::InsufficientPrincipal);
            }
            env.storage()
                .persistent()
                .set(&DataKey::Principal(token.clone()), &(cur - amount));
        } else {
            let cur = read_i128(&env, &DataKey::Yield(token.clone()));
            if cur < amount {
                return Err(VaultError::InsufficientSpendableYield);
            }
            env.storage()
                .persistent()
                .set(&DataKey::Yield(token.clone()), &(cur - amount));
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &to, &amount);

        Ok(Self::get_balances(env, token))
    }

    pub fn get_balances(env: Env, token: Address) -> VaultBalances {
        let principal_locked = read_i128(&env, &DataKey::Principal(token.clone()));
        let spendable_yield = read_i128(&env, &DataKey::Yield(token));
        let total_balance = principal_locked.saturating_add(spendable_yield);
        VaultBalances {
            principal_locked,
            spendable_yield,
            total_balance,
        }
    }

    /// Register or update an autonomous agent session key with hard on-chain limits.
    pub fn register_agent(
        env: Env,
        agent: Address,
        label: Symbol,
        max_per_tx: i128,
        daily_limit: i128,
        allowed_merchants: Vec<Address>,
        allowed_tokens: Vec<Address>,
        require_oracle_guard: bool,
        max_usd_per_tx_7dec: i128,
    ) -> Result<AgentPolicy, VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();

        if max_per_tx <= 0
            || daily_limit < max_per_tx
            || allowed_merchants.is_empty()
            || allowed_tokens.is_empty()
            || (require_oracle_guard && max_usd_per_tx_7dec <= 0)
        {
            return Err(VaultError::InvalidPolicy);
        }

        let existing: Option<AgentPolicy> =
            env.storage().persistent().get(&DataKey::Agent(agent.clone()));
        let (window_start, spent_in_window, total_spent, tx_count, frozen) = match existing {
            Some(prev) => (
                prev.window_start,
                prev.spent_in_window,
                prev.total_spent,
                prev.tx_count,
                prev.frozen,
            ),
            None => (env.ledger().timestamp(), 0, 0, 0, false),
        };

        let policy = AgentPolicy {
            label,
            max_per_tx,
            daily_limit,
            window_start,
            spent_in_window,
            allowed_merchants,
            allowed_tokens,
            require_oracle_guard,
            max_usd_per_tx_7dec,
            frozen,
            total_spent,
            tx_count,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Agent(agent.clone()), &policy);

        let mut list: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::AgentList)
            .unwrap_or_else(|| Vec::new(&env));
        if !vec_contains(&list, &agent) {
            list.push_back(agent);
            env.storage().instance().set(&DataKey::AgentList, &list);
        }

        Ok(policy)
    }

    /// Owner kill-switch to freeze or unfreeze a delegated agent immediately.
    pub fn set_agent_frozen(env: Env, agent: Address, frozen: bool) -> Result<AgentPolicy, VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();

        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&DataKey::Agent(agent.clone()))
            .ok_or(VaultError::AgentNotFound)?;

        policy.frozen = frozen;
        env.storage()
            .persistent()
            .set(&DataKey::Agent(agent), &policy);
        Ok(policy)
    }

    /// Permanently revoke an agent key.
    pub fn revoke_agent(env: Env, agent: Address) -> Result<(), VaultError> {
        let cfg = read_config(&env)?;
        cfg.owner.require_auth();

        if !env.storage().persistent().has(&DataKey::Agent(agent.clone())) {
            return Err(VaultError::AgentNotFound);
        }
        env.storage().persistent().remove(&DataKey::Agent(agent.clone()));

        let list: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::AgentList)
            .unwrap_or_else(|| Vec::new(&env));
        let mut next: Vec<Address> = Vec::new(&env);
        for item in list.iter() {
            if item != agent {
                next.push_back(item);
            }
        }
        env.storage().instance().set(&DataKey::AgentList, &next);
        Ok(())
    }

    pub fn get_agent_policy(env: Env, agent: Address) -> Result<AgentPolicy, VaultError> {
        env.storage()
            .persistent()
            .get(&DataKey::Agent(agent))
            .ok_or(VaultError::AgentNotFound)
    }

    pub fn list_agents(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::AgentList)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_receipt_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::ReceiptCount)
            .unwrap_or(0)
    }

    pub fn get_receipt(env: Env, payment_id: u64) -> Option<PaymentReceipt> {
        env.storage().persistent().get(&DataKey::Receipt(payment_id))
    }

    /// Execute an x402 / MPP agent checkout strictly from spendable yield under all on-chain rules.
    pub fn execute_agent_payment(
        env: Env,
        agent: Address,
        token: Address,
        merchant: Address,
        amount: i128,
        oracle_asset: Option<Asset>,
        asset_decimals: u32,
        payment_ref: Symbol,
    ) -> Result<PaymentReceipt, VaultError> {
        agent.require_auth();

        let cfg = read_config(&env)?;
        if cfg.paused {
            return Err(VaultError::VaultPaused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&DataKey::Agent(agent.clone()))
            .ok_or(VaultError::AgentNotFound)?;

        if policy.frozen {
            return Err(VaultError::AgentFrozen);
        }
        if !vec_contains(&policy.allowed_tokens, &token) {
            return Err(VaultError::TokenNotAllowed);
        }
        if !vec_contains(&policy.allowed_merchants, &merchant) {
            return Err(VaultError::MerchantNotAllowed);
        }
        if amount > policy.max_per_tx {
            return Err(VaultError::ExceedsPerTxLimit);
        }

        let now = env.ledger().timestamp();
        if policy.window_start == 0 || now.saturating_sub(policy.window_start) >= SECONDS_PER_DAY {
            policy.window_start = now;
            policy.spent_in_window = 0;
        }

        let next_window_spend = policy
            .spent_in_window
            .checked_add(amount)
            .ok_or(VaultError::Overflow)?;
        if next_window_spend > policy.daily_limit {
            return Err(VaultError::ExceedsDailyLimit);
        }

        let mut oracle_price_14dec: i128 = 0;
        if policy.require_oracle_guard {
            let asset = oracle_asset.ok_or(VaultError::OracleCheckFailed)?;
            let guard = OracleGuardClient::new(&env, &cfg.oracle_guard);
            let guarded = guard
                .try_get_guarded_price(&asset)
                .map_err(|_| VaultError::OracleCheckFailed)?
                .map_err(|_| VaultError::OracleCheckFailed)?;
            let usd_7dec = guard
                .try_usd_value_7dec(&asset, &amount, &asset_decimals)
                .map_err(|_| VaultError::OracleCheckFailed)?
                .map_err(|_| VaultError::OracleCheckFailed)?;

            if usd_7dec > policy.max_usd_per_tx_7dec {
                return Err(VaultError::ExceedsUsdCap);
            }
            oracle_price_14dec = guarded.price;
        }

        let spendable = read_i128(&env, &DataKey::Yield(token.clone()));
        if spendable < amount {
            return Err(VaultError::InsufficientSpendableYield);
        }

        // State updates before external token transfer
        env.storage()
            .persistent()
            .set(&DataKey::Yield(token.clone()), &(spendable - amount));

        policy.spent_in_window = next_window_spend;
        policy.total_spent = policy
            .total_spent
            .checked_add(amount)
            .ok_or(VaultError::Overflow)?;
        policy.tx_count = policy.tx_count.saturating_add(1);
        env.storage()
            .persistent()
            .set(&DataKey::Agent(agent.clone()), &policy);

        let payment_id = Self::get_receipt_count(env.clone()).saturating_add(1);
        let receipt = PaymentReceipt {
            payment_id,
            agent: agent.clone(),
            merchant: merchant.clone(),
            token: token.clone(),
            amount,
            payment_ref: payment_ref.clone(),
            oracle_price_14dec,
            timestamp: now,
        };
        env.storage()
            .instance()
            .set(&DataKey::ReceiptCount, &payment_id);
        env.storage()
            .persistent()
            .set(&DataKey::Receipt(payment_id), &receipt);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);

        KrestPaidEvent {
            agent,
            merchant,
            payment_id,
            token,
            amount,
            payment_ref,
            oracle_price_14dec,
        }
        .publish(&env);

        Ok(receipt)
    }
}

fn read_config(env: &Env) -> Result<VaultConfig, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(VaultError::NotInitialized)
}

fn read_i128(env: &Env, key: &DataKey) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

fn vec_contains(haystack: &Vec<Address>, needle: &Address) -> bool {
    for item in haystack.iter() {
        if item == *needle {
            return true;
        }
    }
    false
}
