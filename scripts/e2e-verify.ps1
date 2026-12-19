param(
  [int]$Port = 3099
)

$ErrorActionPreference = "Stop"
$baseUrl = "http://127.0.0.1:$Port"
$webDir = Join-Path (Get-Location) "apps\web"
$nextBin = Join-Path (Get-Location) "node_modules\next\dist\bin\next"

Write-Output "1) Starting Krest production server on $baseUrl..."
$proc = Start-Process -FilePath "node" -ArgumentList "`"$nextBin`" start -p $Port" -WorkingDirectory $webDir -PassThru -NoNewWindow

try {
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $r = Invoke-WebRequest -Uri "$baseUrl/" -UseBasicParsing -TimeoutSec 5
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
  }
  if (-not $ready) { throw "Next.js server failed to start on $baseUrl" }
  Write-Output "Server ready (HTTP 200 on /)."

  Write-Output "2) Probing GET /api/state (live Stellar Testnet RPC + 2-provider oracle quorum)..."
  try {
    $state1 = (Invoke-WebRequest -Uri "$baseUrl/api/state" -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  } catch {
    $errBody = ""
    if ($_.Exception.Response) {
      $sr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
      $errBody = $sr.ReadToEnd()
    }
    throw "GET /api/state failed: $($_.Exception.Message) | Body: $errBody"
  }
  if (-not $state1.contracts.oracleGuardId -or -not $state1.contracts.agentVaultId -or -not $state1.contracts.redstoneSep40AdapterId) {
    throw "Missing contract IDs in /api/state"
  }
  $usdcEntry = $state1.oracle.assets | Where-Object { $_.symbol -eq "USDC" }
  $xlmEntry = $state1.oracle.assets | Where-Object { $_.symbol -eq "XLM" }
  if (-not $usdcEntry.guarded.price -or [int]$usdcEntry.guarded.sources_used -lt 2) {
    throw "Expected 2-provider consensus for USDC, got: $($usdcEntry | ConvertTo-Json -Compress)"
  }
  if (-not $xlmEntry.guarded.price -or [int]$xlmEntry.guarded.sources_used -lt 2) {
    throw "Expected 2-provider consensus for XLM, got: $($xlmEntry | ConvertTo-Json -Compress)"
  }
  if ([bigint]$state1.vault.balancesByCurrency.USDC.spendable_yield -le 0 -or [bigint]$state1.vault.balancesByCurrency.XLM.spendable_yield -le 0) {
    throw "Expected positive spendable yield for both USDC and XLM in /api/state"
  }
  $initialReceipts = [int]$state1.explorer.receiptCount
  Write-Output "Live /api/state OK | USDC=$($usdcEntry.guarded.formattedUsd) ($($usdcEntry.guarded.sources_used) sources, $($usdcEntry.guarded.spread_bps) bps) | XLM=$($xlmEntry.guarded.formattedUsd) ($($xlmEntry.guarded.sources_used) sources, $($xlmEntry.guarded.spread_bps) bps) | Receipts=$initialReceipts"

  Write-Output "2b) Verifying both pages render (My Treasury at / and the 1-click demo at /demo)..."
  foreach ($route in @("/", "/demo")) {
    $page = Invoke-WebRequest -Uri "$baseUrl$route" -UseBasicParsing -TimeoutSec 30
    if ($page.StatusCode -ne 200) { throw "Page $route returned HTTP $($page.StatusCode)" }
  }
  $cfgRes = (Invoke-WebRequest -Uri "$baseUrl/api/config" -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if ($cfgRes.config.agentVaultId -ne $state1.contracts.agentVaultId) { throw "/api/config vault id mismatch" }
  if ($cfgRes.PSObject.Properties.Name -contains "secret" -or ($cfgRes | ConvertTo-Json -Depth 5) -match "SECRET") { throw "/api/config must never expose secrets" }

  Write-Output "2c) Verifying multi-user isolation: a different wallet sees an empty, separate treasury..."
  $other = $state1.accounts.demoMerchantAddress
  $stateOther = (Invoke-WebRequest -Uri "$baseUrl/api/state?owner=$other" -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if ([bigint]$stateOther.vault.balancesByCurrency.USDC.principal_locked -ne 0 -or [bigint]$stateOther.vault.balancesByCurrency.XLM.spendable_yield -ne 0) {
    throw "Isolation failure: another wallet can see the demo treasury balances"
  }
  if ($stateOther.vault.agents.Count -ne 0) { throw "Isolation failure: another wallet can see demo agents" }
  Write-Output "Isolation OK: $other has zero balances and zero agents; demo owner has $($state1.vault.agents.Count) agent(s)."

  Write-Output "3) Probing GET /api/paid/market-brief?currency=USDC without payment (expect HTTP 402)..."
  $got402 = $false
  try {
    $null = Invoke-WebRequest -Uri "$baseUrl/api/paid/market-brief?currency=USDC" -UseBasicParsing -TimeoutSec 15
  } catch {
    $resp = $_.Exception.Response
    if ($resp -and [int]$resp.StatusCode -eq 402) {
      $xPayReq = $resp.Headers["X-Payment-Required"]
      $wwwAuth = $resp.Headers["WWW-Authenticate"]
      if (-not $xPayReq -or -not $wwwAuth) { throw "HTTP 402 missing required x402/MPP headers" }
      $got402 = $true
      Write-Output "HTTP 402 Challenge verified (X-Payment-Required & WWW-Authenticate present)."
    } else {
      throw
    }
  }
  if (-not $got402) { throw "Expected HTTP 402 from unpaid /api/paid/market-brief?currency=USDC" }

  Write-Output "4) Executing live USDC x402 CLI checkout (402 -> 2-Oracle Guard -> Stellar Testnet USDC Tx -> 200)..."
  $cliOut = (& npm run cli -- pay "$baseUrl/api/paid/market-brief?currency=USDC" | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "CLI checkout failed: $cliOut" }
  $jsonStart = $cliOut.IndexOf("{")
  if ($jsonStart -lt 0) { throw "CLI output missing JSON: $cliOut" }
  $cliRes = $cliOut.Substring($jsonStart) | ConvertFrom-Json
  if ($cliRes.finalStatus -ne 200 -or -not $cliRes.body.unlocked -or $cliRes.body.settledBy.assetSymbol -ne "USDC") {
    throw "Expected finalStatus 200, unlocked=true, and USDC settlement from CLI checkout"
  }
  Write-Output "Live CLI USDC x402 checkout SETTLED! Tx=$($cliRes.payment.txHash) | Receipt=#$($cliRes.payment.receipt.payment_id)"

  Write-Output "5) Testing live Soroban adversarial rejections via POST /api/agent/run..."
  $overspend = (Invoke-WebRequest -Uri "$baseUrl/api/agent/run" -Method Post -ContentType "application/json" -Body '{"scenario":"attack_overspend","currency":"USDC"}' -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $overspend.blockedOnChain -or $overspend.parsed.errorName -ne "ExceedsPerTxLimit") {
    throw "Expected ExceedsPerTxLimit block, got: $($overspend | ConvertTo-Json -Compress)"
  }
  Write-Output "Overspend blocked on-chain: $($overspend.parsed.message)"

  $rogue = (Invoke-WebRequest -Uri "$baseUrl/api/agent/run" -Method Post -ContentType "application/json" -Body '{"scenario":"attack_rogue_merchant","currency":"USDC"}' -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $rogue.blockedOnChain -or $rogue.parsed.errorName -ne "MerchantNotAllowed") {
    throw "Expected MerchantNotAllowed block, got: $($rogue | ConvertTo-Json -Compress)"
  }
  Write-Output "Rogue merchant blocked on-chain: $($rogue.parsed.message)"

  $oracleFail = (Invoke-WebRequest -Uri "$baseUrl/api/agent/run" -Method Post -ContentType "application/json" -Body '{"scenario":"attack_oracle_fail","currency":"USDC"}' -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $oracleFail.blockedOnChain -or $oracleFail.parsed.errorName -ne "OracleCheckFailed") {
    throw "Expected OracleCheckFailed (#13) block for 1-source EURC, got: $($oracleFail | ConvertTo-Json -Compress)"
  }
  Write-Output "Oracle quorum failure (EURC < 2 sources) blocked on-chain: $($oracleFail.parsed.message)"

  Write-Output "6) Confirming receipt count incremented on-chain..."
  $state2 = (Invoke-WebRequest -Uri "$baseUrl/api/state" -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  $afterReceipts = [int]$state2.explorer.receiptCount
  if ($afterReceipts -le $initialReceipts) {
    throw "Expected receiptCount > $initialReceipts, got $afterReceipts"
  }
  Write-Output "Receipt count incremented: $initialReceipts -> $afterReceipts. END-TO-END PASS!"
} finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
}
