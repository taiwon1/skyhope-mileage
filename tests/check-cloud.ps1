# Read-only production metadata. No document reads, credentials or function configuration in output.
$ErrorActionPreference = 'Stop'
$cli = Join-Path $HOME '.cache/firebase/tools/lib/node_modules/firebase-tools/lib/bin/firebase.js'
$project = 'skyhope-mileage'
function Read-SkyHopeMetadata([string]$Operation) {
  $json = node $cli $Operation --project $project --non-interactive --json 2>$null
  $response = $json | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $response.status -ne 'success') {
    throw "$Operation failed. $($response.error)"
  }
  return $response.result
}
$store = Read-SkyHopeMetadata 'firestore:databases:get'
if ($store.name -ne "projects/$project/databases/(default)") { throw 'Unexpected database' }
$store | Select-Object name,locationId,type,deleteProtectionState,pointInTimeRecoveryEnablement
$problems = @()
try {
  $live = @(Read-SkyHopeMetadata 'functions:list')
  $names = node -e "console.log(JSON.stringify(Object.keys(require(process.argv[1]))))" (Join-Path $PSScriptRoot '../functions') | ConvertFrom-Json
  if (!$names) { throw 'Unable to load local functions' }
  foreach ($name in $names) {
    $found = @($live | Where-Object { $_.id -eq $name -and $_.region -eq 'asia-northeast3' })
    if (!$found.Count) { Write-Output "Missing in asia-northeast3: $name" }
    else { Write-Output "Present: $name $($found[0].runtime) $($found[0].state)" }
  }
  foreach ($fn in $live) {
    if ($fn.id -notin $names -or $fn.region -ne 'asia-northeast3') {
      Write-Output "Review existing function before deployment: $($fn.id) $($fn.region)"
    }
  }
} catch { $problems += $_.Exception.Message }
try {
  $result = Read-SkyHopeMetadata 'firestore:backups:list'
  if ($result.unreachable) { $problems += 'Some backup locations unavailable' }
  $backups = @($result.backups | Where-Object { $_.database -eq $store.name -and $_.state -eq 'READY' } | Sort-Object snapshotTime -Descending)
  Write-Output "Ready managed backups: $($backups.Count)"
  if ($backups.Count) { $backups[0] | Select-Object snapshotTime,expireTime }
} catch { $problems += $_.Exception.Message }
if ($problems.Count) { throw ($problems -join ' / ') }
