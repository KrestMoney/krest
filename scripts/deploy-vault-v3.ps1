param(
  [string]$Network = "testnet",
  [string]$DeployerAlias = "krest-deployer",
  [string]$AgentAlias = "krest-agent-demo",
  [string]$MerchantAlias = "krest-merchant-demo",
  [string]$DefindexXlmStrategyId = "CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM",
  [string]$BlendV2PoolId = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF"
)

# Deploys AgentVault (multi-user + ML-DSA-44 + live DeFindex / Blend v2 auto-yield),
# binds DeFindex XLM Blend Strategy, seeds the public demo treasury, verifies live
# DeFindex principal deployment + 2-oracle USDC checkout, and updates testnet.json / .env.

$ErrorActionPreference = "Stop"

function Invoke-StellarChecked {
  param([string[]]$CliArgs)
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $out = & stellar @CliArgs 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prevPref
    if ($code -eq 0) {
      $stdoutLines = $out | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }
      return ($stdoutLines | Out-String).Trim()
    }
    $errStr = ($out | Out-String)
    if ($errStr -match 'preflight queue full|timeout|429|503' -and $attempt -lt 4) {
      Write-Output "Transient RPC congestion (attempt $attempt), retrying in 4s..."
      Start-Sleep -Seconds 4
      continue
    }
    throw "stellar command failed ($code): stellar $($CliArgs -join ' ')`n$errStr"
  }
}

function Write-TempJson([object]$Data) {
  $tmp = [System.IO.Path]::GetTempFileName()
  $json = ConvertTo-Json -InputObject $Data -Compress -Depth 6
  $json | Set-Content -Path $tmp -Encoding ASCII -NoNewline
  return $tmp
}

$depPath = Join-Path (Get-Location) "deployments\testnet.json"
$dep = Get-Content -Path $depPath -Raw | ConvertFrom-Json

$oracleGuardId = $dep.contracts.oracleGuardId
$previousVaultId = $dep.contracts.agentVaultId
$xlmSacId = $dep.nativeXlmSacId
$usdcSacId = $dep.usdcSacId
$deployerAddr = (Invoke-StellarChecked @("keys", "address", $DeployerAlias)).Trim()
$agentAddr = (Invoke-StellarChecked @("keys", "address", $AgentAlias)).Trim()
$merchantAddr = (Invoke-StellarChecked @("keys", "address", $MerchantAlias)).Trim()

Write-Output "1) Deploying AgentVault (DeFindex + Blend v2 auto-yield + ML-DSA) to Stellar $Network..."
$vaultId = Invoke-StellarChecked @(
  "contract", "deploy",
  "--wasm", "target/wasm32v1-none/release/agent_vault.wasm",
  "--source-account", $DeployerAlias,
  "--network", $Network
)
Write-Output "AgentVault ID: $vaultId"

$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "initialize",
  "--admin", $deployerAddr,
  "--oracle_guard", $oracleGuardId
)

Write-Output "2) Binding live DeFindex XLM Blend v2 Strategy ($DefindexXlmStrategyId) to Native XLM SAC..."
$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "set_yield_strategy",
  "--token", $xlmSacId,
  "--strategy", $DefindexXlmStrategyId
)
Write-Output "DeFindex XLM Blend v2 Strategy bound on-chain!"

Write-Output "3) Seeding demo treasury (10 XLM principal auto-deployed into DeFindex -> Blend v2 + 5 XLM yield + USDC)..."
$xlmDepRes = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "deposit",
  "--owner", $deployerAddr, "--token", $xlmSacId,
  "--amount", "100000000", "--lock_as_principal", "true"
)
Write-Output "XLM Principal auto-deployed into DeFindex -> Blend v2: $xlmDepRes"

$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "harvest_yield",
  "--owner", $deployerAddr, "--token", $xlmSacId,
  "--amount", "50000000"
)
$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "deposit",
  "--owner", $deployerAddr, "--token", $usdcSacId,
  "--amount", "1000000000", "--lock_as_principal", "true"
)
$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "harvest_yield",
  "--owner", $deployerAddr, "--token", $usdcSacId,
  "--amount", "250000000"
)
Write-Output "Seeded XLM + USDC balances."

