param(
  [string]$Network = "testnet",
  [string]$DeployerAlias = "krest-deployer",
  [string]$AgentAlias = "krest-agent-demo",
  [string]$MerchantAlias = "krest-merchant-demo"
)

# Deploys the multi-user AgentVault v2 (per-owner treasuries + ML-DSA guard) to Stellar Testnet,
# seeds the public 1-click demo treasury for the deployer, and updates deployments/testnet.json and .env.
# Secrets are never printed or written anywhere except the gitignored .env that already holds them.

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

Write-Output "1) Deploying multi-user AgentVault v2 to Stellar $Network..."
$vaultId = Invoke-StellarChecked @(
  "contract", "deploy",
  "--wasm", "target/wasm32v1-none/release/agent_vault.wasm",
  "--source-account", $DeployerAlias,
  "--network", $Network
)
Write-Output "AgentVault v2 ID: $vaultId"

$null = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network,
  "--", "initialize",
  "--admin", $deployerAddr,
  "--oracle_guard", $oracleGuardId
)

Write-Output "2) Seeding the public demo treasury (owner = demo deployer)..."
foreach ($t in @(
  @{ Token = $xlmSacId; Principal = "100000000"; Yield = "50000000"; Name = "XLM" },
  @{ Token = $usdcSacId; Principal = "1000000000"; Yield = "250000000"; Name = "USDC" }
)) {
  $null = Invoke-StellarChecked @(
    "contract", "invoke", "--id", $vaultId,
    "--source-account", $DeployerAlias, "--network", $Network,
    "--", "deposit",
    "--owner", $deployerAddr, "--token", $t.Token,
    "--amount", $t.Principal, "--lock_as_principal", "true"
  )
  $null = Invoke-StellarChecked @(
    "contract", "invoke", "--id", $vaultId,
    "--source-account", $DeployerAlias, "--network", $Network,
    "--", "harvest_yield",
    "--owner", $deployerAddr, "--token", $t.Token,
    "--amount", $t.Yield
  )
  Write-Output "Seeded $($t.Name) principal + yield."
}

Write-Output "3) Registering the demo agent for XLM and USDC..."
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

Write-Output "4) Executing a live 0.25 USDC x402 payment through v2 (2-provider oracle consensus)..."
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
  "--payment_ref", "v2_usdc"
)
Write-Output "Live v2 PaymentReceipt: $receipt"
$balances = Invoke-StellarChecked @(
  "contract", "invoke", "--id", $vaultId,
  "--source-account", $DeployerAlias, "--network", $Network, "--send=no",
  "--", "get_balances", "--owner", $deployerAddr, "--token", $usdcSacId
)
Write-Output "Demo USDC balances: $balances"

# Persist deployment metadata (keep the legacy single-owner vault for reference)
$dep.contracts | Add-Member -NotePropertyName "legacyAgentVaultV1Id" -NotePropertyValue $previousVaultId -Force
$dep.contracts | Add-Member -NotePropertyName "agentVaultId" -NotePropertyValue $vaultId -Force
$dep.verification | Add-Member -NotePropertyName "vaultV2FirstReceipt" -NotePropertyValue ($receipt | ConvertFrom-Json) -Force
$dep | ConvertTo-Json -Depth 6 | Set-Content -Path $depPath -Encoding UTF8

$envPath = Join-Path (Get-Location) ".env"
$lines = Get-Content -Path $envPath
$found = $false
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match "^NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID=") {
    $lines[$i] = "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID=$vaultId"
    $found = $true
    break
  }
}
if (-not $found) { $lines += "NEXT_PUBLIC_AGENT_VAULT_CONTRACT_ID=$vaultId" }
$lines | Set-Content -Path $envPath -Encoding UTF8

Write-Output "Done. AgentVault v2 = $vaultId (legacy v1 = $previousVaultId). .env and deployments/testnet.json updated."
