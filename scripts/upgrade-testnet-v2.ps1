param(
  [string]$Network = "testnet",
  [string]$DeployerAlias = "krest-deployer",
  [string]$AgentAlias = "krest-agent-demo",
  [string]$MerchantAlias = "krest-merchant-demo",
  [string]$UsdcIssuerAlias = "krest-usdc-issuer"
)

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
      # Return only stdout lines (skip stderr info/warning ErrorRecord objects)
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

$depPath = Join-Path (Get-Location) "deployments\testnet.json"
$dep = Get-Content -Path $depPath -Raw | ConvertFrom-Json

$oracleGuardId = $dep.contracts.oracleGuardId
$agentVaultId = $dep.contracts.agentVaultId
$xlmSacId = $dep.nativeXlmSacId
$reflectorCrypto = $dep.oracles.reflectorCrypto
$reflectorFx = $dep.oracles.reflectorFx
$reflectorDex = $dep.oracles.reflectorDex
$redstoneRaw = $dep.oracles.redstoneMultiFeed

$deployerAddr = Ensure-FundedAccount $DeployerAlias
$agentAddr = Ensure-FundedAccount $AgentAlias
$merchantAddr = Ensure-FundedAccount $MerchantAlias
$usdcIssuerAddr = Ensure-FundedAccount $UsdcIssuerAlias
Write-Output "Deployer:    $deployerAddr"
Write-Output "USDC Issuer: $usdcIssuerAddr"

Write-Output "1) Deploying RedStoneSep40Adapter to Stellar Testnet..."
$adapterId = Invoke-StellarChecked @(
  "contract", "deploy",
  "--wasm", "target/wasm32v1-none/release/redstone_sep40_adapter.wasm",
  "--source-account", $DeployerAlias,
  "--network", $Network
)
Write-Output "RedStoneSep40Adapter ID: $adapterId"

$null = Invoke-StellarChecked @(
  "contract", "invoke",
  "--id", $adapterId,
  "--source-account", $DeployerAlias,
  "--network", $Network,
  "--", "initialize",
  "--admin", $deployerAddr,
  "--redstone_contract", $redstoneRaw,
  "--decimals", "8"
)

Write-Output "2) Verifying RedStoneSep40Adapter SEP-40 live reads..."
$rsAdapterXlm = Invoke-StellarChecked @("contract", "invoke", "--id", $adapterId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "lastprice", "--asset", '{\"Other\":\"XLM\"}')
$rsAdapterUsdc = Invoke-StellarChecked @("contract", "invoke", "--id", $adapterId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "lastprice", "--asset", '{\"Other\":\"USDC\"}')
Write-Output "Adapter XLM:  $rsAdapterXlm"
Write-Output "Adapter USDC: $rsAdapterUsdc"

Write-Output "3) Upgrading OracleGuard to 2-provider on-chain consensus (Reflector + RedStone)..."
$feedsFile = Write-TempJson @($reflectorCrypto, $adapterId, $reflectorFx, $reflectorDex)
$merchantsFile = Write-TempJson @($merchantAddr)
$tokensFile = $null