Write-Output "4) Registering demo agent for XLM and USDC..."
$merchantsFile = Write-TempJson @($merchantAddr)
$tokensFile = Write-TempJson @($xlmSacId, $usdcSacId)
try {
  $null = Invoke-StellarChecked @(
    "contract", "invoke", "--id", $vaultId,
    "--source-account", $DeployerAlias, "--network", $Network,
    "--", "register_agent",
    "--owner", $deployerAddr,
    "--agent", $agentAddr,
    "--label", "krest_cli",
    "--max_per_tx", "10000000",
    "--daily_limit", "50000000",
    "--allowed_merchants-file-path", $merchantsFile,
    "--allowed_tokens-file-path", $tokensFile,
    "--require_oracle_guard", "true",
    "--max_usd_per_tx_7dec", "50000000"
  )
} finally {
  Remove-Item -Path $merchantsFile, $tokensFile -Force -ErrorAction SilentlyContinue
}

Write-Output "5) Executing live 0.25 USDC x402 payment guarded by 2-provider Reflector+RedStone..."
$receipt = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $AgentAlias, "--network", $Network,
  "--", "execute_agent_payment",
  "--agent", $agentAddr,
  "--token", $usdcSacId,
  "--merchant", $merchantAddr,
  "--amount", "2500000",
  "--oracle_asset", '{\"Other\":\"USDC\"}',
  "--asset_decimals", "7",
  "--payment_ref", "v3_usdc"
)
Write-Output "Live v3 PaymentReceipt: $receipt"

$xlmBalances = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network, "--send=no",
  "--", "get_balances", "--owner", $deployerAddr, "--token", $xlmSacId
)
Write-Output "Live XLM Balances (deployed in DeFindex/Blend v2): $xlmBalances"

$dep.contracts | Add-Member -NotePropertyName "legacyAgentVaultV2Id" -NotePropertyValue $previousVaultId -Force
$dep.contracts | Add-Member -NotePropertyName "agentVaultId" -NotePropertyValue $vaultId -Force
$dep.contracts | Add-Member -NotePropertyName "defindexXlmStrategyId" -NotePropertyValue $DefindexXlmStrategyId -Force
$dep.contracts | Add-Member -NotePropertyName "blendV2PoolId" -NotePropertyValue $BlendV2PoolId -Force
$dep.verification | Add-Member -NotePropertyName "defindexXlmPrincipalDeposit" -NotePropertyValue ($xlmBalances | ConvertFrom-Json) -Force
$dep.verification | Add-Member -NotePropertyName "vaultV3FirstReceipt" -NotePropertyValue ($receipt | ConvertFrom-Json) -Force
$dep | ConvertTo-Json -Depth 6 | Set-Content -Path $depPath -Encoding UTF8

function Set-OrAddEnv([string]$FilePath, [string]$Key, [string]$Val) {
  $lines = Get-Content -Path $FilePath
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^$Key=") {
      $lines[$i] = "$Key=$Val"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines += "$Key=$Val" }
  $lines | Set-Content -Path $FilePath -Encoding UTF8
}

Set-OrAddEnv (Join-Path (Get-Location) ".env") "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID" $vaultId
Set-OrAddEnv (Join-Path (Get-Location) ".env") "NEXT_PUBLIC_DEFINDEX_XLM_STRATEGY_ID" $DefindexXlmStrategyId
Set-OrAddEnv (Join-Path (Get-Location) ".env.example") "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID" $vaultId
Set-OrAddEnv (Join-Path (Get-Location) ".env.example") "NEXT_PUBLIC_DEFINDEX_XLM_STRATEGY_ID" $DefindexXlmStrategyId

Write-Output "Done. AgentVault v3 = $vaultId | DeFindex XLM Blend v2 Strategy = $DefindexXlmStrategyId"
