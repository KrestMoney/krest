param(
  [string]$Network = "testnet",
  [string]$DeployerAlias = "krest-deployer",
  [string]$AgentAlias = "krest-agent-demo",
  [string]$MerchantAlias = "krest-merchant-demo",
  [string]$ReflectorCrypto = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  [string]$ReflectorFx = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
  [string]$ReflectorDex = "CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP",
  [string]$RedstoneMultiFeed = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
  [string]$ExistingOracleGuardId = "",
  [string]$ExistingAgentVaultId = "",
  [switch]$SkipFunding = $false
)

$ErrorActionPreference = "Stop"

function Invoke-StellarChecked {
  param([string[]]$CliArgs)
  $out = & stellar @CliArgs
  if ($LASTEXITCODE -ne 0) {
    throw "stellar command failed ($LASTEXITCODE): stellar $($CliArgs -join ' ')"
  }
  return ($out | Out-String).Trim()
}

function Import-DeployerFromEnvFile([string]$Alias) {
  $envPath = Join-Path (Get-Location) ".env"
  if (-not (Test-Path $envPath)) { return }
  $secret = $null
  foreach ($line in Get-Content -Path $envPath) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    if ($trimmed -match '^(KREST_SPONSOR_SECRET_KEY|KREST_SONSOR_SECRET_KEY)\s*=\s*(.+)$') {
      $val = $matches[2].Trim().Trim('"').Trim("'")
      if ($val -match '^S[A-Z2-7]{55}$') {
        $secret = $val
        break
      }
    }
  }
  if ($secret) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $null = ($secret | & stellar keys add $Alias --secret-key --overwrite 2>&1)
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prevPref
    $secret = $null
    if ($code -ne 0) {
      throw "Failed to import deployer key from .env into Stellar keystore."
    }
  }
}

function Ensure-FundedAccount([string]$Alias) {
  $addr = ""
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $addrOut = (& stellar keys address $Alias 2>&1)
  $exitCode = $LASTEXITCODE
  $ErrorActionPreference = $prevPref
  if ($exitCode -eq 0 -and $addrOut) {
    $addr = ($addrOut | Select-Object -First 1).ToString().Trim()
  } else {
    $null = Invoke-StellarChecked @("keys", "generate", $Alias, "--network", $Network)
    $addr = Invoke-StellarChecked @("keys", "address", $Alias)
  }

  $horizonUrl = "https://horizon-testnet.stellar.org/accounts/$addr"
  $exists = $true
  try {
    $null = Invoke-WebRequest -Uri $horizonUrl -UseBasicParsing -TimeoutSec 10
  } catch {
    $exists = $false
  }
  if (-not $exists) {
    $null = Invoke-WebRequest -Uri "https://friendbot.stellar.org/?addr=$addr" -UseBasicParsing -TimeoutSec 20
  }
  return $addr
}

function Write-TempJson([object]$Data) {
  $tmp = [System.IO.Path]::GetTempFileName()
  $json = ConvertTo-Json -InputObject $Data -Compress -Depth 6
  $json | Set-Content -Path $tmp -Encoding ASCII -NoNewline
  return $tmp
}

Write-Output "1) Ensuring Testnet accounts..."
Import-DeployerFromEnvFile $DeployerAlias
$deployerAddr = Ensure-FundedAccount $DeployerAlias
$agentAddr = Ensure-FundedAccount $AgentAlias
$merchantAddr = Ensure-FundedAccount $MerchantAlias
Write-Output "Deployer: $deployerAddr"
Write-Output "Agent:    $agentAddr"
Write-Output "Merchant: $merchantAddr"

Write-Output "2) Resolving Native XLM SAC..."
$xlmSacId = Invoke-StellarChecked @("contract", "id", "asset", "--asset", "native", "--network", $Network)
Write-Output "Native XLM SAC: $xlmSacId"

