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

  Write-Output "2) Probing GET /api/state (live Stellar Testnet RPC)..."
  $state1 = (Invoke-WebRequest -Uri "$baseUrl/api/state" -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $state1.contracts.oracleGuardId -or -not $state1.contracts.agentVaultId) {
    throw "Missing contract IDs in /api/state"
  }
  $xlmEntry = $state1.oracle.assets | Where-Object { $_.symbol -eq "XLM" }
  if (-not $xlmEntry.guarded.price) { throw "Missing live XLM guarded price" }
  $initialReceipts = [int]$state1.explorer.receiptCount
  Write-Output "Live /api/state OK | XLM=$($xlmEntry.guarded.formattedUsd) | Receipts=$initialReceipts"

  Write-Output "3) Probing GET /api/paid/market-brief without payment (expect HTTP 402)..."
  $got402 = $false
  try {
    $null = Invoke-WebRequest -Uri "$baseUrl/api/paid/market-brief" -UseBasicParsing -TimeoutSec 15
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
  if (-not $got402) { throw "Expected HTTP 402 from unpaid /api/paid/market-brief" }

  Write-Output "4) Executing live x402 CLI checkout (402 -> Stellar Testnet tx -> 200)..."
  $cliOut = (& npm run cli -- pay "$baseUrl/api/paid/market-brief" | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "CLI checkout failed: $cliOut" }
  $jsonStart = $cliOut.IndexOf("{")
  if ($jsonStart -lt 0) { throw "CLI output missing JSON: $cliOut" }
  $cliRes = $cliOut.Substring($jsonStart) | ConvertFrom-Json
  if ($cliRes.finalStatus -ne 200 -or -not $cliRes.body.unlocked) {
    throw "Expected finalStatus 200 and unlocked=true from CLI checkout"
  }
  Write-Output "Live CLI x402 checkout SETTLED! Tx=$($cliRes.payment.txHash) | Receipt=#$($cliRes.payment.receipt.payment_id)"

  Write-Output "5) Testing live Soroban adversarial rejections via POST /api/agent/run..."
  $overspend = (Invoke-WebRequest -Uri "$baseUrl/api/agent/run" -Method Post -ContentType "application/json" -Body '{"scenario":"attack_overspend"}' -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $overspend.blockedOnChain -or $overspend.parsed.errorName -ne "ExceedsPerTxLimit") {
    throw "Expected ExceedsPerTxLimit block, got: $($overspend | ConvertTo-Json -Compress)"
  }
  Write-Output "Overspend blocked on-chain: $($overspend.parsed.message)"

  $rogue = (Invoke-WebRequest -Uri "$baseUrl/api/agent/run" -Method Post -ContentType "application/json" -Body '{"scenario":"attack_rogue_merchant"}' -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
  if (-not $rogue.blockedOnChain -or $rogue.parsed.errorName -ne "MerchantNotAllowed") {
    throw "Expected MerchantNotAllowed block, got: $($rogue | ConvertTo-Json -Compress)"
  }
  Write-Output "Rogue merchant blocked on-chain: $($rogue.parsed.message)"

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
