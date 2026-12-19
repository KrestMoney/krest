#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, token, vec, Address, Bytes, BytesN, Env, IntoVal, Symbol, Vec,
};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KrestPaidEvent {
    #[topic]
    pub owner: Address,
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

/// Persistent entries are bumped to ~30 days whenever they fall below ~7 days (5s ledgers).
pub const TTL_THRESHOLD_LEDGERS: u32 = 120_960;
pub const TTL_EXTEND_TO_LEDGERS: u32 = 518_400;

/// ML-DSA-44 (FIPS 204, security category 2) encoded sizes verified by the Protocol 30 host.
pub const PQ_PUBLIC_KEY_LEN: usize = 1312;
pub const PQ_SIGNATURE_LEN: usize = 2420;
const STRKEY_LEN: usize = 56;

const PQ_ACTION_WITHDRAW: &[u8] = b"KREST-PQ-WITHDRAW-V1";
const PQ_ACTION_DISABLE: &[u8] = b"KREST-PQ-DISABLE-V1";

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

/// Standard DeFindex Strategy interface (`defindex-strategy-core`) used by live
/// DeFindex Blend v2 Autocompound Strategies on Stellar.
#[contractclient(name = "DefindexStrategyClient")]
pub trait DefindexStrategyInterface {
    fn asset(env: Env) -> Address;
    fn deposit(env: Env, amount: i128, from: Address) -> i128;
    fn withdraw(env: Env, amount: i128, from: Address, to: Address) -> i128;
    fn balance(env: Env, from: Address) -> i128;
    fn harvest(env: Env, from: Address, data: Option<Bytes>);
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
    AgentOwnedByAnotherTreasury = 17,
    PqGuardActive = 18,
    PqGuardNotEnabled = 19,
    PqGuardAlreadyEnabled = 20,
    InvalidPqMessage = 21,
    InvalidStrategy = 22,
    StrategyNotConfigured = 23,
    NoAccruedYield = 24,
    StrategyLockedWithFunds = 25,
}

/// Platform-level configuration. The admin can only repoint the shared `OracleGuard`;
/// it has no access to any user's treasury.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub admin: Address,
    pub oracle_guard: Address,
}