$feedsFile = Write-TempJson @($ReflectorCrypto, $ReflectorFx, $ReflectorDex)
$xlmAssetFile = Write-TempJson @{ Other = "XLM" }
$eurcAssetFile = Write-TempJson @{ Other = "EURC" }
$btcAssetFile = Write-TempJson @{ Other = "BTC" }
$merchantsFile = Write-TempJson @($merchantAddr)
$tokensFile = Write-TempJson @($xlmSacId)

try {
  if ($ExistingOracleGuardId) {
    $oracleGuardId = $ExistingOracleGuardId.Trim()
    Write-Output "3) Reusing OracleGuard ID: $oracleGuardId"
  } else {
    Write-Output "3) Deploying OracleGuard..."
    $oracleGuardId = Invoke-StellarChecked @(
      "contract", "deploy",
      "--wasm", "target/wasm32v1-none/release/oracle_guard.wasm",
      "--source-account", $DeployerAlias,
      "--network", $Network
    )
    Write-Output "OracleGuard ID: $oracleGuardId"

    Write-Output "4) Initializing OracleGuard + configuring SEP-40 feeds..."
    $null = Invoke-StellarChecked @(
      "contract", "invoke",
      "--id", $oracleGuardId,
      "--source-account", $DeployerAlias,
      "--network", $Network,
      "--", "initialize",
      "--admin", $deployerAddr,
      "--max_staleness_secs", "3600",
      "--max_deviation_bps", "250",
      "--min_sources", "1"
    )
    $null = Invoke-StellarChecked @(
      "contract", "invoke",
      "--id", $oracleGuardId,
      "--source-account", $DeployerAlias,
      "--network", $Network,
      "--", "set_feeds",
      "--feeds-file-path", $feedsFile
    )
  }

  Write-Output "5) Verifying live guarded prices on Testnet..."
  $xlmPriceJson = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset-file-path", $xlmAssetFile)
  $eurcPriceJson = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset-file-path", $eurcAssetFile)
  $btcPriceJson = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset-file-path", $btcAssetFile)
  Write-Output "XLM  guarded price: $xlmPriceJson"
  Write-Output "EURC guarded price: $eurcPriceJson"
  Write-Output "BTC  guarded price: $btcPriceJson"

  if ($ExistingAgentVaultId) {
    $agentVaultId = $ExistingAgentVaultId.Trim()
    Write-Output "6) Reusing AgentVault ID: $agentVaultId"
  } else {
    Write-Output "6) Deploying & initializing AgentVault..."
    $agentVaultId = Invoke-StellarChecked @(
      "contract", "deploy",
      "--wasm", "target/wasm32v1-none/release/agent_vault.wasm",
      "--source-account", $DeployerAlias,
      "--network", $Network
    )
    Write-Output "AgentVault ID:  $agentVaultId"

    $null = Invoke-StellarChecked @(
      "contract", "invoke",
      "--id", $agentVaultId,
      "--source-account", $DeployerAlias,
      "--network", $Network,
      "--", "initialize",
      "--owner", $deployerAddr,
      "--oracle_guard", $oracleGuardId
    )
  }

  if (-not $SkipFunding) {
    Write-Output "   Funding 10 XLM locked principal + 5 XLM spendable yield..."
    $null = Invoke-StellarChecked @(
      "contract", "invoke",
      "--id", $agentVaultId,
      "--source-account", $DeployerAlias,
      "--network", $Network,
      "--", "deposit",
      "--token", $xlmSacId,
      "--amount", "100000000",
      "--lock_as_principal", "true"
    )

    $null = Invoke-StellarChecked @(
      "contract", "invoke",
      "--id", $agentVaultId,
      "--source-account", $DeployerAlias,
      "--network", $Network,
      "--", "harvest_yield",
      "--token", $xlmSacId,
      "--amount", "50000000"
    )
  }

  Write-Output "7) Registering delegated AI agent with hard policy caps..."
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "register_agent",
    "--agent", $agentAddr,
    "--label", "krest_cli",
    "--max_per_tx", "10000000",
    "--daily_limit", "30000000",
    "--allowed_merchants-file-path", $merchantsFile,
    "--allowed_tokens-file-path", $tokensFile,
    "--require_oracle_guard", "true",
    "--max_usd_per_tx_7dec", "50000000"
  )

  Write-Output "8) Executing live policy-checked agent payment (0.2 XLM)..."
  $receiptJson = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $AgentAlias,
    "--network", $Network,
    "--", "execute_agent_payment",
    "--agent", $agentAddr,
    "--token", $xlmSacId,
    "--merchant", $merchantAddr,
    "--amount", "2000000",
    "--oracle_asset", '{\"Other\":\"XLM\"}',
    "--asset_decimals", "7",
    "--payment_ref", "x402_01"
  )
  Write-Output "Live PaymentReceipt: $receiptJson"

  $balancesJson = Invoke-StellarChecked @("contract", "invoke", "--id", $agentVaultId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_balances", "--token", $xlmSacId)
  Write-Output "Vault Balances: $balancesJson"
} finally {
  Remove-Item -Path $feedsFile,$xlmAssetFile,$eurcAssetFile,$btcAssetFile,$merchantsFile,$tokensFile -Force -ErrorAction SilentlyContinue
}