try {
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $oracleGuardId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "set_feeds",
    "--feeds-file-path", $feedsFile
  )

  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $oracleGuardId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "update_config",
    "--max_staleness_secs", "86400",
    "--max_deviation_bps", "250",
    "--min_sources", "2"
  )

  $xlm2Src = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset", '{\"Other\":\"XLM\"}')
  $usdc2Src = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset", '{\"Other\":\"USDC\"}')
  $btc2Src = Invoke-StellarChecked @("contract", "invoke", "--id", $oracleGuardId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_guarded_price", "--asset", '{\"Other\":\"BTC\"}')
  Write-Output "2-Source XLM:  $xlm2Src"
  Write-Output "2-Source USDC: $usdc2Src"
  Write-Output "2-Source BTC:  $btc2Src"

  Write-Output "4) Deploying live Testnet USDC Stellar Asset Contract (SAC)..."
  $usdcAssetStr = "USDC:$usdcIssuerAddr"
  $usdcSacId = Invoke-StellarChecked @("contract", "id", "asset", "--asset", $usdcAssetStr, "--network", $Network)
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $null = (& stellar contract asset deploy --asset $usdcAssetStr --source-account $UsdcIssuerAlias --network $Network 2>&1)
  $ErrorActionPreference = $prevPref
  Write-Output "Testnet USDC SAC ID: $usdcSacId"

  Write-Output "5) Opening trustlines & minting Testnet USDC into AgentVault..."
  $null = Invoke-StellarChecked @("tx", "new", "change-trust", "--source-account", $DeployerAlias, "--line", $usdcAssetStr, "--network", $Network)
  $null = Invoke-StellarChecked @("tx", "new", "change-trust", "--source-account", $MerchantAlias, "--line", $usdcAssetStr, "--network", $Network)

  # Mint 500 USDC to deployer via SAC
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $usdcSacId,
    "--source-account", $UsdcIssuerAlias,
    "--network", $Network,
    "--", "mint",
    "--to", $deployerAddr,
    "--amount", "5000000000"
  )

  # Deposit 100 USDC locked principal + 25 USDC spendable yield into AgentVault
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "deposit",
    "--token", $usdcSacId,
    "--amount", "1000000000",
    "--lock_as_principal", "true"
  )
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "harvest_yield",
    "--token", $usdcSacId,
    "--amount", "250000000"
  )

  Write-Output "6) Updating agent policy to allow BOTH XLM and USDC SAC..."
  $tokensFile = Write-TempJson @($xlmSacId, $usdcSacId)
  $null = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $DeployerAlias,
    "--network", $Network,
    "--", "register_agent",
    "--agent", $agentAddr,
    "--label", "krest_cli",
    "--max_per_tx", "10000000",
    "--daily_limit", "50000000",
    "--allowed_merchants-file-path", $merchantsFile,
    "--allowed_tokens-file-path", $tokensFile,
    "--require_oracle_guard", "true",
    "--max_usd_per_tx_7dec", "50000000"
  )

  Write-Output "7) Executing live 0.25 USDC x402 payment guarded by 2-source Reflector+RedStone consensus..."
  $usdcReceipt = Invoke-StellarChecked @(
    "contract", "invoke",
    "--id", $agentVaultId,
    "--source-account", $AgentAlias,
    "--network", $Network,
    "--", "execute_agent_payment",
    "--agent", $agentAddr,
    "--token", $usdcSacId,
    "--merchant", $merchantAddr,
    "--amount", "2500000",
    "--oracle_asset", '{\"Other\":\"USDC\"}',
    "--asset_decimals", "7",
    "--payment_ref", "x402_usdc"
  )
  Write-Output "Live USDC PaymentReceipt: $usdcReceipt"
  $usdcBalances = Invoke-StellarChecked @("contract", "invoke", "--id", $agentVaultId, "--source-account", $DeployerAlias, "--network", $Network, "--send=no", "--", "get_balances", "--token", $usdcSacId)
  Write-Output "USDC Vault Balances: $usdcBalances"
} finally {
  Remove-Item -Path $feedsFile,$merchantsFile -Force -ErrorAction SilentlyContinue
  if ($tokensFile) { Remove-Item -Path $tokensFile -Force -ErrorAction SilentlyContinue }
}

# Persist updated deployment metadata
$dep.contracts | Add-Member -NotePropertyName "redstoneSep40AdapterId" -NotePropertyValue $adapterId -Force
$dep | Add-Member -NotePropertyName "usdcSacId" -NotePropertyValue $usdcSacId -Force
$dep | Add-Member -NotePropertyName "usdcIssuerAddress" -NotePropertyValue $usdcIssuerAddr -Force
$dep.verification | Add-Member -NotePropertyName "twoSourceXlm" -NotePropertyValue ($xlm2Src | ConvertFrom-Json) -Force
$dep.verification | Add-Member -NotePropertyName "twoSourceUsdc" -NotePropertyValue ($usdc2Src | ConvertFrom-Json) -Force
$dep.verification | Add-Member -NotePropertyName "twoSourceBtc" -NotePropertyValue ($btc2Src | ConvertFrom-Json) -Force
$dep.verification | Add-Member -NotePropertyName "firstUsdcPaymentReceipt" -NotePropertyValue ($usdcReceipt | ConvertFrom-Json) -Force
$dep.verification | Add-Member -NotePropertyName "usdcVaultBalances" -NotePropertyValue ($usdcBalances | ConvertFrom-Json) -Force
$dep | ConvertTo-Json -Depth 6 | Set-Content -Path $depPath -Encoding UTF8

# Safely append new public env vars to .env without touching or printing secrets
$envPath = Join-Path (Get-Location) ".env"
function Set-OrAddEnv([string]$Key, [string]$Val) {
  $lines = Get-Content -Path $envPath
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^$Key=") {
      $lines[$i] = "$Key=$Val"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines += "$Key=$Val" }
  $lines | Set-Content -Path $envPath -Encoding UTF8
}
Set-OrAddEnv "NEXT_PUBLIC_REDSTONE_SEP40_ADAPTER_ID" $adapterId
Set-OrAddEnv "NEXT_PUBLIC_USDC_SAC_ID" $usdcSacId
Set-OrAddEnv "NEXT_PUBLIC_USDC_ISSUER_ADDRESS" $usdcIssuerAddr

Write-Output "Updated deployments/testnet.json and .env with 2-source adapter and Testnet USDC SAC."