/// Per-owner treasury state. Every connected wallet gets its own isolated treasury.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryState {
    pub paused: bool,
    pub pq_public_key: Option<BytesN<1312>>,
    pub pq_nonce: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryView {
    pub paused: bool,
    pub pq_guard_enabled: bool,
    pub pq_nonce: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultBalances {
    pub principal_locked: i128,
    pub spendable_yield: i128,
    pub accrued_yield: i128,
    pub deployed_in_strategy: i128,
    pub total_balance: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub owner: Address,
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
    pub owner: Address,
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
    ReceiptCount,
    Receipt(u64),
    Treasury(Address),
    Principal(Address, Address),
    Yield(Address, Address),
    Agent(Address),
    OwnerAgents(Address),
    YieldStrategy(Address),
    TotalYieldShares(Address),
    OwnerYieldShares(Address, Address),
}

#[contract]
pub struct AgentVaultContract;

#[contractimpl]
impl AgentVaultContract {
    /// Initialize the shared multi-user vault. `admin` may only repoint the oracle guard.
    pub fn initialize(env: Env, admin: Address, oracle_guard: Address) -> Result<(), VaultError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(VaultError::AlreadyInitialized);
        }
        let cfg = VaultConfig {
            admin,
            oracle_guard,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::ReceiptCount, &0u64);
        bump_instance(&env);
        Ok(())
    }

    pub fn get_config(env: Env) -> Result<VaultConfig, VaultError> {
        read_config(&env)
    }

    pub fn set_oracle_guard(env: Env, oracle_guard: Address) -> Result<(), VaultError> {
        let mut cfg = read_config(&env)?;
        cfg.admin.require_auth();
        cfg.oracle_guard = oracle_guard;
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
        Ok(())
    }

    /// Bind a DeFindex yield strategy (e.g., DeFindex Blend v2 Autocompound Strategy) to a token.
    /// Once registered, all locked principal deposits for that token are automatically deployed into
    /// the strategy to earn live Stellar yield. Cannot be changed while user funds are deployed.
    pub fn set_yield_strategy(
        env: Env,
        token: Address,
        strategy: Address,
    ) -> Result<(), VaultError> {
        let cfg = read_config(&env)?;
        cfg.admin.require_auth();

        if read_i128(&env, &DataKey::TotalYieldShares(token.clone())) > 0 {
            return Err(VaultError::StrategyLockedWithFunds);
        }

        let strat_client = DefindexStrategyClient::new(&env, &strategy);
        let strat_asset = strat_client
            .try_asset()
            .map_err(|_| VaultError::InvalidStrategy)?
            .map_err(|_| VaultError::InvalidStrategy)?;
        if strat_asset != token {
            return Err(VaultError::InvalidStrategy);
        }

        let key = DataKey::YieldStrategy(token);
        env.storage().persistent().set(&key, &strategy);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
        Ok(())
    }

    pub fn get_yield_strategy(env: Env, token: Address) -> Option<Address> {
        env.storage()
            .persistent()
            .get(&DataKey::YieldStrategy(token))
    }

    // ------------------------------------------------------------------
    // Treasury controls (each owner controls only their own treasury)
    // ------------------------------------------------------------------

    pub fn set_paused(env: Env, owner: Address, paused: bool) -> Result<(), VaultError> {
        read_config(&env)?;
        owner.require_auth();
        let mut t = read_treasury(&env, &owner);
        t.paused = paused;
        write_treasury(&env, &owner, &t);
        Ok(())
    }

    pub fn get_treasury(env: Env, owner: Address) -> TreasuryView {
        let t = read_treasury(&env, &owner);
        TreasuryView {
            paused: t.paused,
            pq_guard_enabled: t.pq_public_key.is_some(),
            pq_nonce: t.pq_nonce,
        }
    }

    /// Deposit tokens as either locked principal (automatically deployed into the token's
    /// configured DeFindex / Blend v2 yield strategy when set) or spendable yield budget.
    pub fn deposit(
        env: Env,
        owner: Address,
        token: Address,
        amount: i128,
        lock_as_principal: bool,
    ) -> Result<VaultBalances, VaultError> {
        read_config(&env)?;
        owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let vault_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &token);

        if lock_as_principal {
            if let Some(strategy_addr) = read_strategy(&env, &token) {
                let vault_bal_before = token_client.balance(&vault_addr);
                token_client.transfer(&owner, &vault_addr, &amount);

                let strat_client = DefindexStrategyClient::new(&env, &strategy_addr);
                let prev_strat_bal = strat_client.balance(&vault_addr);

                // Authorize the nested token.transfer(&vault, &strategy, &amount) invoked by DeFindex.
                env.authorize_as_current_contract(vec![
                    &env,
                    InvokerContractAuthEntry::Contract(SubContractInvocation {
                        context: ContractContext {
                            contract: token.clone(),
                            fn_name: symbol_short!("transfer"),
                            args: (vault_addr.clone(), strategy_addr.clone(), amount)
                                .into_val(&env),
                        },
                        sub_invocations: vec![&env],
                    }),
                ]);
                let new_strat_bal = strat_client.deposit(&amount, &vault_addr);

                // Return any tiny Blend b_rate dust refunded back to the vault immediately to the owner.
                let vault_bal_after = token_client.balance(&vault_addr);
                if vault_bal_after > vault_bal_before {
                    let dust = vault_bal_after - vault_bal_before;
                    token_client.transfer(&vault_addr, &owner, &dust);
                }

                let net_deployed = new_strat_bal
                    .checked_sub(prev_strat_bal)
                    .ok_or(VaultError::Overflow)?;
                if net_deployed <= 0 {
                    return Err(VaultError::InvalidAmount);
                }

                let total_shares_key = DataKey::TotalYieldShares(token.clone());
                let owner_shares_key = DataKey::OwnerYieldShares(owner.clone(), token.clone());
                let total_shares = read_i128(&env, &total_shares_key);
                let owner_shares = read_i128(&env, &owner_shares_key);

                let shares_minted = if total_shares == 0 || prev_strat_bal == 0 {
                    net_deployed
                } else {
                    net_deployed
                        .checked_mul(total_shares)
                        .ok_or(VaultError::Overflow)?
                        / prev_strat_bal
                };
                if shares_minted <= 0 {
                    return Err(VaultError::InvalidAmount);
                }

                write_i128(
                    &env,
                    &total_shares_key,
                    total_shares
                        .checked_add(shares_minted)
                        .ok_or(VaultError::Overflow)?,
                );
                write_i128(
                    &env,
                    &owner_shares_key,
                    owner_shares
                        .checked_add(shares_minted)
                        .ok_or(VaultError::Overflow)?,
                );

                let pkey = DataKey::Principal(owner.clone(), token.clone());
                let cur_p = read_i128(&env, &pkey);
                write_i128(
                    &env,
                    &pkey,
                    cur_p.checked_add(net_deployed).ok_or(VaultError::Overflow)?,
                );
            } else {
                token_client.transfer(&owner, &vault_addr, &amount);
                let pkey = DataKey::Principal(owner.clone(), token.clone());
                let cur = read_i128(&env, &pkey);
                write_i128(
                    &env,
                    &pkey,
                    cur.checked_add(amount).ok_or(VaultError::Overflow)?,
                );
            }
        } else {
            token_client.transfer(&owner, &vault_addr, &amount);
            let ykey = DataKey::Yield(owner.clone(), token.clone());
            let cur = read_i128(&env, &ykey);
            write_i128(
                &env,
                &ykey,
                cur.checked_add(amount).ok_or(VaultError::Overflow)?,
            );
        }

        // Touch the treasury so its TTL is refreshed together with its balances.
        let t = read_treasury(&env, &owner);
        write_treasury(&env, &owner, &t);

        Ok(Self::get_balances(env, owner, token))
    }

    /// Credit more spendable yield for agents directly from the owner's wallet.
    pub fn harvest_yield(
        env: Env,
        owner: Address,
        token: Address,
        amount: i128,
    ) -> Result<VaultBalances, VaultError> {
        Self::deposit(env, owner, token, amount, false)
    }

    /// Harvest real accrued yield earned inside the token's DeFindex / Blend v2 strategy
    /// directly into the owner's `spendable_yield` agent budget while principal stays locked.
    pub fn harvest_strategy_yield(
        env: Env,
        owner: Address,
        token: Address,
    ) -> Result<VaultBalances, VaultError> {
        read_config(&env)?;
        owner.require_auth();

        let strategy_addr = read_strategy(&env, &token).ok_or(VaultError::StrategyNotConfigured)?;
        let total_shares_key = DataKey::TotalYieldShares(token.clone());
        let owner_shares_key = DataKey::OwnerYieldShares(owner.clone(), token.clone());
        let total_shares = read_i128(&env, &total_shares_key);
        let owner_shares = read_i128(&env, &owner_shares_key);
        if owner_shares <= 0 || total_shares <= 0 {
            return Err(VaultError::NoAccruedYield);
        }

        let vault_addr = env.current_contract_address();
        let strat_client = DefindexStrategyClient::new(&env, &strategy_addr);
        let vault_strat_bal = strat_client.balance(&vault_addr);
        if vault_strat_bal <= 0 {
            return Err(VaultError::NoAccruedYield);
        }

        let owner_value = owner_shares
            .checked_mul(vault_strat_bal)
            .ok_or(VaultError::Overflow)?
            / total_shares;
        let principal_locked = read_i128(&env, &DataKey::Principal(owner.clone(), token.clone()));
        if owner_value <= principal_locked {
            return Err(VaultError::NoAccruedYield);
        }

        let accrued = owner_value - principal_locked;
        // Ceiling division ensures harvesting never dilutes other depositors' share value.
        let mut shares_to_burn = (accrued
            .checked_mul(total_shares)
            .ok_or(VaultError::Overflow)?
            .checked_add(vault_strat_bal - 1)
            .ok_or(VaultError::Overflow)?)
            / vault_strat_bal;
        if shares_to_burn >= owner_shares && principal_locked > 0 {
            shares_to_burn = owner_shares - 1;
        }
        if shares_to_burn <= 0 {
            return Err(VaultError::NoAccruedYield);
        }

        let token_client = token::Client::new(&env, &token);
        let bal_before = token_client.balance(&vault_addr);
        strat_client.withdraw(&accrued, &vault_addr, &vault_addr);
        let bal_after = token_client.balance(&vault_addr);
        let received = bal_after
            .checked_sub(bal_before)
            .ok_or(VaultError::Overflow)?;
        if received <= 0 {
            return Err(VaultError::NoAccruedYield);
        }

        write_i128(&env, &owner_shares_key, owner_shares - shares_to_burn);
        write_i128(&env, &total_shares_key, total_shares - shares_to_burn);

        let ykey = DataKey::Yield(owner.clone(), token.clone());
        let cur_y = read_i128(&env, &ykey);
        write_i128(
            &env,
            &ykey,
            cur_y.checked_add(received).ok_or(VaultError::Overflow)?,
        );

        Ok(Self::get_balances(env, owner, token))
    }

    /// Owner withdrawal. Spendable yield can always be withdrawn with the owner key.
    /// Locked principal is blocked here once the ML-DSA guard is enabled and must use
    /// `withdraw_principal_pq`.
    pub fn withdraw_owner(
        env: Env,
        owner: Address,
        token: Address,
        to: Address,
        amount: i128,
        from_principal: bool,
    ) -> Result<VaultBalances, VaultError> {
        read_config(&env)?;
        owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        if from_principal {
            let t = read_treasury(&env, &owner);
            if t.pq_public_key.is_some() {
                return Err(VaultError::PqGuardActive);
            }
        }
        debit_and_send(&env, &owner, &token, &to, amount, from_principal)?;
        Ok(Self::get_balances(env, owner, token))
    }

    pub fn get_balances(env: Env, owner: Address, token: Address) -> VaultBalances {
        let principal_locked = read_i128(&env, &DataKey::Principal(owner.clone(), token.clone()));
        let spendable_yield = read_i128(&env, &DataKey::Yield(owner.clone(), token.clone()));
        let (deployed_in_strategy, accrued_yield) =
            owner_strategy_position(&env, &owner, &token, principal_locked);
        VaultBalances {
            principal_locked,
            spendable_yield,
            accrued_yield,
            deployed_in_strategy,
            total_balance: principal_locked
                .saturating_add(spendable_yield)
                .saturating_add(accrued_yield),
        }
    }

    // ------------------------------------------------------------------
    // Protocol 30 post-quantum guard (ML-DSA-44, FIPS 204)
    // ------------------------------------------------------------------

    /// Bind an ML-DSA-44 public key to this treasury. From now on, locked principal can only
    /// leave through `withdraw_principal_pq`, which needs BOTH the owner's classical
    /// signature and a valid post-quantum signature verified natively by the Soroban host.
    pub fn enable_pq_guard(
        env: Env,
        owner: Address,
        pq_public_key: BytesN<1312>,
    ) -> Result<(), VaultError> {
        read_config(&env)?;
        owner.require_auth();
        let mut t = read_treasury(&env, &owner);
        if t.pq_public_key.is_some() {
            return Err(VaultError::PqGuardAlreadyEnabled);
        }
        t.pq_public_key = Some(pq_public_key);
        write_treasury(&env, &owner, &t);
        Ok(())
    }

    /// Disabling the guard also demands a post-quantum signature, so an attacker who breaks
    /// the classical owner key still cannot switch the guard off.
    pub fn disable_pq_guard(
        env: Env,
        owner: Address,
        pq_signature: BytesN<2420>,
    ) -> Result<(), VaultError> {
        read_config(&env)?;
        owner.require_auth();
        let mut t = read_treasury(&env, &owner);
        let pk = t
            .pq_public_key
            .clone()
            .ok_or(VaultError::PqGuardNotEnabled)?;

        let message = pq_message(
            &env,
            PQ_ACTION_DISABLE,
            &owner,
            &owner,
            &owner,
            0,
            t.pq_nonce,
        )?;
        env.crypto()
            .ml_dsa_44_verify(&pk, &message, &pq_signature, &Bytes::new(&env));

        t.pq_public_key = None;
        t.pq_nonce = t.pq_nonce.saturating_add(1);
        write_treasury(&env, &owner, &t);
        Ok(())
    }

    /// Hybrid classical + post-quantum principal withdrawal.
    pub fn withdraw_principal_pq(
        env: Env,
        owner: Address,
        token: Address,
        to: Address,
        amount: i128,
        pq_signature: BytesN<2420>,
    ) -> Result<VaultBalances, VaultError> {
        read_config(&env)?;
        owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut t = read_treasury(&env, &owner);
        let pk = t
            .pq_public_key
            .clone()
            .ok_or(VaultError::PqGuardNotEnabled)?;

        let message = pq_message(
            &env,
            PQ_ACTION_WITHDRAW,
            &owner,
            &token,
            &to,
            amount,
            t.pq_nonce,
        )?;
        env.crypto()
            .ml_dsa_44_verify(&pk, &message, &pq_signature, &Bytes::new(&env));

        t.pq_nonce = t.pq_nonce.saturating_add(1);
        write_treasury(&env, &owner, &t);

        debit_and_send(&env, &owner, &token, &to, amount, true)?;
        Ok(Self::get_balances(env, owner, token))
    }

    // ------------------------------------------------------------------
    // Agents
    // ------------------------------------------------------------------

    /// Register or update an autonomous agent session key owned by `owner`.
    pub fn register_agent(
        env: Env,
        owner: Address,
        agent: Address,
        label: Symbol,
        max_per_tx: i128,
        daily_limit: i128,
        allowed_merchants: Vec<Address>,
        allowed_tokens: Vec<Address>,
        require_oracle_guard: bool,
        max_usd_per_tx_7dec: i128,
    ) -> Result<AgentPolicy, VaultError> {
        read_config(&env)?;
        owner.require_auth();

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
            Some(prev) => {
                if prev.owner != owner {
                    return Err(VaultError::AgentOwnedByAnotherTreasury);
                }
                (
                    prev.window_start,
                    prev.spent_in_window,
                    prev.total_spent,
                    prev.tx_count,
                    prev.frozen,
                )
            }
            None => (env.ledger().timestamp(), 0, 0, 0, false),
        };

        let policy = AgentPolicy {
            owner: owner.clone(),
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
        write_agent(&env, &agent, &policy);

        let mut list = read_owner_agents(&env, &owner);
        if !vec_contains(&list, &agent) {
            list.push_back(agent);
            write_owner_agents(&env, &owner, &list);
        }
        Ok(policy)
    }

    /// Owner kill-switch to freeze or unfreeze one of their delegated agents immediately.
    pub fn set_agent_frozen(
        env: Env,
        owner: Address,
        agent: Address,
        frozen: bool,
    ) -> Result<AgentPolicy, VaultError> {
        read_config(&env)?;
        owner.require_auth();
        let mut policy = read_owned_agent(&env, &owner, &agent)?;
        policy.frozen = frozen;
        write_agent(&env, &agent, &policy);
        Ok(policy)
    }

    /// Permanently revoke an agent key.
    pub fn revoke_agent(env: Env, owner: Address, agent: Address) -> Result<(), VaultError> {
        read_config(&env)?;
        owner.require_auth();
        read_owned_agent(&env, &owner, &agent)?;
        env.storage().persistent().remove(&DataKey::Agent(agent.clone()));

        let list = read_owner_agents(&env, &owner);
        let mut next: Vec<Address> = Vec::new(&env);
        for item in list.iter() {
            if item != agent {
                next.push_back(item);
            }
        }
        write_owner_agents(&env, &owner, &next);
        Ok(())
    }

    pub fn get_agent_policy(env: Env, agent: Address) -> Result<AgentPolicy, VaultError> {
        env.storage()
            .persistent()
            .get(&DataKey::Agent(agent))
            .ok_or(VaultError::AgentNotFound)
    }

    pub fn list_agents(env: Env, owner: Address) -> Vec<Address> {
        read_owner_agents(&env, &owner)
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

    /// Execute an x402 / MPP agent checkout strictly from the agent owner's spendable yield
    /// under all on-chain rules. The owner is resolved from the agent's registered policy.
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
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&DataKey::Agent(agent.clone()))
            .ok_or(VaultError::AgentNotFound)?;
        let owner = policy.owner.clone();

        if read_treasury(&env, &owner).paused {
            return Err(VaultError::VaultPaused);
        }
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

        let yield_key = DataKey::Yield(owner.clone(), token.clone());
        let spendable = read_i128(&env, &yield_key);
        if spendable < amount {
            return Err(VaultError::InsufficientSpendableYield);
        }

        // State updates before external token transfer
        write_i128(&env, &yield_key, spendable - amount);

        policy.spent_in_window = next_window_spend;
        policy.total_spent = policy
            .total_spent
            .checked_add(amount)
            .ok_or(VaultError::Overflow)?;
        policy.tx_count = policy.tx_count.saturating_add(1);
        write_agent(&env, &agent, &policy);

        let payment_id = Self::get_receipt_count(env.clone()).saturating_add(1);
        let receipt = PaymentReceipt {
            payment_id,
            owner: owner.clone(),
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
        bump_instance(&env);
        let receipt_key = DataKey::Receipt(payment_id);
        env.storage().persistent().set(&receipt_key, &receipt);
        env.storage()
            .persistent()
            .extend_ttl(&receipt_key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);

        KrestPaidEvent {
            owner,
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

// ----------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
}

fn read_config(env: &Env) -> Result<VaultConfig, VaultError> {
    bump_instance(env);
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(VaultError::NotInitialized)
}

fn read_treasury(env: &Env, owner: &Address) -> TreasuryState {
    env.storage()
        .persistent()
        .get(&DataKey::Treasury(owner.clone()))
        .unwrap_or(TreasuryState {
            paused: false,
            pq_public_key: None,
            pq_nonce: 0,
        })
}

fn write_treasury(env: &Env, owner: &Address, state: &TreasuryState) {
    let key = DataKey::Treasury(owner.clone());
    env.storage().persistent().set(&key, state);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
}

fn read_i128(env: &Env, key: &DataKey) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

fn write_i128(env: &Env, key: &DataKey, value: i128) {
    env.storage().persistent().set(key, &value);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
}

fn write_agent(env: &Env, agent: &Address, policy: &AgentPolicy) {
    let key = DataKey::Agent(agent.clone());
    env.storage().persistent().set(&key, policy);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
}

fn read_owner_agents(env: &Env, owner: &Address) -> Vec<Address> {
    env.storage()
        .persistent()
        .get(&DataKey::OwnerAgents(owner.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

fn write_owner_agents(env: &Env, owner: &Address, list: &Vec<Address>) {
    let key = DataKey::OwnerAgents(owner.clone());
    env.storage().persistent().set(&key, list);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD_LEDGERS, TTL_EXTEND_TO_LEDGERS);
}

fn read_owned_agent(
    env: &Env,
    owner: &Address,
    agent: &Address,
) -> Result<AgentPolicy, VaultError> {
    let policy: AgentPolicy = env
        .storage()
        .persistent()
        .get(&DataKey::Agent(agent.clone()))
        .ok_or(VaultError::AgentNotFound)?;
    if policy.owner != *owner {
        return Err(VaultError::AgentNotFound);
    }
    Ok(policy)
}

fn read_strategy(env: &Env, token: &Address) -> Option<Address> {
    env.storage()
        .persistent()
        .get(&DataKey::YieldStrategy(token.clone()))
}

fn owner_strategy_position(
    env: &Env,
    owner: &Address,
    token: &Address,
    principal_locked: i128,
) -> (i128, i128) {
    let strategy_addr = match read_strategy(env, token) {
        Some(a) => a,
        None => return (0, 0),
    };
    let total_shares = read_i128(env, &DataKey::TotalYieldShares(token.clone()));
    let owner_shares = read_i128(env, &DataKey::OwnerYieldShares(owner.clone(), token.clone()));
    if owner_shares <= 0 || total_shares <= 0 {
        return (0, 0);
    }
    let vault_addr = env.current_contract_address();
    let strat_client = DefindexStrategyClient::new(env, &strategy_addr);
    let vault_strat_bal = strat_client.balance(&vault_addr);
    if vault_strat_bal <= 0 {
        return (0, 0);
    }
    let deployed_value = owner_shares.saturating_mul(vault_strat_bal) / total_shares;
    let accrued = if deployed_value > principal_locked {
        deployed_value - principal_locked
    } else {
        0
    };
    (deployed_value, accrued)
}

fn debit_and_send(
    env: &Env,
    owner: &Address,
    token: &Address,
    to: &Address,
    amount: i128,
    from_principal: bool,
) -> Result<(), VaultError> {
    let vault_addr = env.current_contract_address();
    if from_principal {
        let pkey = DataKey::Principal(owner.clone(), token.clone());
        let cur = read_i128(env, &pkey);
        if cur < amount {
            return Err(VaultError::InsufficientPrincipal);
        }

        if let Some(strategy_addr) = read_strategy(env, token) {
            let total_shares_key = DataKey::TotalYieldShares(token.clone());
            let owner_shares_key = DataKey::OwnerYieldShares(owner.clone(), token.clone());
            let total_shares = read_i128(env, &total_shares_key);
            let owner_shares = read_i128(env, &owner_shares_key);
            if owner_shares <= 0 || total_shares <= 0 {
                return Err(VaultError::InsufficientPrincipal);
            }

            let strat_client = DefindexStrategyClient::new(env, &strategy_addr);
            let vault_strat_bal = strat_client.balance(&vault_addr);
            let owner_value = owner_shares
                .checked_mul(vault_strat_bal)
                .ok_or(VaultError::Overflow)?
                / total_shares;

            let withdraw_amt = if amount > owner_value {
                owner_value
            } else {
                amount
            };
            if withdraw_amt <= 0 {
                return Err(VaultError::InsufficientPrincipal);
            }

            let is_full_exit = cur == amount;
            let shares_to_burn = if is_full_exit && owner_value <= cur {
                owner_shares
            } else {
                let raw = (withdraw_amt
                    .checked_mul(total_shares)
                    .ok_or(VaultError::Overflow)?
                    .checked_add(vault_strat_bal - 1)
                    .ok_or(VaultError::Overflow)?)
                    / vault_strat_bal;
                if raw > owner_shares {
                    owner_shares
                } else {
                    raw
                }
            };

            write_i128(env, &pkey, cur - amount);
            write_i128(env, &owner_shares_key, owner_shares - shares_to_burn);
            write_i128(env, &total_shares_key, total_shares - shares_to_burn);

            strat_client.withdraw(&withdraw_amt, &vault_addr, to);
            return Ok(());
        }

        write_i128(env, &pkey, cur - amount);
    } else {
        let key = DataKey::Yield(owner.clone(), token.clone());
        let cur = read_i128(env, &key);
        if cur < amount {
            return Err(VaultError::InsufficientSpendableYield);
        }
        write_i128(env, &key, cur - amount);
    }
    let token_client = token::Client::new(env, token);
    token_client.transfer(&vault_addr, to, &amount);
    Ok(())
}

/// Canonical byte layout signed by the owner's ML-DSA key. A client reproduces it exactly:
///   action ‖ vault strkey ‖ owner strkey ‖ token strkey ‖ to strkey ‖ amount (i128 BE) ‖ nonce (u64 BE)
/// Each strkey is the 56-character ASCII G... / C... address string.
fn pq_message(
    env: &Env,
    action: &[u8],
    owner: &Address,
    token: &Address,
    to: &Address,
    amount: i128,
    nonce: u64,
) -> Result<Bytes, VaultError> {
    let mut msg = Bytes::from_slice(env, action);
    append_strkey(env, &mut msg, &env.current_contract_address())?;
    append_strkey(env, &mut msg, owner)?;
    append_strkey(env, &mut msg, token)?;
    append_strkey(env, &mut msg, to)?;
    msg.extend_from_slice(&amount.to_be_bytes());
    msg.extend_from_slice(&nonce.to_be_bytes());
    Ok(msg)
}

fn append_strkey(env: &Env, msg: &mut Bytes, addr: &Address) -> Result<(), VaultError> {
    let s = addr.to_string();
    if s.len() as usize != STRKEY_LEN {
        return Err(VaultError::InvalidPqMessage);
    }
    let mut buf = [0u8; STRKEY_LEN];
    s.copy_into_slice(&mut buf);
    msg.extend_from_slice(&buf);
    let _ = env;
    Ok(())
}

fn vec_contains(haystack: &Vec<Address>, needle: &Address) -> bool {
    for item in haystack.iter() {
        if item == *needle {
            return true;
        }
    }
    false
}