$deploymentsDir = Join-Path (Get-Location) "deployments"
New-Item -ItemType Directory -Force -Path $deploymentsDir | Out-Null

$deployment = [ordered]@{
  network = $Network
  protocol = 30
  rpcUrl = "https://soroban-testnet.stellar.org"
  horizonUrl = "https://horizon-testnet.stellar.org"
  deployedAt = [DateTimeOffset]::UtcNow.ToString("o")
  deployerAddress = $deployerAddr
  demoAgentAddress = $agentAddr
  demoMerchantAddress = $merchantAddr
  nativeXlmSacId = $xlmSacId
  contracts = [ordered]@{
    oracleGuardId = $oracleGuardId
    agentVaultId = $agentVaultId
  }
  oracles = [ordered]@{
    reflectorCrypto = $ReflectorCrypto
    reflectorFx = $ReflectorFx
    reflectorDex = $ReflectorDex
    redstoneMultiFeed = $RedstoneMultiFeed
  }
  verification = [ordered]@{
    xlmGuardedPrice = ($xlmPriceJson | ConvertFrom-Json)
    eurcGuardedPrice = ($eurcPriceJson | ConvertFrom-Json)
    btcGuardedPrice = ($btcPriceJson | ConvertFrom-Json)
    firstPaymentReceipt = ($receiptJson | ConvertFrom-Json)
    vaultBalancesAfterPayment = ($balancesJson | ConvertFrom-Json)
  }
}

$deployment | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $deploymentsDir "testnet.json") -Encoding UTF8

$envLines = @(
  "NEXT_PUBLIC_STELLAR_NETWORK=$Network"
  "NEXT_PUBLIC_STELLAR_RPC_URL=https://soroban-testnet.stellar.org"
  "NEXT_PUBLIC_STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org"
  "NEXT_PUBLIC_ORACLE_GUARD_CONTRACT_ID=$oracleGuardId"
  "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID=$agentVaultId"
  "NEXT_PUBLIC_REFLECTOR_CRYPTO_ORACLE=$ReflectorCrypto"
  "NEXT_PUBLIC_REFLECTOR_FX_ORACLE=$ReflectorFx"
  "NEXT_PUBLIC_REDSTONE_ORACLE=$RedstoneMultiFeed"
  "NEXT_PUBLIC_NATIVE_XLM_SAC_ID=$xlmSacId"
  "NEXT_PUBLIC_DEMO_AGENT_ADDRESS=$agentAddr"
  "NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS=$merchantAddr"
)
$envLines | Set-Content -Path (Join-Path (Get-Location) ".env.local") -Encoding UTF8
Write-Output "Saved deployments/testnet.json and .env.local"
